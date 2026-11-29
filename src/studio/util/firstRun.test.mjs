import assert from 'node:assert/strict';
import test from 'node:test';
import { hasExistingWorkspaceStorage, loadFirstRunState, saveFirstRunState, shouldOpenFirstRun } from './firstRun.js';

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    }
  };
}

test('shouldOpenFirstRun reads storage dynamically instead of latching module boot state', () => {
  const storage = createMemoryStorage({
    'image-sub2api-studio:current-session:v1': '{"sessionId":"s1"}'
  });
  assert.equal(hasExistingWorkspaceStorage(storage), true);
  assert.equal(shouldOpenFirstRun({ localRuntime: true, storage }), false);

  storage.removeItem('image-sub2api-studio:current-session:v1');
  assert.equal(hasExistingWorkspaceStorage(storage), false);
  assert.equal(shouldOpenFirstRun({ localRuntime: true, storage }), true);

  // Even if default workspace settings are written during cold render, explicit hadPriorStorage=false preserves onboarding.
  storage.setItem('image-sub2api-studio:provider-settings:v1', '{}');
  assert.equal(shouldOpenFirstRun({ localRuntime: true, hadPriorStorage: false, storage }), true);
});

test('shouldOpenFirstRun respects completed/dismissed state and active connection', () => {
  const storage = createMemoryStorage();
  assert.equal(shouldOpenFirstRun({ connectionReady: true, localRuntime: true, storage }), false);
  saveFirstRunState('dismissed', storage);
  assert.equal(loadFirstRunState(storage), 'dismissed');
  assert.equal(shouldOpenFirstRun({ authenticated: true, localRuntime: true, storage }), false);
});
