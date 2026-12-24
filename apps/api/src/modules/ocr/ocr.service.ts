import { Injectable, Logger, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OcrStatus } from '@prisma/client';
import { execFile } from 'child_process';
import { readFile, mkdtemp, writeFile, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { get } from '@vercel/blob';
import { extname, isAbsolute, join } from 'path';
import { promisify } from 'util';
import { PrismaService } from '../../prisma/prisma.service';
import { recognizeImage, RecognitionFailure } from './embedded-ocr';
import { RuleFallbackParserService } from '../ai/providers/rule-fallback-parser.service';
import { AiService } from '../ai/ai.service';
import { ReceiptExtractionResult } from '../ai/types';

const execFileAsync = promisify(execFile);

type GoogleVisionResponse = {
  responses?: Array<{ fullTextAnnotation?: { text?: string }; textAnnotations?: Array<{ description?: string }> }>;
  error?: { message?: string };
};

@Injectable()
export class OcrService {
  private readonly logger = new Logger(OcrService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly ai: AiService,
    private readonly rules: RuleFallbackParserService,
  ) {}

  async getLatestJob(documentId: string) {
    return this.prisma.ocrJob.findFirst({ where: { documentId }, orderBy: { createdAt: 'desc' } });
  }

  async processDocument(documentId: string) {
    const document = await this.prisma.document.findUnique({ where: { id: documentId } });
    if (!document) throw new NotFoundException('Document not found');

    const configured = this.config.get<string>('OCR_PROVIDER')?.trim().toLowerCase();
    const choice = configured || (this.config.get<string>('GOOGLE_VISION_API_KEY') ? 'google-vision' : 'embedded');
    // Legacy mock never recognized receipts. Keep its replacement entirely on this server.
    const provider = choice === 'mock' ? 'embedded' : choice;
    const job = await this.prisma.ocrJob.create({
      data: { documentId, provider, status: OcrStatus.PROCESSING },
    });

    await this.prisma.document.update({ where: { id: documentId }, data: { ocrStatus: OcrStatus.PROCESSING } });

    try {
      const rawText = (await this.extractText(document.businessId, document.fileUrl, document.fileType || '', provider)).trim();
      if (!rawText || rawText.length > 100000) throw Error('No usable text');
      const extracted = provider === 'embedded'
        ? { ...this.rules.parseReceiptFromText(rawText), provider: 'embedded', model: 'local-rules' }
        : await this.ai.parseReceiptText(rawText);
      const extractedWithDuplicate = await this.withDuplicateSignal(document.businessId, documentId, extracted);

      const updatedJob = await this.prisma.ocrJob.update({
        where: { id: job.id },
        data: {
          rawText,
          extractedJson: extractedWithDuplicate as object,
          confidenceScore: extractedWithDuplicate.confidence,
          status: OcrStatus.COMPLETED,
        },
      });
      await this.prisma.document.update({ where: { id: documentId }, data: { ocrStatus: OcrStatus.COMPLETED } });

      return { document: { ...document, ocrStatus: OcrStatus.COMPLETED }, ocrJob: updatedJob, extracted: extractedWithDuplicate };
    } catch (error) {
      const message = 'Recognition failed. The private original was retained for manual review.';
      const stage = error instanceof RecognitionFailure ? error.message : 'processing';
      this.logger.warn('OCR failed at ' + stage + '. The private original was retained.');
      await this.prisma.ocrJob.update({ where: { id: job.id }, data: { status: OcrStatus.FAILED, errorMessage: message } });
      await this.prisma.document.update({ where: { id: documentId }, data: { ocrStatus: OcrStatus.FAILED } });
      throw new UnprocessableEntityException(message);
    }
  }

  private async extractText(businessId: string, fileUrl: string, mimeType: string, provider: string) {
    const lowerProvider = provider.toLowerCase();
    if (fileUrl.startsWith('blob-private://')) {
      const pathname = fileUrl.slice('blob-private://'.length);
      if (!pathname.startsWith('documents/' + businessId + '/')) throw Error('Invalid company path');
      const isText = mimeType.startsWith('text/') || ['.txt', '.csv'].includes(extname(pathname).toLowerCase());
      if (isText || lowerProvider === 'embedded' || lowerProvider === 'google-vision' || lowerProvider === 'tesseract') {
        const bytes = await this.readPrivateBlob(pathname);
        if (isText) return bytes.toString('utf8');
        if (lowerProvider === 'embedded') return recognizeImage(bytes, this.config.get<string>('TESSERACT_LANG') || 'eng');
        if (lowerProvider === 'google-vision') return this.extractWithGoogleVision(bytes);
        // Tesseract needs a file path; use an isolated temporary directory only
        // for processing. The permanent original stays in the private store.
        const directory = await mkdtemp(join(tmpdir(), 'hisabdost-ocr-'));
        try {
          const temporaryFile = join(directory, 'receipt' + extname(pathname));
          await writeFile(temporaryFile, bytes);
          return await this.extractWithTesseract(temporaryFile);
        } finally {
          await rm(directory, { recursive: true, force: true });
        }
      }
      throw Error('OCR unavailable');
    }
    if (process.env.VERCEL === '1') throw Error('A private stored document is required');
    const localPath = this.resolveLocalPath(fileUrl);

    if (mimeType.startsWith('text/') || ['.txt', '.csv'].includes(extname(localPath).toLowerCase())) {
      return readFile(localPath, 'utf8');
    }

    if (lowerProvider === 'embedded') return recognizeImage(await readFile(localPath), this.config.get<string>('TESSERACT_LANG') || 'eng');
    if (lowerProvider === 'google-vision') return this.extractWithGoogleVision(await readFile(localPath));
    if (lowerProvider === 'tesseract') return this.extractWithTesseract(localPath);

    throw Error('OCR unavailable');
  }

  private resolveLocalPath(fileUrl: string) {
    const normalized = fileUrl.replace(/^\//, '');
    if (isAbsolute(fileUrl)) return fileUrl;
    return join(process.cwd(), normalized);
  }

  private async extractWithTesseract(localPath: string) {
    const bin = this.config.get<string>('TESSERACT_BIN') || 'tesseract';
    const { stdout } = await execFileAsync(bin, [localPath, 'stdout', '-l', this.config.get<string>('TESSERACT_LANG') || 'eng+urd'], {
      timeout: 60_000,
      maxBuffer: 10 * 1024 * 1024,
    });
    return stdout;
  }

  async readPrivateBlob(pathname: string): Promise<Buffer> {
    const token = this.config.get<string>('BLOB_READ_WRITE_TOKEN')?.trim();
    const storeId = this.config.get<string>('BLOB_STORE_ID')?.trim();
    // The SDK resolves the short-lived Vercel OIDC token at call time.
    // An explicit legacy token takes priority, so only pass it if no store ID is configured.
    const auth = storeId ? { storeId } : token ? { token } : {};
    if (!storeId && !token) throw new Error('Private Blob store ID or legacy credential is missing');
    try {
      if (!/^documents\/[a-zA-Z0-9_-]+\/[a-f0-9-]+(?:\.[a-z0-9]{1,10})?$/.test(pathname)) {
        throw new Error('Invalid private document pathname');
      }
      const result = await get(pathname, { access: 'private', ...auth });
      if (!result || result.statusCode !== 200 || !result.stream) throw new Error('Stored document not found');
      const reader = result.stream.getReader();
      const chunks: Buffer[] = [];
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(Buffer.from(value));
        }
      } finally {
        reader.releaseLock();
      }
      return Buffer.concat(chunks);
    } catch {
      throw new Error('Could not read original document from private storage');
    }
  }

  private async extractWithGoogleVision(bytes: Buffer) {
    const apiKey = this.config.get<string>('GOOGLE_VISION_API_KEY');
    if (!apiKey) throw new Error('GOOGLE_VISION_API_KEY is missing');

    const res = await fetch(`https://vision.googleapis.com/v1/images:annotate?key=${apiKey}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requests: [
          {
            image: { content: bytes.toString('base64') },
            features: [{ type: 'DOCUMENT_TEXT_DETECTION' }],
            imageContext: { languageHints: ['en', 'ur'] },
          },
        ],
      }),
    });

    const payload = (await res.json().catch(() => null)) as GoogleVisionResponse | null;
    if (!res.ok) throw new Error(`Google Vision error: ${payload?.error?.message || res.statusText}`);
    const first = payload?.responses?.[0];
    return first?.fullTextAnnotation?.text || first?.textAnnotations?.[0]?.description || '';
  }

  private async withDuplicateSignal(businessId: string, documentId: string, extracted: ReceiptExtractionResult & { provider?: string; model?: string }) {
    if (!extracted.invoiceNumber && !extracted.totalAmount) return extracted;

    const existing = await this.prisma.ocrJob.findMany({
      where: {
        documentId: { not: documentId },
        status: OcrStatus.COMPLETED,
        document: { businessId },
      },
      take: 50,
      orderBy: { createdAt: 'desc' },
    });

    const duplicate = existing.some((job) => {
      const json = job.extractedJson as Record<string, unknown> | null;
      if (!json) return false;
      const sameInvoice = extracted.invoiceNumber && json.invoiceNumber === extracted.invoiceNumber;
      const sameAmount = extracted.totalAmount && Number(json.totalAmount) === Number(extracted.totalAmount);
      const sameVendor = extracted.vendorName && String(json.vendorName || '').toLowerCase() === extracted.vendorName.toLowerCase();
      return Boolean(sameInvoice || (sameAmount && sameVendor));
    });

    return { ...extracted, duplicateRisk: duplicate ? 'high' : extracted.duplicateRisk || 'low' };
  }
}
