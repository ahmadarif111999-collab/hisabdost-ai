// Separate engine per receipt. The parent terminates the worker on timeout.
// No downloads, filesystem copies of the receipt, or shared recognition state.
import { parentPort, workerData } from 'node:worker_threads';
import { dirname, join } from 'node:path';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import sharp from 'sharp';
import { createOCREngine } from 'tesseract-wasm';

async function recognize(bytes: Uint8Array, urdu: boolean) {
  const image = sharp(bytes, { limitInputPixels: 24_000_000, failOn: 'warning' });
  const meta = await image.metadata();
  if (meta.format !== 'png' && meta.format !== 'jpeg') throw Error('Unsupported receipt format');
  const { data, info } = await image.rotate().flatten({background:'white'})
    .resize(2200, 2200, {fit:'inside', withoutEnlargement:true})
    .toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject:true });
  if (info.channels !== 4) throw Error('Unexpected image layout');
  const wasmBinary = await readFile(join(dirname(require.resolve('tesseract-wasm')), 'tesseract-core.wasm'));
  const model = urdu
    ? require.resolve('@tesseract.js-data/urd/4.0.0_best_int/urd.traineddata.gz')
    : require.resolve('@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz');
  const engine = await createOCREngine({wasmBinary});
  try {
    engine.loadModel(gunzipSync(await readFile(model)));
    engine.loadImage({width:info.width,height:info.height,
      data:new Uint8ClampedArray(data.buffer,data.byteOffset,data.byteLength)} as ImageData);
    return engine.getText().trim();
  } finally {
    engine.destroy();
  }
}

if (parentPort) {
  const port = parentPort;
  void recognize(workerData.bytes, workerData.urdu)
    .then(text => port.postMessage(text), () => port.postMessage(null));
}
