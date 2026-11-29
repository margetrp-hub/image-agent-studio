import assert from 'node:assert/strict';
import test from 'node:test';
import { currentSessionProject, groupHistorySessions, historyResultItems } from './historyView.js';

test('historyView and session projection safely tolerate null entries and non-scalar metadata', () => {
  const dirtyRecord = {
    id: 'rec-dirty-1',
    createdAt: '2026-11-30T00:00:00.000Z',
    prompt: { badObject: true },
    model: ['not-a-string'],
    resultItems: [
      null,
      undefined,
      { id: 'item-1', url: '/studio-api/history/rec-dirty-1/assets/0.png', prompt: { unexpected: 1 } }
    ]
  };
  const items = historyResultItems(dirtyRecord);
  assert.equal(items.length, 1);
  assert.equal(items[0].url, '/studio-api/history/rec-dirty-1/assets/0.png');
  assert.equal(typeof items[0].prompt, 'string');
  assert.equal(typeof items[0].model, 'string');

  const grouped = groupHistorySessions([null, undefined, dirtyRecord]);
  assert.equal(grouped.length, 1);

  const proj = currentSessionProject({
    sessionId: 'sess-dirty',
    prompt: 'clean prompt',
    canvasNodes: [null, undefined, { id: 'n1', kind: 'image', url: '/a.png', prompt: 'ok' }]
  });
  assert.equal(proj.resultUrls.length, 1);
  assert.equal(proj.canvasCount, 1);
});
