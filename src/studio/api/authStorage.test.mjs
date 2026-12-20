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

    const standaloneAuth = createAuthStorage({ standalone: true, baseUrl: '/studio/' });
    assert.equal(standaloneAuth.studioWorkspaceToken(), '');
    assert.deepEqual(standaloneAuth.studioAuthHeaders(null), {});
    assert.equal(standaloneAuth.hasStudioGuestId(), false);
    const guestHeadersA = standaloneAuth.studioGuestHeaders(null);
    const guestHeadersB = standaloneAuth.studioGuestHeaders(null);
    assert.match(guestHeadersA['X-Studio-Guest-Id'] || '', /^guest-[A-Za-z0-9_-]{12,64}$/);
    assert.equal(guestHeadersA['X-Studio-Guest-Id'], guestHeadersB['X-Studio-Guest-Id']);
    assert.equal(standaloneAuth.hasStudioGuestId(), true);
    assert.deepEqual(standaloneAuth.studioGuestHeaders({ accessToken: 'signed-in-token' }), {});
    const adminLogin = new URL(standaloneAuth.getLoginUrl({ redirect: './admin.html' }));
    assert.equal(adminLogin.searchParams.get('redirect'), '/studio/admin.html');

    // Hash workspace_token is persisted to localStorage and scrubbed from URL hash
    globalThis.window.location.hash = '#workspace_token=ws-token-999&keep=1';
    let replacedUrl = '';
    globalThis.window.history = {
      replaceState(_state, _title, nextUrl) { replacedUrl = nextUrl; }
    };
    const syncedToken = auth.studioWorkspaceToken();
    assert.equal(syncedToken, 'ws-token-999');
    assert.equal(replacedUrl, '/studio/#keep=1');

    // Empty workspace_token= hash parameter is still scrubbed cleanly from URL hash
    globalThis.window.location.hash = '#workspace_token=&keep=2';
    replacedUrl = '';
    const emptySynced = auth.studioWorkspaceToken();
    assert.equal(emptySynced, 'ws-token-999');
    assert.equal(replacedUrl, '/studio/#keep=2');

    // Corrupted JSON falls back cleanly without throwing
    globalThis.localStorage.setItem('broken', '{invalid-json');
    assert.equal(auth.readJsonStorage('broken'), null);

    // Gateway proxy mode ignores cross-origin authorized launches so external openers cannot hijack or wipe sessions
    const gatewayAuth = createAuthStorage({ gatewayProxy: true });
    const state = '11111111-2222-4333-8444-555555555555';
    globalThis.window.location = {
      search: `?ohlao_authorize=1&state=${state}&parent_origin=${encodeURIComponent('https://evil.example')}`,
      hash: '',
      pathname: '/studio/',
      origin: 'https://studio.example',
      href: `https://studio.example/studio/?ohlao_authorize=1&state=${state}&parent_origin=${encodeURIComponent('https://evil.example')}`
    };
    assert.equal(gatewayAuth.isEmbeddedStudioLaunch(), false);

    globalThis.window.location = {
      search: `?ohlao_authorize=1&state=${state}&parent_origin=${encodeURIComponent('https://studio.example')}`,
      hash: '',
      pathname: '/studio/',
      origin: 'https://studio.example',
      href: `https://studio.example/studio/?ohlao_authorize=1&state=${state}&parent_origin=${encodeURIComponent('https://studio.example')}`
    };
    assert.equal(gatewayAuth.isEmbeddedStudioLaunch(), true);
  } finally {
    globalThis.localStorage = prevLocal;
    globalThis.sessionStorage = prevSession;
    globalThis.window = prevWindow;
  }
});
