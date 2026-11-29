import test from 'node:test';
import assert from 'node:assert/strict';
import {
  activeGenerationQueueCount,
  appendGenerationQueueTask,
  findDuplicateActiveGenerationTask,
  generationTaskFingerprint,
  queueStatusFromServerJob,
  upsertRemoteGenerationJobTask
} from './generationJobs.js';

test('generationTaskFingerprint and duplicate detection distinguish active tasks accurately', () => {
  const fpA = generationTaskFingerprint({
    sessionId: 'sess-1',
    mode: 'image',
    model: 'gpt-image-2',
    prompt: 'frosted prism',
    size: '1024x1024',
    count: 1
  });
  const fpB = generationTaskFingerprint({
    sessionId: 'sess-1',
    mode: 'image',
    model: 'gpt-image-2',
    prompt: 'frosted prism',
    size: '1024x1024',
    count: 2
  });
  assert.ok(fpA && fpB && fpA !== fpB);

  const q1 = appendGenerationQueueTask([], { id: 't1', status: 'queued', fingerprint: fpA });
  assert.equal(activeGenerationQueueCount(q1), 1);
  assert.equal(findDuplicateActiveGenerationTask(q1, fpA)?.id, 't1');
  assert.equal(findDuplicateActiveGenerationTask(q1, fpB), null);
});

test('upsertRemoteGenerationJobTask maps server statuses and respects local cancellation', () => {
  const activeQueue = upsertRemoteGenerationJobTask([], {
    id: 'srv-1',
    status: 'upstream',
    prompt: 'cloud temple',
    model: 'gpt-image-2',
    resultUrls: []
  });
  assert.equal(activeQueue.length, 1);
  assert.equal(activeQueue[0].status, 'running');

  const canceledQueue = [{ id: 'remote-srv-1', serverJobId: 'srv-1', status: 'canceled' }];
  const afterStaleUpdate = upsertRemoteGenerationJobTask(canceledQueue, {
    id: 'srv-1',
    status: 'upstream',
    prompt: 'cloud temple'
  });
  assert.equal(afterStaleUpdate[0].status, 'canceled');
  assert.equal(queueStatusFromServerJob({ status: 'succeeded' }), 'done');
});
