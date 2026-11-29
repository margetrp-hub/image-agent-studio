import assert from 'node:assert/strict';
import test from 'node:test';
import { QUICK_PROVIDER_PRESETS, STARTER_PROMPT_PRESETS } from './presets.js';
import { findImageProvider } from './registry.js';
import { dictionaries } from '../i18n.js';

test('quick provider presets are unique, balanced, and have matching i18n keys', () => {
  assert.equal(QUICK_PROVIDER_PRESETS.length >= 6, true);
  const ids = new Set();
  for (const preset of QUICK_PROVIDER_PRESETS) {
    assert.equal(Boolean(preset.id), true);
    assert.equal(ids.has(preset.id), false);
    ids.add(preset.id);
    assert.equal(Boolean(preset.labelKey?.startsWith('presets.')), true);
    assert.equal(Boolean(preset.providerId), true);
    assert.ok(findImageProvider(preset.providerId), `Preset ${preset.id} providerId ${preset.providerId} must exist in IMAGE_PROVIDER_REGISTRY`);
    const keyPart = preset.labelKey.split('.')[1];
    assert.equal(typeof dictionaries['zh-CN']?.presets?.[keyPart], 'string');
    assert.equal(typeof dictionaries.en?.presets?.[keyPart], 'string');
  }
});

test('starter prompt presets provide both zh-CN and en translations', () => {
  assert.equal(STARTER_PROMPT_PRESETS.length >= 3, true);
  for (const starter of STARTER_PROMPT_PRESETS) {
    const titleKey = starter.titleKey.split('.')[1];
    const promptKey = starter.promptKey.split('.')[1];
    assert.equal(typeof dictionaries['zh-CN']?.presets?.[titleKey], 'string');
    assert.equal(typeof dictionaries['zh-CN']?.presets?.[promptKey], 'string');
    assert.equal(typeof dictionaries.en?.presets?.[titleKey], 'string');
    assert.equal(typeof dictionaries.en?.presets?.[promptKey], 'string');
  }
});
