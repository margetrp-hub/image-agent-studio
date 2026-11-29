import assert from 'node:assert/strict';
import test from 'node:test';
import {
  apiKeyDisplay,
  apiKeyMeta,
  maskApiKey,
  providerLabel,
  usesGatewayAccount
} from './util/providerSettings.js';

test('maskApiKey masks both short and standard keys without revealing full secret', () => {
  assert.equal(maskApiKey(''), '');
  assert.equal(maskApiKey('abcd1234'), 'ab...34');
  assert.equal(maskApiKey('sk-1234567890abcdef'), 'sk-123...cdef');
  assert.equal(maskApiKey('sk-12...ef'), 'sk-12...ef');
});

test('apiKeyDisplay, apiKeyMeta and usesGatewayAccount summarize credentials accurately', () => {
  assert.equal(apiKeyDisplay({ plain: 'sk-1234567890abcdef' }), 'sk-123...cdef');
  assert.equal(apiKeyMeta({ status: 1, scope: 'Image' }), 'Active · Image');
  assert.equal(usesGatewayAccount({ apiKeySource: 'gateway' }), true);
  assert.equal(usesGatewayAccount({ apiKeySource: 'manual' }), false);
});

test('providerLabel translates platform/linked/manual sources using translator when provided', () => {
  const t = (key, fallback) => `t:${key}:${fallback}`;
  assert.equal(
    providerLabel({ apiKeySource: 'platform', providerName: '' }, null, t),
    't:platform.providerLabel:平台供应商'
  );
  assert.equal(
    providerLabel({ apiKeySource: 'linked', providerName: '' }, null, t),
    't:settings.boundProvider:绑定供应商'
  );
  assert.equal(
    providerLabel({ apiKeySource: 'manual', providerId: 'official-openai' }, null),
    'Official OpenAI'
  );
  assert.equal(
    providerLabel({ apiKeySource: 'manual', providerId: 'official-openai' }, null, t),
    't:providers.official-openai:Official OpenAI'
  );
});
