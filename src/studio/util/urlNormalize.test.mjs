import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeProviderEndpoint } from './urlNormalize.js';

test('normalizeProviderEndpoint trims endpoint paths and adds scheme safely', () => {
  const fullOpenAI = normalizeProviderEndpoint('https://api.openai.com/v1/images/generations');
  assert.equal(fullOpenAI.url, 'https://api.openai.com/v1');
  assert.equal(fullOpenAI.corrected, true);
  assert.equal(fullOpenAI.reason, 'trimmed_endpoint_path');

  const openRouterChat = normalizeProviderEndpoint('  openrouter.ai/api/v1/chat/completions  ');
  assert.equal(openRouterChat.url, 'https://openrouter.ai/api/v1');
  assert.equal(openRouterChat.corrected, true);

  const geminiFull = normalizeProviderEndpoint('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-image:generateContent?key=secret', 'gemini-compatible');
  assert.equal(geminiFull.url, 'https://generativelanguage.googleapis.com');
  assert.equal(geminiFull.corrected, true);

  const localHost = normalizeProviderEndpoint('127.0.0.1:8787/');
  assert.equal(localHost.url, 'http://127.0.0.1:8787');
  assert.equal(localHost.corrected, true);

  const alreadyClean = normalizeProviderEndpoint('https://gateway.example.com/v1');
  assert.equal(alreadyClean.url, 'https://gateway.example.com/v1');
  assert.equal(alreadyClean.corrected, false);
});
