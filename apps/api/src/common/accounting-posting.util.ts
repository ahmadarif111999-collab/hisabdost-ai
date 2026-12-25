import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { ReferenceNumbersService } from '../modules/reference-numbers/reference-numbers.service';

type PostingDto = { operationId?: string };

function canonical(value: any): any {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort()
      .filter((key) => value[key] !== undefined)
      .map((key) => [key, canonical(value[key])]));
  }
  return value;
}

// Authorization must be checked by the calling service before entering this helper.
// A missing key is supported for legacy clients during deployment transition.
export async function executePosting<T>(
  prisma: PrismaService, businessId: string, userId: string, kind: string,
  dto: PostingDto, prepare: () => Promise<{ id: string; label: string; status: any; startDate: Date; endDate: Date }>,
  work: (tx: Prisma.TransactionClient, period: { id: string; label: string; status: any; startDate: Date; endDate: Date }) => Promise<T>,
  batch?: Prisma.TransactionClient,
): Promise<T> {
  const { operationId, ...payload } = dto;
  if (operationId !== undefined && !/^[a-zA-Z0-9_-]{16,100}$/.test(operationId)) {
    throw new BadRequestException('Invalid posting operation ID.');
  }
  const fingerprint = createHash('sha256').update(JSON.stringify(canonical({ kind, payload }))).digest('hex');
  const where = operationId ? { businessId_userId_operationId: { businessId, userId, operationId } } : undefined;
  const replay = async (): Promise<{ found: false } | { found: true; value: T }> => {
    if (!where) return { found: false };
    const row = await (batch || prisma).postingOperation.findUnique({ where });
    if (!row) return { found: false };
    if (row.fingerprint !== fingerprint) {
      throw new ConflictException('This posting operation ID was already used with different details.');
    }
    if (row.response === null) throw new ConflictException('Posting outcome unavailable; review the register.');
    return { found: true, value: row.response as unknown as T };
  };
  const prior = await replay();
  if (prior.found && batch) throw new ConflictException('A reviewed posting already used this receipt.');
  if (prior.found) return prior.value;

  const period = await prepare();
  try {
    const run = async (tx: Prisma.TransactionClient) => {
      if (where && operationId) {
        await tx.postingOperation.create({ data: { businessId, userId, operationId, fingerprint } });
      }
      // Recheck period status under a row lock; preserve the existing period service.
      const locked = await tx.$queryRaw<Array<{ status: string; startDate: Date; endDate: Date }>>`
        SELECT "status"::text AS status, "startDate", "endDate" FROM "AccountingPeriod"
        WHERE "id" = ${period.id} AND "businessId" = ${businessId} FOR UPDATE
      `;
      if (locked.length !== 1 || !['OPEN', 'REOPENED'].includes(locked[0].status) ||
          locked[0].startDate.getTime() !== period.startDate.getTime() ||
          locked[0].endDate.getTime() !== period.endDate.getTime()) {
        throw new BadRequestException('Accounting period changed or is no longer open. Review and retry.');
      }
      const result = await work(tx, period);
      if (where) {
        await tx.postingOperation.update({
          where,
          data: { response: JSON.parse(JSON.stringify(result)) as Prisma.InputJsonValue },
        });
      }
      return result;
    };
    return batch ? await run(batch) : await prisma.$transaction(run, {maxWait:5000,timeout:20000});
  } catch (error) {
    if(batch) throw error;
    // A concurrent operation may win the unique-key insert. A committed receipt
    // proves the financial writes committed with it. Never retry a fresh write here.
    if (where) {
      const previous = await replay();
      if (previous.found) return previous.value;
    }
    throw error;
  }
}

export async function newPostingReference(
  tx: Prisma.TransactionClient, references: ReferenceNumbersService,
  businessId: string, entityType: string, entityId: string, date: Date,
  preferred?: string,
) {
  const referenceNo = preferred || await references.nextReferenceNo(businessId, entityType, date, tx);
  await tx.businessReference.create({
    data: { businessId, entityType, entityId, referenceNo, referenceDate: date },
  });
  return referenceNo;
}

export function positiveAmount(value: number) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new BadRequestException('Posting amount must be finite and greater than zero.');
  }
}

export function journalAmounts(lines: Array<{ debit: number; credit: number }>) {
  let debit = new Prisma.Decimal(0);
  let credit = new Prisma.Decimal(0);
  if (!Array.isArray(lines) || lines.length < 2) {
    throw new BadRequestException('Journal entry needs at least two lines');
  }
  for (const line of lines) {
    const d = line.debit;
    const c = line.credit;
    if (typeof d !== 'number' || typeof c !== 'number' ||
        !Number.isFinite(d) || !Number.isFinite(c) || d < 0 || c < 0 ||
        (d > 0) === (c > 0)) {
      throw new BadRequestException('Each journal line must contain exactly one positive debit or credit.');
    }
    debit = debit.plus(d);
    credit = credit.plus(c);
  }
  if (!debit.gt(0) || !debit.eq(credit)) {
    throw new BadRequestException('Debits and credits must be equal and greater than zero.');
  }
  return { debitTotal: debit.toNumber(), creditTotal: credit.toNumber() };
}
