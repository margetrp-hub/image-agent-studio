import test from 'node:test';
import assert from 'node:assert/strict';
import { createDeskQueueController } from './useDeskQueueController.js';

function createHarness(overrides = {}) {
  const generationQueueRef = { current: [] };
  const generationRef = { current: { id: 0, controller: null } };
  const generationQueueRunnerRef = { current: false };
  const generationQueueActiveCountRef = { current: 0 };
  const generationContextsRef = { current: new Map() };
  const batchTaskResultsRef = { current: new Map() };
  const maxConcurrencyRef = { current: overrides.maxConcurrency ?? 3 };
  const maskEditorRef = { current: null };
  const runTaskExecutorRef = { current: overrides.executor || (async () => true) };

  const messages = [];
  const statuses = [];
  let batchMeta = null;

  const controller = createDeskQueueController({
    state: {
      sessionId: 'sess-test',
      workspaceFlowMode: 'single',
      mode: 'image',
      prompt: 'A quiet studio test vase',
      model: 'gpt-image-2',
      aspect: '1:1',
      customSize: '1024x1024',
      size: '1024x1024',
      quality: 'high',
      resolutionTier: '1k',
      outputFormat: 'png',
      moderation: 'auto',
      countValue: 1,
      videoModel: 'sora-2',
      videoAspect: '16:9',
      videoDuration: 5,
      videoFps: 24,
      videoMotion: 'smooth',
      videoStyle: 'natural',
      videoQuality: 'high',
      negativePrompt: '',
      referenceItems: [],
      videoReferenceFiles: [],
      selectedCanvasNode: null,
      selectedCanvasNodeId: '',
      layoutSections: { references: false },
      caseResolving: false,
      providerSettings: { providerId: 'openai-compatible', apiKeySource: 'manual' },
      hasSyncedVideoModels: false,
      modelsStatus: 'idle',
      ...(overrides.state || {})
    },
    refs: {
      maskEditorRef,
      generationRef,
      generationQueueRef,
      generationQueueRunnerRef,
      generationQueueActiveCountRef,
      generationContextsRef,
      batchTaskResultsRef,
      maxConcurrencyRef,
      runTaskExecutorRef
    },
    callbacks: {
      setMaxConcurrency: (val) => { maxConcurrencyRef.current = val; },
      commitGenerationQueue: (next) => { generationQueueRef.current = next; },
      applyGenerationTaskSnapshot: () => {},
      composedGenerationPrompt: () => 'A quiet studio test vase',
      showComposerForGeneration: () => {},
      setResults: () => {},
      setResultBatchMeta: (meta) => { batchMeta = meta; },
      setStatus: (s) => { statuses.push(s); },
      setProgress: () => {},
      setTiming: () => {},
      setMessage: (m) => { messages.push(m); },
      clearRemoteGenerationJob: () => {},
      syncRemoteGenerationJob: () => {}
    },
    t: (_key, fallback, vars = {}) => String(fallback || _key).replace(/\{(\w+)\}/g, (_m, k) => vars[k] ?? '')
  });

  return { controller, generationQueueRef, generationQueueActiveCountRef, messages, statuses, getBatchMeta: () => batchMeta };
}

test('createDeskQueueController validates empty prompt and blocks duplicate active tasks', () => {
  const emptyHarness = createHarness({ state: { prompt: '' } });
  assert.equal(emptyHarness.controller.enqueueGeneration(), false);
  assert.equal(emptyHarness.statuses.at(-1), 'error');

  const h = createHarness({ executor: () => new Promise(() => {}) });
  assert.equal(h.controller.enqueueGeneration(), true);
  assert.equal(h.generationQueueRef.current.length, 1);
  // Submitting identical task while running must be rejected as duplicate
  assert.equal(h.controller.enqueueGeneration(), false);
  assert.equal(h.statuses.at(-1), 'error');
});

test('createDeskQueueController splits multi-image batch into distinct queued jobs under concurrency cap', () => {
  const h = createHarness({ maxConcurrency: 2, state: { countValue: 3 }, executor: () => new Promise(() => {}) });
  const baseTask = h.controller.buildGenerationTask();
  assert.equal(h.controller.enqueueIndependentImageBatch(baseTask), true);
  assert.equal(h.getBatchMeta().batchTotal, 3);
  assert.equal(h.generationQueueRef.current.length, 3);
  const running = h.generationQueueRef.current.filter((item) => item.status === 'running');
  const queued = h.generationQueueRef.current.filter((item) => item.status === 'queued');
  assert.equal(running.length, 2);
  assert.equal(queued.length, 1);

  // Cancel queued task cleanly
  h.controller.cancelGenerationTask(queued[0].id);
  assert.equal(h.generationQueueRef.current.find((item) => item.id === queued[0].id)?.status, 'canceled');
});

test('createDeskQueueController blocks automatic retry for restored remote server tasks and clears completed items', () => {
  const h = createHarness();
  h.generationQueueRef.current = [
    { id: 'remote-1', status: 'failed', remote: true, prompt: 'remote task' },
    { id: 'done-1', status: 'done', prompt: 'finished task' }
  ];
  h.controller.retryGenerationTask('remote-1');
  assert.equal(h.statuses.at(-1), 'error');
  assert(h.messages.at(-1).includes('服务端恢复'));

  h.controller.clearCompletedQueueTasks();
  assert.equal(h.generationQueueRef.current.length, 0);
});

test('createDeskQueueController preserves fromAutoTune, preservePrompt, autoTuneRound, and overrides.quality into executor options', async () => {
  const executorCalls = [];
  const h = createHarness({
    state: { quality: 'medium' },
    executor: async (opts) => {
      executorCalls.push(opts);
      return true;
    }
  });
  const ok = h.controller.enqueueGeneration({
    prompt: 'tuned cinematic portrait',
    rawPrompt: 'tuned cinematic portrait',
    quality: 'high',
    fromAutoTune: true,
    preservePrompt: true,
    autoTuneRound: 2
  });
  assert.equal(ok, true);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(executorCalls.length, 1);
  assert.equal(executorCalls[0].fromAutoTune, true);
  assert.equal(executorCalls[0].preservePrompt, true);
  assert.equal(executorCalls[0].task.quality, 'high');
  assert.equal(executorCalls[0].task.fromAutoTune, true);
  assert.equal(executorCalls[0].task.preservePrompt, true);
  assert.equal(executorCalls[0].task.autoTuneRound, 2);
});
