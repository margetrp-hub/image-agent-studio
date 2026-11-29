import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeErrorDisplay } from './errorSanitize.js';

test('sanitizeErrorDisplay redacts bearer/basic tokens, provider keys, headers, and sensitive query params', () => {
  const raw = 'Request failed with Bearer abc.def.ghi Basic dXNlcjpwYXNz sk-secret123456 rk-rotate987654 pk-pub12345678 AIzaSyD1234567890abcdef x-goog-api-key: goog-secret-val https://example.com/v1?apikey=abc123&client_secret=xyz789&token=tok999';
  const sanitized = sanitizeErrorDisplay(raw, 500);
  assert(!sanitized.includes('abc.def.ghi'));
  assert(!sanitized.includes('dXNlcjpwYXNz'));
  assert(!sanitized.includes('sk-secret123456'));
  assert(!sanitized.includes('rk-rotate987654'));
  assert(!sanitized.includes('pk-pub12345678'));
  assert(!sanitized.includes('AIzaSyD1234567890abcdef'));
  assert(!sanitized.includes('goog-secret-val'));
  assert(!sanitized.includes('abc123'));
  assert(!sanitized.includes('xyz789'));
  assert(!sanitized.includes('tok999'));
  assert(sanitized.includes('Bearer [REDACTED]'));
  assert(sanitized.includes('sk-[REDACTED]'));
  assert(sanitized.includes('rk-[REDACTED]'));
  assert(sanitized.includes('pk-[REDACTED]'));
  assert(sanitized.includes('AIza[REDACTED]'));
  assert(sanitized.includes('x-goog-api-key: [REDACTED]'));
  assert(sanitized.includes('apikey=[REDACTED]'));
  assert(sanitized.includes('client_secret=[REDACTED]'));
});

test('sanitizeErrorDisplay caps output length to maxLength', () => {
  assert.equal(sanitizeErrorDisplay('a'.repeat(500)).length, 320);
});
