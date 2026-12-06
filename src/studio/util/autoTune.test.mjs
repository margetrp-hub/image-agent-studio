import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUTO_TUNE_DEFAULT_CONFIG,
  AUTO_TUNE_PREFS_STORAGE_KEY,
  buildCritiqueRequirementsText,
  compressImageUrlForCritique,
  decideNextAutoRunStep,
  loadAutoTunePrefs,
  normalizeAutoTuneConfig,
  parseCritiqueResponse,
  pickLatestCanvasContinuationNode,
  saveAutoTunePrefs
} from './autoTune.js';

test('normalizeAutoTuneConfig applies defaults and clamps bounds', () => {
  assert.deepEqual(normalizeAutoTuneConfig(), AUTO_TUNE_DEFAULT_CONFIG);
  assert.deepEqual(normalizeAutoTuneConfig(null), AUTO_TUNE_DEFAULT_CONFIG);

  const clamped = normalizeAutoTuneConfig({
    mode: 'invalid-mode',
    maxRounds: 99,
    targetScore: 10,
    focusTags: ['clarity', 'clarity', '', 'lighting'],
    autoApplyQuality: false
  });
  assert.equal(clamped.mode, 'off');
  assert.equal(clamped.maxRounds, 8);
  assert.equal(clamped.targetScore, 50);
  assert.deepEqual(clamped.focusTags, ['clarity', 'lighting']);
  assert.equal(clamped.autoApplyQuality, false);

  const lowBounds = normalizeAutoTuneConfig({
    mode: 'auto-tune',
    maxRounds: 0,
    targetScore: 150
  });
  assert.equal(lowBounds.mode, 'auto-tune');
  assert.equal(lowBounds.maxRounds, 1);
  assert.equal(lowBounds.targetScore, 100);
});

test('buildCritiqueRequirementsText formats tags and custom criteria cleanly', () => {
  const empty = buildCritiqueRequirementsText();
  assert.equal(empty, '');

  const combined = buildCritiqueRequirementsText({
    requirements: '  sharp eyes, clean background  ',
    focusTags: ['clarity', 'hands'],
    tagLabels: { clarity: 'Sharpness', hands: 'Hands' }
  });
  assert.match(combined, /Focus: Sharpness, Hands/);
  assert.match(combined, /sharp eyes, clean background/);
});

test('parseCritiqueResponse parses fenced JSON, inline JSON, and structured objects safely', () => {
  const fenced = [
    '```json',
    '{',
    '  "score": 73,',
    '  "passed": false,',
    '  "summary": "Subject is clear but hands are distorted",',
    '  "issues": ["Extra finger on left hand", "  "],',
    '  "suggestions": ["Specify five natural fingers"],',
    '  "tunedPrompt": "cinematic portrait, five natural fingers",',
    '  "paramPatch": { "quality": "high", "count": 99 }',
    '}',
    '```'
  ].join('\n');

  const parsedFenced = parseCritiqueResponse(fenced, { targetScore: 85 });
  assert.equal(parsedFenced.score, 73);
  assert.equal(parsedFenced.passed, false);
  assert.equal(parsedFenced.summary, 'Subject is clear but hands are distorted');
  assert.deepEqual(parsedFenced.issues, ['Extra finger on left hand']);
  assert.deepEqual(parsedFenced.suggestions, ['Specify five natural fingers']);
  assert.equal(parsedFenced.tunedPrompt, 'cinematic portrait, five natural fingers');
  assert.deepEqual(parsedFenced.paramPatch, { quality: 'high' });
  assert.equal(parsedFenced.parseFailed, false);

  const inlineJson = parseCritiqueResponse('Review result: {"score": 92, "summary": "Great"}', { targetScore: 85 });
  assert.equal(inlineJson.score, 92);
  assert.equal(inlineJson.passed, true);

  const structured = parseCritiqueResponse({
    score: 120,
    passed: true,
    tunedPrompt: 'refined prompt',
    paramPatch: { quality: 'ultra-invalid' }
  });
  assert.equal(structured.score, 100);
  assert.equal(structured.passed, true);
  assert.equal(structured.paramPatch, null);
});

test('parseCritiqueResponse degrades gracefully on non-JSON plain text', () => {
  const degraded = parseCritiqueResponse('Model refused to return JSON, look at lighting');
  assert.equal(degraded.score, 0);
  assert.equal(degraded.passed, false);
  assert.equal(degraded.tunedPrompt, '');
  assert.equal(degraded.parseFailed, true);
  assert.match(degraded.summary, /look at lighting/);
});

test('decideNextAutoRunStep stops when mode is off', () => {
  const step = decideNextAutoRunStep({ mode: 'off', round: 1, maxRounds: 3, basePrompt: 'cat' });
  assert.equal(step.action, 'stop');
  assert.equal(step.reason, 'mode_off');
});

test('decideNextAutoRunStep handles continuous mode up to maxRounds', () => {
  const next = decideNextAutoRunStep({ mode: 'continuous', round: 1, maxRounds: 3, basePrompt: 'neon city' });
  assert.equal(next.action, 'continue');
  assert.equal(next.nextRound, 2);
  assert.equal(next.nextPrompt, 'neon city');

  const stop = decideNextAutoRunStep({ mode: 'continuous', round: 3, maxRounds: 3, basePrompt: 'neon city' });
  assert.equal(stop.action, 'stop');
  assert.equal(stop.reason, 'max_rounds');
});

test('decideNextAutoRunStep converges on target score or passed flag in auto-tune mode', () => {
  const byScore = decideNextAutoRunStep({
    mode: 'auto-tune',
    round: 1,
    maxRounds: 3,
    targetScore: 85,
    critique: { score: 85, passed: false, tunedPrompt: 'x' },
    basePrompt: 'portrait'
  });
  assert.equal(byScore.action, 'stop');
  assert.equal(byScore.reason, 'target_reached');

  const byPassed = decideNextAutoRunStep({
    mode: 'auto-tune',
    round: 2,
    maxRounds: 3,
    targetScore: 90,
    critique: { score: 82, passed: true, tunedPrompt: 'x' },
    basePrompt: 'portrait'
  });
  assert.equal(byPassed.action, 'stop');
  assert.equal(byPassed.reason, 'target_reached');
});

test('decideNextAutoRunStep stops at maxRounds even if auto-tune score is below target', () => {
  const step = decideNextAutoRunStep({
    mode: 'auto-tune',
    round: 3,
    maxRounds: 3,
    targetScore: 85,
    critique: { score: 70, passed: false, tunedPrompt: 'better prompt' },
    basePrompt: 'portrait'
  });
  assert.equal(step.action, 'stop');
  assert.equal(step.reason, 'max_rounds');
});

test('decideNextAutoRunStep applies tunedPrompt and allowed paramPatch when continuing', () => {
  const withPatch = decideNextAutoRunStep({
    mode: 'auto-tune',
    round: 1,
    maxRounds: 3,
    targetScore: 85,
    critique: {
      score: 73,
      passed: false,
      tunedPrompt: 'sharp studio portrait, 85mm lens',
      paramPatch: { quality: 'high' }
    },
    basePrompt: 'portrait',
    autoApplyQuality: true,
    allowedQualities: ['medium', 'high']
  });
  assert.equal(withPatch.action, 'continue');
  assert.equal(withPatch.nextRound, 2);
  assert.equal(withPatch.nextPrompt, 'sharp studio portrait, 85mm lens');
  assert.deepEqual(withPatch.paramPatch, { quality: 'high' });

  const disallowedPatch = decideNextAutoRunStep({
    mode: 'auto-tune',
    round: 1,
    maxRounds: 3,
    targetScore: 85,
    critique: {
      score: 73,
      passed: false,
      tunedPrompt: '',
      paramPatch: { quality: 'high' }
    },
    basePrompt: 'fallback prompt',
    autoApplyQuality: false
  });
  assert.equal(disallowedPatch.action, 'continue');
  assert.equal(disallowedPatch.nextPrompt, 'fallback prompt');
  assert.equal(disallowedPatch.paramPatch, null);
});

test('compressImageUrlForCritique degrades safely outside DOM canvas environments', async () => {
  assert.equal(await compressImageUrlForCritique(''), '');
  const passthrough = await compressImageUrlForCritique('https://example.com/a.png');
  assert.equal(passthrough, 'https://example.com/a.png');
});

test('compressImageUrlForCritique compresses blob URLs via Image+Canvas without calling fetch (CSP safe)', async () => {
  const prevDocument = globalThis.document;
  const prevImage = globalThis.Image;
  const prevFetch = globalThis.fetch;
  let fetchCalled = false;
  let crossOriginSet = false;
  let drawnDims = null;

  globalThis.fetch = async () => {
    fetchCalled = true;
    throw new Error('fetch must not be called for blob: URLs');
  };
  globalThis.Image = class MockImage {
    set crossOrigin(val) {
      if (val) crossOriginSet = true;
    }
    set src(val) {
      this._src = val;
      this.naturalWidth = 2048;
      this.naturalHeight = 1024;
      queueMicrotask(() => this.onload?.());
    }
  };
  globalThis.document = {
    createElement(tag) {
      if (tag !== 'canvas') return {};
      return {
        width: 0,
        height: 0,
        getContext() {
          return {
            drawImage(_img, _x, _y, w, h) {
              drawnDims = { w, h };
            }
          };
        },
        toDataURL() {
          return 'data:image/jpeg;base64,MOCKJPEG';
        }
      };
    }
  };

  try {
    const out = await compressImageUrlForCritique('blob:http://127.0.0.1:4173/abc-123');
    assert.equal(out, 'data:image/jpeg;base64,MOCKJPEG');
    assert.equal(fetchCalled, false);
    assert.equal(crossOriginSet, false);
    assert.deepEqual(drawnDims, { w: 1024, h: 512 });
  } finally {
    globalThis.document = prevDocument;
    globalThis.Image = prevImage;
    globalThis.fetch = prevFetch;
  }
});

test('loadAutoTunePrefs and saveAutoTunePrefs persist preferences while keeping mode off', () => {
  const prevStorage = globalThis.localStorage;
  const store = new Map();
  globalThis.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, val) => store.set(key, String(val))
  };
  try {
    saveAutoTunePrefs({
      mode: 'auto-tune',
      maxRounds: 6,
      targetScore: 92,
      focusTags: ['clarity', 'lighting'],
      autoApplyQuality: false
    });
    const rawSaved = JSON.parse(store.get(AUTO_TUNE_PREFS_STORAGE_KEY));
    assert.equal(rawSaved.maxRounds, 6);
    assert.equal(rawSaved.targetScore, 92);
    assert.equal('mode' in rawSaved, false);

    const loaded = loadAutoTunePrefs();
    assert.equal(loaded.maxRounds, 6);
    assert.equal(loaded.targetScore, 92);
    assert.deepEqual(loaded.focusTags, ['clarity', 'lighting']);
    assert.equal(loaded.autoApplyQuality, false);

    store.set(AUTO_TUNE_PREFS_STORAGE_KEY, '{broken-json');
    assert.deepEqual(loadAutoTunePrefs(), {
      maxRounds: 3,
      targetScore: 85,
      focusTags: [],
      autoApplyQuality: true
    });
  } finally {
    globalThis.localStorage = prevStorage;
  }
});

test('pickLatestCanvasContinuationNode returns most recent non-video node', () => {
  assert.equal(pickLatestCanvasContinuationNode([]), null);
  assert.equal(pickLatestCanvasContinuationNode([{ id: 'v1', kind: 'video', url: 'a.mp4' }]), null);

  const picked = pickLatestCanvasContinuationNode([
    { id: 'img-1', kind: 'image', url: '1.png', prompt: 'first' },
    { id: 'vid-1', kind: 'video', url: '1.mp4', prompt: 'video' },
    { id: 'img-2', kind: 'image', url: '2.png', prompt: 'second' },
    { id: 'vid-2', kind: 'video', url: '2.mp4', prompt: 'video2' }
  ]);
  assert.equal(picked?.id, 'img-2');
});

test('compressImageUrlForCritique prefers protected persistedUrl over stale unmounted blob: and never returns blob:', async () => {
  const prevDocument = globalThis.document;
  const prevImage = globalThis.Image;
  const prevUrl = globalThis.URL;
  const loadedSrcs = [];
  const revokedUrls = [];

  globalThis.URL = {
    ...prevUrl,
    revokeObjectURL: (u) => revokedUrls.push(u)
  };
  globalThis.Image = class MockImage {
    set src(val) {
      loadedSrcs.push(val);
      this.naturalWidth = 512;
      this.naturalHeight = 512;
      queueMicrotask(() => this.onload?.());
    }
  };
  globalThis.document = {
    querySelectorAll: () => [],
    createElement: (tag) => (tag !== 'canvas' ? {} : {
      width: 0,
      height: 0,
      getContext: () => ({ drawImage: () => {} }),
      toDataURL: () => 'data:image/jpeg;base64,RECOVERED'
    })
  };

  try {
    const recovered = await compressImageUrlForCritique('blob:http://127.0.0.1/stale-blob', {
      fallbackUrls: ['/studio-api/history/r1/assets/0.png'],
      resolveProtectedUrl: async () => 'blob:http://127.0.0.1/fresh-protected-blob'
    });
    assert.equal(recovered, 'data:image/jpeg;base64,RECOVERED');
    assert.deepEqual(loadedSrcs, ['blob:http://127.0.0.1/fresh-protected-blob']);
    assert.deepEqual(revokedUrls, ['blob:http://127.0.0.1/fresh-protected-blob']);

    globalThis.Image = class BrokenImage {
      set src(_val) {
        queueMicrotask(() => this.onerror?.());
      }
    };
    const emptyOnStaleBlobOnly = await compressImageUrlForCritique('blob:http://127.0.0.1/dead-only');
    assert.equal(emptyOnStaleBlobOnly, '');
  } finally {
    globalThis.document = prevDocument;
    globalThis.Image = prevImage;
    globalThis.URL = prevUrl;
  }
});
