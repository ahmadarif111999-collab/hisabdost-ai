import { Worker } from 'node:worker_threads';

export class RecognitionFailure extends Error {}

// Bound both native image decoding and the WASM engine on a shared instance.
// Run a fresh worker with no inherited credentials for each document.
let active = 0;
export async function recognizeImage(bytes: Buffer, language: string) {
  const png = bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'));
  const jpeg = bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'));
  if ((!png && !jpeg) || bytes.length > 10 * 1024 * 1024) throw new RecognitionFailure('format');
  if (active >= 2) throw new RecognitionFailure('busy');
  active++;
  let worker: Worker | undefined;
  let timeout: NodeJS.Timeout | undefined;
  try {
    const task = new Worker(require.resolve('../../../scripts/receipt-worker.cjs'), {
      workerData: { bytes, urdu: language === 'urd' },
      env: {}, stdout: true, stderr: true, execArgv: [],
    });
    worker = task;
    task.stdout.resume();
    task.stderr.resume();
    return await new Promise<string>((resolve, reject) => {
      const fail = (stage: string) => reject(new RecognitionFailure(stage));
      timeout = setTimeout(() => fail('timeout'), 20000);
      task.once('error', () => fail('runtime'));
      task.once('exit', () => fail('stopped'));
      task.once('message', ({ text, stage }) => {
        if (stage) fail(stage);
        else if (typeof text !== 'string' || !text.trim() || text.length > 100000) fail('empty');
        else resolve(text);
      });
    });
  } catch (error) {
    if (error instanceof RecognitionFailure) throw error;
    throw new RecognitionFailure('startup');
  } finally {
    clearTimeout(timeout);
    try { await worker?.terminate(); } finally { active--; }
  }
}
