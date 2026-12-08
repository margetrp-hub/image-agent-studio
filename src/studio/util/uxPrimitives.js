/**
 * Shared UI/UX craft primitives aligned with OHLao Craft UI (@ai-design-system/effects):
 * Safe Triangle, Hover Intent, Touch Slop / Axis Lock, Magnetic Detents with Hysteresis,
 * Anti-Flash Delayed Loading, Roving Tabindex, Scroll Restoration, Forgiving Input,
 * Reward-Early Punish-Late Validation, Zero-Result Fuzzy Rescue, and Word Diff.
 */

function clamp(v, min, max, fallback = min) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function cross2d(ax, ay, bx, by, px, py) {
  return (bx - ax) * (py - ay) - (by - ay) * (px - ax);
}

function pointInTriangle(p, a, b, c) {
  const c1 = cross2d(a.x, a.y, b.x, b.y, p.x, p.y);
  const c2 = cross2d(b.x, b.y, c.x, c.y, p.x, p.y);
  const c3 = cross2d(c.x, c.y, a.x, a.y, p.x, p.y);
  const hasNeg = c1 < 0 || c2 < 0 || c3 < 0;
  const hasPos = c1 > 0 || c2 > 0 || c3 > 0;
  return !(hasNeg && hasPos);
}

export function isPointInSafeTriangle(point, apex, targetRect, padding = 6) {
  if (!point || !apex || !targetRect) return false;
  const pad = Math.max(0, Number(padding) || 0);
  const left = targetRect.left - pad;
  const right = targetRect.right + pad;
  const top = targetRect.top - pad;
  const bottom = targetRect.bottom + pad;
  if (point.x >= left && point.x <= right && point.y >= top && point.y <= bottom) return true;
  const tl = { x: left, y: top };
  const tr = { x: right, y: top };
  const br = { x: right, y: bottom };
  const bl = { x: left, y: bottom };
  return (
    pointInTriangle(point, apex, tl, tr) ||
    pointInTriangle(point, apex, tr, br) ||
    pointInTriangle(point, apex, br, bl) ||
    pointInTriangle(point, apex, bl, tl)
  );
}

export function createGestureDisambiguator(options = {}) {
  const slopPx = clamp(options.slopPx, 1, 64, 6);
  const lockRatio = clamp(options.lockRatio, 1, 5, 1.25);
  const hysteresisPx = clamp(options.hysteresisPx, 0, 24, 2);
  let originX = 0;
  let originY = 0;
  let phase = 'idle';
  let axis = 'none';
  return {
    start(x, y) {
      originX = Number(x) || 0;
      originY = Number(y) || 0;
      phase = 'pending';
      axis = 'none';
      return { phase, axis, dx: 0, dy: 0, distance: 0 };
    },
    move(x, y) {
      const dx = (Number(x) || 0) - originX;
      const dy = (Number(y) || 0) - originY;
      const distance = Math.hypot(dx, dy);
      if (phase === 'pending' && distance >= slopPx) {
        phase = 'dragging';
        const ax = Math.abs(dx);
        const ay = Math.abs(dy);
        if (ax >= ay * lockRatio + hysteresisPx) axis = 'x';
        else if (ay >= ax * lockRatio + hysteresisPx) axis = 'y';
        else axis = ax >= ay ? 'x' : 'y';
      }
      return { phase, axis, dx, dy, distance };
    },
    reset() {
      phase = 'idle';
      axis = 'none';
    }
  };
}

export function snapToMagneticDetent(value, detents, radius = 0.04, options = {}) {
  const v = Number(value);
  if (!Number.isFinite(v) || !Array.isArray(detents) || !detents.length) {
    return { value: v, snapped: false, detent: null };
  }
  const captureRadius = Math.max(0, Number(radius) || 0);
  const releaseRadius = Math.max(captureRadius, Number(options.releaseRadius) || captureRadius * 1.35);
  const activeDetent = typeof options.activeDetent === 'number' && Number.isFinite(options.activeDetent) ? options.activeDetent : null;
  if (activeDetent !== null && Math.abs(v - activeDetent) <= releaseRadius) {
    return { value: activeDetent, snapped: true, detent: activeDetent };
  }
  let nearest = null;
  let bestDist = Infinity;
  for (const raw of detents) {
    const d = Number(raw);
    if (!Number.isFinite(d)) continue;
    const dist = Math.abs(v - d);
    if (dist < bestDist) {
      bestDist = dist;
      nearest = d;
    }
  }
  if (nearest !== null && bestDist <= captureRadius) {
    return { value: nearest, snapped: true, detent: nearest };
  }
  return { value: v, snapped: false, detent: null };
}

export function createDelayedLoading(options = {}) {
  const delayMs = clamp(options.delayMs, 0, 5000, 160);
  const minDurationMs = clamp(options.minDurationMs, 0, 5000, 320);
  const nowFn = typeof options.now === 'function' ? options.now : () => Date.now();
  const onChange = options.onChange;
  let visible = false;
  let shownAt = 0;
  let delayTimer = null;
  let hideTimer = null;

  const setVisible = (next) => {
    if (visible === next) return;
    visible = next;
    if (next) shownAt = nowFn();
    onChange?.(visible);
  };

  return {
    isVisible: () => visible,
    setLoading(active) {
      if (active) {
        if (hideTimer !== null) { clearTimeout(hideTimer); hideTimer = null; }
        if (visible || delayTimer !== null) return;
        if (delayMs === 0) setVisible(true);
        else {
          delayTimer = setTimeout(() => {
            delayTimer = null;
            setVisible(true);
          }, delayMs);
        }
        return;
      }
      if (delayTimer !== null) { clearTimeout(delayTimer); delayTimer = null; }
      if (!visible) return;
      const remaining = Math.max(0, minDurationMs - (nowFn() - shownAt));
      if (remaining === 0) setVisible(false);
      else if (hideTimer === null) {
        hideTimer = setTimeout(() => {
          hideTimer = null;
          setVisible(false);
        }, remaining);
      }
    },
    destroy() {
      if (delayTimer !== null) { clearTimeout(delayTimer); delayTimer = null; }
      if (hideTimer !== null) { clearTimeout(hideTimer); hideTimer = null; }
    }
  };
}

export function createScrollRestoration(options = {}) {
  const storageKey = options.storageKey || '';
  const positions = new Map();
  if (storageKey && typeof sessionStorage !== 'undefined') {
    try {
      const saved = JSON.parse(sessionStorage.getItem(storageKey) || '{}');
      if (saved && typeof saved === 'object') {
        for (const [k, v] of Object.entries(saved)) {
          if (v && typeof v.y === 'number') positions.set(k, { x: Number(v.x) || 0, y: v.y });
        }
      }
    } catch { /* ignore */ }
  }
  const persist = () => {
    if (!storageKey || typeof sessionStorage === 'undefined') return;
    try { sessionStorage.setItem(storageKey, JSON.stringify(Object.fromEntries(positions.entries()))); } catch { /* ignore */ }
  };
  return {
    save(key, target) {
      if (!key) return;
      const isWin = !target || (typeof window !== 'undefined' && target === window);
      const x = isWin ? (typeof window !== 'undefined' ? window.scrollX : 0) : (target.scrollLeft || 0);
      const y = isWin ? (typeof window !== 'undefined' ? window.scrollY : 0) : (target.scrollTop || 0);
      positions.set(String(key), { x, y });
      persist();
    },
    get(key) {
      return positions.get(String(key)) || null;
    },
    restore(key, target) {
      const pos = positions.get(String(key));
      if (!pos) return false;
      const apply = () => {
        const isWin = !target || (typeof window !== 'undefined' && target === window);
        if (isWin && typeof window !== 'undefined') window.scrollTo({ left: pos.x, top: pos.y, behavior: 'instant' });
        else if (target && typeof target.scrollTo === 'function') target.scrollTo({ left: pos.x, top: pos.y, behavior: 'instant' });
      };
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => requestAnimationFrame(apply));
      else apply();
      return true;
    },
    clear(key) {
      if (key === undefined) positions.clear();
      else positions.delete(String(key));
      persist();
    }
  };
}

export function normalizeForgivingInput(raw, kind = 'text') {
  const half = String(raw ?? '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/\u3000/g, ' ');
  if (kind === 'apiKey') {
    return half.trim().replace(/^bearer\s+/i, '').replace(/[\r\n\s]+/g, '');
  }
  if (kind === 'email') return half.replace(/\s+/g, '').toLowerCase();
  if (kind === 'number') return half.replace(/[\s,]+/g, '');
  return half.trim().replace(/\s+/g, ' ');
}

export function createFieldValidationFlow(validate) {
  const state = { status: 'idle', touched: false, error: null };
  const evaluate = (val) => {
    const err = validate ? validate(val) : null;
    return err ? String(err) : null;
  };
  return {
    getState: () => ({ ...state }),
    onInput(val) {
      const err = evaluate(val);
      if (!err) {
        state.error = null;
        state.status = String(val ?? '').trim().length > 0 ? 'valid' : 'idle';
      } else if (state.touched) {
        state.error = err;
        state.status = 'invalid';
      } else {
        state.error = null;
        state.status = 'editing';
      }
      return { ...state };
    },
    onBlur(val) {
      state.touched = true;
      const err = evaluate(val);
      if (err) {
        state.error = err;
        state.status = 'invalid';
      } else {
        state.error = null;
        state.status = String(val ?? '').trim().length > 0 ? 'valid' : 'idle';
      }
      return { ...state };
    },
    onSubmit(val) {
      state.touched = true;
      const err = evaluate(val);
      state.error = err;
      state.status = err ? 'invalid' : 'valid';
      return { ...state };
    },
    reset() {
      state.status = 'idle';
      state.touched = false;
      state.error = null;
      return { ...state };
    }
  };
}

function levenshteinBounded(a, b, maxDist = 4) {
  const m = a.length;
  const n = b.length;
  if (Math.abs(m - n) > maxDist) return maxDist + 1;
  let prev = new Array(n + 1);
  let curr = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    let rowMin = curr[0];
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= n; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      if (curr[j] < rowMin) rowMin = curr[j];
    }
    if (rowMin > maxDist) return maxDist + 1;
    [prev, curr] = [curr, prev];
  }
  return prev[n];
}

function isSubsequence(needle, haystack) {
  let i = 0;
  for (let j = 0; j < haystack.length && i < needle.length; j++) {
    if (haystack[j] === needle[i]) i++;
  }
  return i === needle.length;
}

export function scoreFuzzyMatch(query, candidate) {
  const q = normalizeForgivingInput(query, 'text').toLowerCase();
  const c = normalizeForgivingInput(candidate, 'text').toLowerCase();
  if (!q || !c) return 0;
  if (c === q) return 1;
  if (c.startsWith(q)) return 0.94;
  if (c.includes(q)) return 0.86;
  let best = 0;
  if (isSubsequence(q, c)) {
    best = Math.max(best, 0.72 * (q.length / Math.max(q.length, c.length)));
  }
  const maxDist = Math.max(2, Math.ceil(Math.max(q.length, c.length) * 0.45));
  const dist = levenshteinBounded(q, c, maxDist);
  if (dist <= maxDist) {
    best = Math.max(best, (1 - dist / Math.max(q.length, c.length)) * 0.85);
  }
  if (q.length >= 2 && c.length >= 2) {
    const qGrams = new Set();
    for (let i = 0; i < q.length - 1; i++) qGrams.add(q.slice(i, i + 2));
    let shared = 0;
    for (let i = 0; i < c.length - 1; i++) {
      if (qGrams.has(c.slice(i, i + 2))) shared++;
    }
    if (shared > 0) {
      best = Math.max(best, ((2 * shared) / (q.length - 1 + (c.length - 1))) * 0.82);
    }
  }
  return Number(clamp(best, 0, 1, 0).toFixed(3));
}

export function findZeroResultSuggestions(query, items, options = {}) {
  const q = String(query ?? '').trim();
  if (!q || !Array.isArray(items) || !items.length) return [];
  const limit = clamp(options.limit, 1, 12, 5);
  const minScore = clamp(options.minScore, 0.05, 0.95, 0.28);
  const getText = typeof options.getText === 'function'
    ? options.getText
    : (item) => (typeof item === 'string' ? item : String(item?.label || item?.name || ''));
  const scored = [];
  for (const item of items) {
    const raw = getText(item);
    const fields = Array.isArray(raw) ? raw : [raw];
    let best = 0;
    for (const f of fields) {
      const s = scoreFuzzyMatch(q, f);
      if (s > best) best = s;
    }
    if (best >= minScore) scored.push({ item, score: best });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((entry) => entry.item);
}

/**
 * Lightweight token-level Diff for AI prompt critique / rewrite review (#116).
 */
export function computeWordDiff(beforeText, afterText) {
  const tokenize = (text) =>
    String(text ?? '').match(/[\u4e00-\u9fa5]|[A-Za-z0-9_.-]+|\s+|[^\s]/g) || [];
  const a = tokenize(beforeText);
  const b = tokenize(afterText);
  if (a.length * b.length > 40000) {
    return [
      ...(beforeText ? [{ type: 'removed', text: String(beforeText) }] : []),
      ...(afterText ? [{ type: 'added', text: String(afterText) }] : [])
    ];
  }
  const m = a.length;
  const n = b.length;
  const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const parts = [];
  let i = 0;
  let j = 0;
  const push = (type, text) => {
    if (!text) return;
    const prev = parts[parts.length - 1];
    if (prev && prev.type === type) prev.text += text;
    else parts.push({ type, text });
  };
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      push('same', a[i]);
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      push('removed', a[i]);
      i++;
    } else {
      push('added', b[j]);
      j++;
    }
  }
  while (i < m) push('removed', a[i++]);
  while (j < n) push('added', b[j++]);
  return parts;
}
