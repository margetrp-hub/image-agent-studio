import assert from 'node:assert/strict';
import test from 'node:test';
import { createZipBlob, createZipBytes } from './zipExport.js';

function parseStoredZipEntries(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder();
  const entries = [];
  let offset = 0;
  while (offset + 30 <= bytes.length && view.getUint32(offset, true) === 0x04034b50) {
    const nameLen = view.getUint16(offset + 26, true);
    const extraLen = view.getUint16(offset + 28, true);
    const size = view.getUint32(offset + 18, true);
    const name = decoder.decode(bytes.subarray(offset + 30, offset + 30 + nameLen));
    const dataStart = offset + 30 + nameLen + extraLen;
    const data = bytes.subarray(dataStart, dataStart + size);
    entries.push({ name, data });
    offset = dataStart + size;
  }
  return { entries, nextSignature: view.getUint32(offset, true) };
}

test('creates valid store-mode ZIP archive with deduplicated UTF-8 names', async () => {
  const zip = createZipBytes([
    { name: '作品/海报.txt', data: '你好世界' },
    { name: '作品/海报.txt', data: 'second' },
    { name: 'raw.bin', data: new Uint8Array([1, 2, 3, 4]) }
  ]);

  const parsed = parseStoredZipEntries(zip);
  assert.equal(parsed.entries.length, 3);
  assert.equal(parsed.nextSignature, 0x02014b50);
  assert.equal(parsed.entries[0].name, '作品/海报.txt');
  assert.equal(new TextDecoder().decode(parsed.entries[0].data), '你好世界');
  assert.equal(parsed.entries[1].name, '作品/海报-2.txt');
  assert.deepEqual(Array.from(parsed.entries[2].data), [1, 2, 3, 4]);

  const blob = createZipBlob([{ name: 'a.txt', data: 'ok' }]);
  assert.equal(blob.type, 'application/zip');
  assert.ok(blob.size > 60);
});
