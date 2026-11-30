import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildCategoryGroups,
  categoryLabel,
  collectStateBlobUrls,
  connectionReady,
  referenceRoleLabel,
  workspaceLabel
} from './studioHelpers.js';
import { formatUserPrompt } from '../generation/promptComposition.js';
import { createTranslator } from '../i18n.js';

test('studioHelpers localize category, reference role, and workspace labels via translator', () => {
  const tZh = createTranslator('zh-CN');
  const tEn = createTranslator('en');

  assert.equal(categoryLabel('All', tZh), '全部分类');
  assert.equal(categoryLabel('All', tEn), 'All Categories');
  assert.equal(categoryLabel('Posters & Typography', tEn), 'Posters & Typography');
  assert.equal(categoryLabel('Posters & Typography', tZh), '海报字体');

  assert.equal(referenceRoleLabel('style', tZh), '风格');
  assert.equal(referenceRoleLabel('style', tEn), 'Style');
  assert.equal(workspaceLabel('video', tEn), 'Video');
  assert.equal(workspaceLabel('video', tZh), '视频创作');
});

test('buildCategoryGroups, connectionReady, and collectStateBlobUrls behave accurately', () => {
  const tEn = createTranslator('en');
  const groups = buildCategoryGroups([
    { id: '1', category: 'Products & E-commerce', thumbnail: '/studio-api/library-assets/1.webp' },
    { id: '2', category: 'Products & E-commerce', thumbnail: '/studio-api/library-assets/2.webp' }
  ], tEn);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].count, 2);
  assert.equal(groups[0].label, 'Products & E-commerce');
  assert.ok(groups[0].cover.startsWith('/studio-api/library-assets/category-covers/'));

  assert.equal(connectionReady({ apiKeySource: 'manual', manualApiKey: 'sk-1', manualGatewayBaseUrl: 'https://api.example.com/v1' }, null, false), true);
  assert.equal(connectionReady({ apiKeySource: 'manual', manualApiKey: '', manualGatewayBaseUrl: 'https://api.example.com/v1' }, null, false), false);
  assert.equal(connectionReady({ apiKeySource: 'platform', platformProviderId: 'p1' }, null, true), true);

  const blobs = collectStateBlobUrls({
    results: ['blob:http://localhost/1', 'https://example.com/2.png'],
    canvasNodes: [{ url: 'blob:http://localhost/3', fallbackUrl: 'blob:http://localhost/1' }],
    previewVideo: { url: 'blob:http://localhost/4' }
  });
  assert.deepEqual([...blobs].sort(), [
    'blob:http://localhost/1',
    'blob:http://localhost/3',
    'blob:http://localhost/4'
  ]);
});

test('formatUserPrompt strips multiline and single-line Root prompt wrappers cleanly', () => {
  assert.equal(
    formatUserPrompt('Root prompt: 卧室直闪情绪写真 提示词: 竖版 9:16，写实人像摄影'),
    '竖版 9:16，写实人像摄影'
  );
  assert.equal(
    formatUserPrompt('Root prompt:\n极简陶瓷花瓶\n\nPrevious result prompt to inherit:\n极简陶瓷花瓶\n\nNext change request:\n加入暖色侧光'),
    '加入暖色侧光'
  );
});
