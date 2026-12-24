const assert = require('node:assert/strict');
const sharp = require('sharp');
const { recognizeImage } = require('../dist/modules/ocr/embedded-ocr');
const { RuleFallbackParserService } = require('../dist/modules/ai/providers/rule-fallback-parser.service');

async function check() {
  const parser = new RuleFallbackParserService();
  const parse = text => parser.parseReceiptFromText(text);
  const invoice = 'Invoice No 72185\nDate 2026-12-08\nTotal PKR 248.00';
  assert.equal(parse(invoice).totalAmount, 248);
  assert.equal(parse('Invoice No 72185\nDate 2026-12-08').totalAmount, undefined);
  assert.equal(parse('Subtotal 95\nTotal 110\nTotal 125').totalAmount, undefined);
  assert.equal(parse('Total -100').totalAmount, undefined);
  assert.equal(parse('Total PKR 1,20').totalAmount, undefined);
  assert.equal(parse('Grand total: Rs. 12,345.67').totalAmount, 12345.67);
  await assert.rejects(recognizeImage(Buffer.from('invalid'), 'eng'));
  await assert.rejects(recognizeImage(Buffer.from('89504e470d0a1a0a', 'hex'), 'eng'));
  const svg = Buffer.from('<svg width="890" height="252" xmlns="http://www.w3.org/2000/svg">' +
    '<rect width="100%" height="100%" fill="white"/>' +
    invoice.split('\n').map((s,i) => '<text x="40" y="' + (60+i*74) +
      '" font-family="sans-serif" font-size="42">' + s + '</text>').join('') + '</svg>');
  for (const format of ['png', 'jpeg']) {
    const text = await recognizeImage(await sharp(svg)[format]().toBuffer(), 'eng');
    assert.match(text, /72185/);
    assert.equal(parse(text).totalAmount, 248);
  }
  console.log('PASS private PNG/JPEG recognition, invalid input, missing and ambiguous receipt totals');
}
check().catch(error => { console.error(error); process.exitCode = 1; });
