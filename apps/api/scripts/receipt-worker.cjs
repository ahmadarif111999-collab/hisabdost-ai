// A standalone Node entry keeps the worker independent of Nest's TypeScript
// loader. Only return stage names on failure, never filenames or image data.
const { parentPort, workerData } = require('node:worker_threads');
const { dirname, join } = require('node:path');
const { readFile } = require('node:fs/promises');
const { gunzipSync } = require('node:zlib');

let stage = 'decoder';
async function recognize({ bytes, urdu }) {
  const sharp = require('sharp');
  stage = 'decode';
  const image = sharp(bytes, { limitInputPixels: 24_000_000, failOn: 'warning' });
  const meta = await image.metadata();
  if (!['png', 'jpeg'].includes(meta.format)) throw Error('Unsupported format');
  const { data, info } = await image.rotate().flatten({ background: 'white' })
    .resize(2200, 2200, { fit: 'inside', withoutEnlargement: true })
    .toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  if (info.channels !== 4) throw Error('Invalid channels');

  stage = 'engine';
  const { createOCREngine } = require('tesseract-wasm');
  stage = 'binary';
  const wasmBinary = await readFile(join(dirname(require.resolve('tesseract-wasm')), 'tesseract-core.wasm'));
  stage = 'language';
  const model = urdu
    ? require.resolve('@tesseract.js-data/urd/4.0.0_best_int/urd.traineddata.gz')
    : require.resolve('@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz');
  const trained = gunzipSync(await readFile(model));
  stage = 'initialize';
  const engine = await createOCREngine({ wasmBinary });
  try {
    engine.loadModel(trained);
    stage = 'recognize';
    engine.loadImage({ width: info.width, height: info.height,
      data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength) });
    return engine.getText().trim();
  } finally {
    engine.destroy();
  }
}

if (parentPort) {
  void recognize(workerData)
    .then(text => parentPort.postMessage({ text }), () => parentPort.postMessage({ stage }));
}
