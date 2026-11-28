const PNG_SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
const METADATA_KEYWORD = 'ImageAgentStudio';
const ALLOWED_METADATA_KEYS = ['prompt', 'model', 'aspect', 'size', 'quality', 'resolutionTier', 'createdAt'];

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function isPngBytes(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < PNG_SIGNATURE.length + 12) return false;
  for (let i = 0; i < PNG_SIGNATURE.length; i++) {
    if (bytes[i] !== PNG_SIGNATURE[i]) return false;
  }
  return true;
}

async function toUint8Array(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (input && typeof input.arrayBuffer === 'function') {
    return new Uint8Array(await input.arrayBuffer());
  }
  return null;
}

function sanitizeMetadataPayload(metadata = {}) {
  const clean = {};
  for (const key of ALLOWED_METADATA_KEYS) {
    const value = metadata?.[key];
    if (value !== undefined && value !== null && String(value).trim()) {
      clean[key] = String(value).slice(0, key === 'prompt' ? 20000 : 120);
    }
  }
  return clean;
}

function buildTextChunk(keyword, payloadText) {
  const keywordBytes = encoder.encode(keyword);
  const textBytes = encoder.encode(payloadText);
  const data = new Uint8Array(keywordBytes.length + 1 + textBytes.length);
  data.set(keywordBytes, 0);
  data[keywordBytes.length] = 0;
  data.set(textBytes, keywordBytes.length + 1);

  const typeBytes = encoder.encode('tEXt');
  const crcInput = new Uint8Array(4 + data.length);
  crcInput.set(typeBytes, 0);
  crcInput.set(data, 4);
  const crc = crc32(crcInput);

  const chunk = new Uint8Array(12 + data.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.length, false);
  chunk.set(typeBytes, 4);
  chunk.set(data, 8);
  view.setUint32(8 + data.length, crc, false);
  return chunk;
}

export async function embedPngMetadata(input, metadata = {}) {
  const bytes = await toUint8Array(input);
  if (!isPngBytes(bytes)) return input;
  const clean = sanitizeMetadataPayload(metadata);
  if (!Object.keys(clean).length) return input;

  const chunks = [PNG_SIGNATURE];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = PNG_SIGNATURE.length;
  let inserted = false;
  const customChunk = buildTextChunk(METADATA_KEYWORD, JSON.stringify(clean));

  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset, false);
    const totalLength = 12 + length;
    if (offset + totalLength > bytes.length) return input;
    const type = decoder.decode(bytes.subarray(offset + 4, offset + 8));

    if (type === 'tEXt') {
      const data = bytes.subarray(offset + 8, offset + 8 + length);
      const sep = data.indexOf(0);
      const key = sep > 0 ? decoder.decode(data.subarray(0, sep)) : '';
      if (key === METADATA_KEYWORD) {
        offset += totalLength;
        continue;
      }
    }

    if (type === 'IEND' && !inserted) {
      chunks.push(customChunk);
      inserted = true;
    }

    chunks.push(bytes.subarray(offset, offset + totalLength));
    offset += totalLength;
    if (type === 'IEND') break;
  }

  if (!inserted) return input;
  const totalBytes = chunks.reduce((sum, part) => sum + part.length, 0);
  const output = new Uint8Array(totalBytes);
  let cursor = 0;
  for (const part of chunks) {
    output.set(part, cursor);
    cursor += part.length;
  }

  if (typeof Blob !== 'undefined' && input instanceof Blob) {
    return new Blob([output], { type: 'image/png' });
  }
  return output;
}

export async function extractPngMetadata(input) {
  const bytes = await toUint8Array(input);
  if (!isPngBytes(bytes)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = PNG_SIGNATURE.length;

  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset, false);
    const totalLength = 12 + length;
    if (offset + totalLength > bytes.length) return null;
    const type = decoder.decode(bytes.subarray(offset + 4, offset + 8));

    if (type === 'tEXt') {
      const data = bytes.subarray(offset + 8, offset + 8 + length);
      const sep = data.indexOf(0);
      if (sep > 0 && decoder.decode(data.subarray(0, sep)) === METADATA_KEYWORD) {
        try {
          const parsed = JSON.parse(decoder.decode(data.subarray(sep + 1)));
          return parsed && typeof parsed === 'object' ? sanitizeMetadataPayload(parsed) : null;
        } catch {
          return null;
        }
      }
    }
    if (type === 'IEND') break;
    offset += totalLength;
  }
  return null;
}
