import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearStudioToasts,
  getStudioToasts,
  markStudioToastLeaving,
  pushStudioToast,
  removeStudioToast,
  subscribeStudioToasts
} from './toastBus.js';

test('toastBus pushes, deduplicates rapid identical toasts, and transitions leaving/removal', () => {
  clearStudioToasts();
  const snapshots = [];
  const unsubscribe = subscribeStudioToasts((items) => snapshots.push(items.length));

  const firstId = pushStudioToast({ title: 'Copied', variant: 'success' });
  assert.ok(firstId);
  assert.equal(getStudioToasts().length, 1);

  const dupId = pushStudioToast({ title: 'Copied', variant: 'success' });
  assert.equal(dupId, firstId);
  assert.equal(getStudioToasts().length, 1);

  const secondId = pushStudioToast({ title: 'Saved', variant: 'info', durationMs: 2200 });
  assert.notEqual(secondId, firstId);
  assert.equal(getStudioToasts().length, 2);
  assert.equal(getStudioToasts()[0].id, secondId);

  markStudioToastLeaving(secondId, 1);
  assert.equal(getStudioToasts()[0].leaving, true);
  assert.equal(getStudioToasts()[0].leaveDir, 1);

  removeStudioToast(secondId);
  assert.equal(getStudioToasts().length, 1);
  assert.ok(snapshots.length >= 4);

  unsubscribe();
  clearStudioToasts();
  assert.equal(getStudioToasts().length, 0);

  let undone = false;
  const undoId = pushStudioToast({
    title: 'Node removed',
    variant: 'info',
    action: { label: 'Undo', onClick: () => { undone = true; } }
  });
  assert.ok(undoId);
  const [entry] = getStudioToasts();
  assert.equal(entry.durationMs, 5200);
  assert.equal(entry.action?.label, 'Undo');
  entry.action.onClick();
  assert.equal(undone, true);
  clearStudioToasts();
});
