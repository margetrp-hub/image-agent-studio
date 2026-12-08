const listeners = new Set();
let toastSeq = 0;
let toasts = [];
const MAX_ACTIVE_TOASTS = 4;

function emitChange() {
  const snapshot = toasts.slice();
  listeners.forEach((listener) => {
    try {
      listener(snapshot);
    } catch {
      // Ignore subscriber errors to keep bus resilient.
    }
  });
}

export function pushStudioToast({
  title,
  description = '',
  variant = 'success',
  durationMs,
  action = null
} = {}) {
  const normalizedTitle = String(title || '').trim();
  const normalizedDesc = String(description || '').trim();
  if (!normalizedTitle && !normalizedDesc) return null;

  const validAction = action && typeof action.onClick === 'function' && String(action.label || '').trim()
    ? { label: String(action.label).trim(), onClick: action.onClick }
    : null;

  const resolvedDuration = Number.isFinite(durationMs)
    ? Math.max(1500, Math.min(10000, durationMs))
    : validAction
      ? 5200
      : variant === 'error'
        ? 5200
        : variant === 'warning'
          ? 4400
          : 3400;

  const now = Date.now();
  const duplicate = !validAction && toasts.find((item) => (
    !item.leaving
    && !item.action
    && item.title === normalizedTitle
    && item.description === normalizedDesc
    && item.variant === variant
    && (now - item.createdAt) < 800
  ));
  if (duplicate) return duplicate.id;

  const id = `toast-${++toastSeq}-${now}`;
  const entry = {
    id,
    title: normalizedTitle,
    description: normalizedDesc,
    variant,
    action: validAction,
    durationMs: resolvedDuration,
    createdAt: now,
    leaving: false,
    leaveDir: 0
  };
  toasts = [entry, ...toasts].slice(0, MAX_ACTIVE_TOASTS + 2);
  emitChange();
  return id;
}

export function markStudioToastLeaving(id, leaveDir = 0) {
  let changed = false;
  toasts = toasts.map((item) => {
    if (item.id !== id || item.leaving) return item;
    changed = true;
    return { ...item, leaving: true, leaveDir };
  });
  if (changed) emitChange();
}

export function removeStudioToast(id) {
  const next = toasts.filter((item) => item.id !== id);
  if (next.length !== toasts.length) {
    toasts = next;
    emitChange();
  }
}

export function clearStudioToasts() {
  if (!toasts.length) return;
  toasts = [];
  emitChange();
}

export function getStudioToasts() {
  return toasts.slice();
}

export function subscribeStudioToasts(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
