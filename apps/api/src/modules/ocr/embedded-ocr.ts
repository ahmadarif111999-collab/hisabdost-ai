import { Worker } from 'node:worker_threads';

// Bound both native image decoding and the WASM engine on a shared instance.
let active = 0;
export async function recognizeImage(bytes: Buffer, language: string) {
  const png = bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'));
  const jpeg = bytes.subarray(0,3).equals(Buffer.from('ffd8ff','hex'));
  if ((!png && !jpeg) || bytes.length > 10 * 1024 * 1024 || active >= 2) {
    throw Error('Receipt cannot be processed now');
  }
  active++;
  let worker: Worker | undefined;
  let timeout: NodeJS.Timeout | undefined;
  try {
    const task = new Worker(require.resolve('./image-worker'), {
      workerData: {bytes, urdu:language === 'urd'},
      env: {}, stdout: true, stderr: true,
    });
    worker = task;
    task.stdout.resume();
    task.stderr.resume();
    return await new Promise<string>((resolve, reject) => {
      const fail = () => reject(Error('Image recognition unavailable'));
      timeout = setTimeout(fail, 20000);
      task.once('error', fail);
      task.once('exit', fail);
      task.once('message', (text: unknown) => {
        if (typeof text !== 'string' || !text.trim() || text.length > 100000) fail();
        else resolve(text);
      });
    });
  } finally {
    clearTimeout(timeout);
    try { await worker?.terminate(); } finally { active--; }
  }
}
