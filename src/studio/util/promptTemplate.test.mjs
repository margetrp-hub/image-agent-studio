import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyPromptTemplateArgs,
  extractPromptTemplateArgs,
  readablePromptSummary
} from './promptTemplate.js';

test('extractPromptTemplateArgs extracts standard and JSON-escaped argument placeholders in order without duplicates', () => {
  const standard = 'Create {argument name="quantity" default="24"} stickers of {argument name="subject" default="cat"} in {argument name="quantity"} grid.';
  assert.deepEqual(extractPromptTemplateArgs(standard), [
    { name: 'quantity', defaultValue: '24' },
    { name: 'subject', defaultValue: 'cat' }
  ]);

  const jsonPrompt = '{\n  "type": "exploded view",\n  "background": "{argument name=\\"background color\\" default=\\"soft purple\\"}",\n  "logo": "∞ {argument name=\\"product name\\" default=\\"Meta Quest 3\\"}"\n}';
  assert.deepEqual(extractPromptTemplateArgs(jsonPrompt), [
    { name: 'background color', defaultValue: 'soft purple' },
    { name: 'product name', defaultValue: 'Meta Quest 3' }
  ]);
});

test('applyPromptTemplateArgs substitutes custom values and defaults cleanly across plain and JSON prompts', () => {
  const plain = 'A {argument name="platform" default="Taobao"} page for {argument name="product"}';
  assert.equal(
    applyPromptTemplateArgs(plain, { platform: 'Amazon', product: 'Noise-canceling Headphones' }),
    'A Amazon page for Noise-canceling Headphones'
  );
  assert.equal(
    applyPromptTemplateArgs(plain, {}),
    'A Taobao page for product'
  );

  const jsonPrompt = '{"header":{"logo":"∞ {argument name=\\"product name\\" default=\\"Meta Quest 3\\"}"}}';
  const filled = applyPromptTemplateArgs(jsonPrompt, { 'product name': 'Apple Vision Pro' });
  assert.equal(filled, '{"header":{"logo":"∞ Apple Vision Pro"}}');
  assert(!filled.includes('{argument'));
});

test('readablePromptSummary turns raw JSON and template tags into concise human-readable summaries', () => {
  const partialJson = '{ "type": "exploded view product diagram poster", "subject": "VR headset", "style": "clean high-tech 3D render", "background":';
  const jsonSummary = readablePromptSummary(partialJson);
  assert(!jsonSummary.startsWith('{'));
  assert(jsonSummary.includes('VR headset'));
  assert(jsonSummary.includes('exploded view product diagram poster'));

  const templated = '[中文] Create {argument name="quantity" default="24"} stickers of {argument name="hero" default="cyber panda"}!';
  const summary = readablePromptSummary(templated);
  assert(!summary.includes('[中文]'));
  assert(!summary.includes('{argument'));
  assert(summary.includes('24 stickers of cyber panda!'));
});
