import assert from 'node:assert/strict';
import test from 'node:test';
import { createAuthStorage, trimTrailingSlash } from './authStorage.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); },
    removeItem(k) { map.delete(k); },
    clear() { map.clear(); }
  };
}

test('trimTrailingSlash removes trailing slashes without mutating inner segments', () => {
  assert.equal(trimTrailingSlash('https://example.com/v1///'), 'https://example.com/v1');
  assert.equal(trimTrailingSlash(''), '');
});

test('createAuthStorage handles authHeadersFromSession, workspace tokens, and storage failures', async () => {
  const prevLocal = globalThis.localStorage;
  const prevSession = globalThis.sessionStorage;
  const prevWindow = globalThis.window;

  globalThis.localStorage = createMemoryStorage();
  globalThis.sessionStorage = createMemoryStorage();
  globalThis.window = {
    location: { search: '', hash: '', pathname: '/studio/', href: 'http://127.0.0.1:8080/studio/', origin: 'http://127.0.0.1:8080' },
    history: { replaceState() {} }
  };

  try {
    const auth = createAuthStorage({ standalone: false });
    assert.deepEqual(auth.authHeadersFromSession(null), {});
    assert.deepEqual(
      auth.authHeadersFromSession({ accessToken: 'tok-123', gatewayType: 'newapi', credentialMode: 'account', user: { id: 42 } }),
      { Authorization: 'Bearer tok-123', 'New-Api-User': '42' }
    );

    const tokenA = auth.studioWorkspaceToken();
    const tokenB = auth.studioWorkspaceToken();
    assert.ok(tokenA.startsWith('local-'));
    assert.equal(tokenA, tokenB);

    const asyncHeaders = await auth.studioAuthHeadersAsync(null);
    assert.equal(asyncHeaders.Authorization, `Bearer ${tokenA}`);

    const standaloneAuth = createAuthStorage({ standalone: true });
    assert.equal(standaloneAuth.studioWorkspaceToken(), '');
    assert.deepEqual(standaloneAuth.studioAuthHeaders(null), {});

    // Corrupted JSON falls back cleanly without throwing
    globalThis.localStorage.setItem('broken', '{invalid-json');
    assert.equal(auth.readJsonStorage('broken'), null);
  } finally {
    globalThis.localStorage = prevLocal;
    globalThis.sessionStorage = prevSession;
    globalThis.window = prevWindow;
  }
});
