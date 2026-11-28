import assert from 'node:assert/strict';
import test from 'node:test';
import { crc32, embedPngMetadata, extractPngMetadata } from './pngMetadata.js';

function createMinimalPng() {
  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdrData = new Uint8Array([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]);
  const chunk = (type, data) => {
    const out = new Uint8Array(12 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length, false);
    const typeBytes = new TextEncoder().encode(type);
    out.set(typeBytes, 4);
    out.set(data, 8);
    const crcInput = new Uint8Array(4 + data.length);
    crcInput.set(typeBytes, 0);
    crcInput.set(data, 4);
    view.setUint32(8 + data.length, crc32(crcInput), false);
    return out;
  };
  const ihdr = chunk('IHDR', ihdrData);
  const iend = chunk('IEND', new Uint8Array(0));
  const png = new Uint8Array(signature.length + ihdr.length + iend.length);
  png.set(signature, 0);
  png.set(ihdr, signature.length);
  png.set(iend, signature.length + ihdr.length);
  return png;
}

test('embeds and extracts UTF-8 studio metadata in PNG chunks', async () => {
  const basePng = createMinimalPng();
  const withMeta = await embedPngMetadata(basePng, {
    prompt: '雨后的东京街角，柔焦霓虹与水面倒影',
    model: 'gpt-image-2',
    aspect: '16:9',
    size: '1536x1024',
    quality: 'high',
    resolutionTier: '2k',
    secretToken: 'should-be-stripped'
  });

  assert.ok(withMeta instanceof Uint8Array);
  assert.ok(withMeta.length > basePng.length);

  const extracted = await extractPngMetadata(withMeta);
  assert.deepEqual(extracted, {
    prompt: '雨后的东京街角，柔焦霓虹与水面倒影',
    model: 'gpt-image-2',
    aspect: '16:9',
    size: '1536x1024',
    quality: 'high',
    resolutionTier: '2k'
  });

  // Re-embedding replaces existing metadata chunk rather than duplicating it.
  const overwritten = await embedPngMetadata(withMeta, { prompt: 'Updated prompt', model: 'flux' });
  const extracted2 = await extractPngMetadata(overwritten);
  assert.deepEqual(extracted2, { prompt: 'Updated prompt', model: 'flux' });
});

test('handles non-PNG payloads gracefully without throwing', async () => {
  const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  const out = await embedPngMetadata(jpegBytes, { prompt: 'ignored' });
  assert.equal(out, jpegBytes);
  assert.equal(await extractPngMetadata(jpegBytes), null);
});
