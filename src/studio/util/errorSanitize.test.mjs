import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeErrorDisplay } from './errorSanitize.js';

test('sanitizeErrorDisplay redacts bearer/basic tokens, provider keys, headers, and sensitive query params', () => {
  const raw = "Request failed with Bearer short12 Bearer abc.def.ghi== Basic dXNlcjpwYXNz== sk-secret123456 rk-rotate987654 pk-pub12345678 AIzaSyD1234567890abcdef x-goog-api-key 'goog-space-val' x-goog-api-key: goog-secret-val https://example.com/v1?key=qkey123&apikey=abc123&refresh_token=rt777&client_secret=xyz789&password=pw888&token=tok999";
  const sanitized = sanitizeErrorDisplay(raw, 500);
  assert(!sanitized.includes('short12'));
  assert(!sanitized.includes('abc.def.ghi'));
  assert(!sanitized.includes('dXNlcjpwYXNz'));
  assert(!sanitized.includes('sk-secret123456'));
  assert(!sanitized.includes('rk-rotate987654'));
  assert(!sanitized.includes('pk-pub12345678'));
  assert(!sanitized.includes('AIzaSyD1234567890abcdef'));
  assert(!sanitized.includes('goog-space-val'));
  assert(!sanitized.includes('goog-secret-val'));
  assert(!sanitized.includes('qkey123'));
  assert(!sanitized.includes('abc123'));
  assert(!sanitized.includes('rt777'));
  assert(!sanitized.includes('xyz789'));
  assert(!sanitized.includes('pw888'));
  assert(!sanitized.includes('tok999'));
  assert(sanitized.includes('Bearer [REDACTED]'));
  assert(sanitized.includes('Basic [REDACTED]'));
  assert(sanitized.includes('sk-[REDACTED]'));
  assert(sanitized.includes('rk-[REDACTED]'));
  assert(sanitized.includes('pk-[REDACTED]'));
  assert(sanitized.includes('[REDACTED_API_KEY]'));
  assert(sanitized.includes('x-goog-api-key: [REDACTED]'));
  assert(sanitized.includes('?key=[REDACTED]'));
  assert(sanitized.includes('apikey=[REDACTED]'));
  assert(sanitized.includes('refresh_token=[REDACTED]'));
  assert(sanitized.includes('client_secret=[REDACTED]'));
  assert(sanitized.includes('password=[REDACTED]'));
});

test('sanitizeErrorDisplay caps output length to maxLength', () => {
  assert.equal(sanitizeErrorDisplay('a'.repeat(500)).length, 320);
});
