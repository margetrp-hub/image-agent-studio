const FIRST_RUN_STATE_KEY = 'image-sub2api-studio:first-run:v1';

export function loadFirstRunState(storage = globalThis?.localStorage) {
  try {
    return storage?.getItem?.(FIRST_RUN_STATE_KEY) || '';
  } catch {
    return '';
  }
}

export function saveFirstRunState(state, storage = globalThis?.localStorage) {
  try {
    storage?.setItem?.(FIRST_RUN_STATE_KEY, String(state || ''));
  } catch {
    // First-run state is optional; the workspace remains usable without storage.
  }
}

const WORKSPACE_STORAGE_KEYS = [
  'image-sub2api-studio:provider-settings:v1',
  'image-sub2api-studio:provider-library:v1',
  'image-sub2api-studio:current-session:v1',
  'image-sub2api-studio:session:v1',
  'image-sub2api-studio:history:v2:guest',
  'image-sub2api-studio:workbench-layout:v7'
];

export function hasExistingWorkspaceStorage(storage = globalThis?.localStorage) {
  try {
    return WORKSPACE_STORAGE_KEYS.some((key) => Boolean(storage?.getItem?.(key)));
  } catch {
    return false;
  }
}

export function shouldOpenFirstRun({
  authenticated = false,
  connectionReady = false,
  localRuntime = false,
  hadPriorStorage,
  storage = globalThis?.localStorage
} = {}) {
  if (connectionReady) return false;
  if (['completed', 'dismissed'].includes(loadFirstRunState(storage))) return false;
  if (authenticated) return true;
  const priorStorage = typeof hadPriorStorage === 'boolean'
    ? hadPriorStorage
    : hasExistingWorkspaceStorage(storage);
  return Boolean(localRuntime) && !priorStorage;
}
