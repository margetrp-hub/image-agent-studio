import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveSessionStateFromSnapshot, notifySessionSnapshotChange } from './sessionApply.js';

const mockDeps = {
  fallbackCustomSize: '1024x1024',
  imageModels: ['gpt-image-2'],
  videoModels: ['grok-imagine-video'],
  generationQueueLimit: 0,
  normalizeSize: (v) => v || '1024x1024',
  normalizeAspect: (v) => v || '1:1',
  normalizeQuality: (v) => v || 'medium',
  normalizeResolutionTier: (v) => v || '1k',
  normalizeOutputFormat: (v) => v || 'png',
  normalizeModeration: (v) => v || 'auto',
  normalizeCount: (v) => Math.max(1, Number(v) || 1),
  normalizeVideoAspect: (v) => v || '16:9',
  normalizeVideoDuration: (v) => Number(v) || 5,
  normalizeVideoFps: (v) => Number(v) || 24,
  normalizeVideoMotion: (v) => v || 'medium',
  normalizeVideoStyle: (v) => v || 'natural',
  normalizeVideoQuality: (v) => v || 'standard',
  serializeGenerationQueueItem: (item) => (item?.id ? { ...item } : null),
  serializeAssistantMessage: (item) => (item?.content ? { ...item } : null),
  serializePromptSuggestion: (v) => v || null,
  hasRestorableServerGeneration: (snap) => Boolean(snap?.generationQueue?.some((q) => q.remote))
};

test('deriveSessionStateFromSnapshot distinguishes interrupted job branches safely', () => {
  const withRestorableServer = deriveSessionStateFromSnapshot({
    mode: 'image',
    prompt: 'glass atrium',
    status: 'loading',
    generationQueue: [{ id: 'j1', remote: true, status: 'running' }],
    results: []
  }, mockDeps);
  assert.equal(withRestorableServer.status, 'loading');
  assert.equal(withRestorableServer.progress.stage, 'upstream');

  const withoutServerWithResult = deriveSessionStateFromSnapshot({
    mode: 'image',
    prompt: 'ceramic vase',
    status: 'loading',
    generationQueue: [],
    results: ['/studio-api/assets/a.png']
  }, mockDeps);
  assert.equal(withoutServerWithResult.status, 'error');
  assert.equal(withoutServerWithResult.progress.stage, 'pending_review');

  const withoutServerNoResult = deriveSessionStateFromSnapshot({
    mode: 'image',
    prompt: 'pending check',
    status: 'loading',
    generationQueue: [],
    results: []
  }, mockDeps);
  assert.equal(withoutServerNoResult.status, 'error');
  assert.equal(withoutServerNoResult.progress.stage, 'failed');
});

test('notifySessionSnapshotChange deduplicates identical encoded payloads', async () => {
  const sent = [];
  const lastRef = { current: '' };
  const encodePayload = (s) => (s ? JSON.stringify({ prompt: s.prompt, mode: s.mode }) : '');
  const snapA = { prompt: 'a', mode: 'image' };
  const snapB = { prompt: 'a', mode: 'image' };
  const snapC = { prompt: 'b', mode: 'image' };

  assert.equal(notifySessionSnapshotChange(snapA, {
    encodePayload,
    lastEncodedRef: lastRef,
    onSessionSnapshot: (snap) => sent.push(snap)
  }), snapA);
  assert.equal(notifySessionSnapshotChange(snapB, {
    encodePayload,
    lastEncodedRef: lastRef,
    onSessionSnapshot: (snap) => sent.push(snap)
  }), snapB);
  await Promise.resolve();
  assert.equal(sent.length, 1);

  assert.equal(notifySessionSnapshotChange(snapC, {
    encodePayload,
    lastEncodedRef: lastRef,
    onSessionSnapshot: (snap) => sent.push(snap)
  }), snapC);
  await Promise.resolve();
  assert.equal(sent.length, 2);
});
