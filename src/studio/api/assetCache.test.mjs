import assert from 'node:assert/strict';
import test from 'node:test';
import { createStudioAssetFetcher } from './assetCache.js';

test('createStudioAssetFetcher isolates cache keys by user and deduplicates concurrent fetches', async () => {
  const prevFetch = globalThis.fetch;
  let fetchCalls = 0;

  globalThis.fetch = async (url, init) => {
    fetchCalls += 1;
    assert.equal(url, 'http://127.0.0.1:8787/studio-api/assets/abc');
    assert.equal(init.headers.Authorization, 'Bearer tok-u1');
    return {
      ok: true,
      status: 200,
      async blob() {
        return new Blob(['img-bytes'], { type: 'image/png' });
      }
    };
  };

  try {
    const fetcher = createStudioAssetFetcher({
      studioWorkspaceToken: () => 'local-ws',
      studioAuthHeadersAsync: async (session) => (session?.accessToken ? { Authorization: `Bearer ${session.accessToken}` } : {})
    });

    const keyA = fetcher.studioAssetCacheKey('http://127.0.0.1:8787/', '/studio-api/assets/abc', { user: { id: 'u1' } });
    const keyB = fetcher.studioAssetCacheKey('http://127.0.0.1:8787', '/studio-api/assets/abc', { user: { id: 'u2' } });
    assert.notEqual(keyA, keyB);

    const session = { accessToken: 'tok-u1', user: { id: 'u1' } };
    const [b1, b2] = await Promise.all([
      fetcher.cachedStudioAssetBlob({ baseUrl: 'http://127.0.0.1:8787', url: '/studio-api/assets/abc', session }),
      fetcher.cachedStudioAssetBlob({ baseUrl: 'http://127.0.0.1:8787', url: '/studio-api/assets/abc', session })
    ]);
    assert.equal(fetchCalls, 1);
    assert.equal(b1.size, 9);
    assert.equal(b2.size, 9);

    // Subsequent fetch hits warm cache
    await fetcher.cachedStudioAssetBlob({ baseUrl: 'http://127.0.0.1:8787', url: '/studio-api/assets/abc', session });
    assert.equal(fetchCalls, 1);
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test('createStudioAssetFetcher caches recent failures to prevent fetch storms', async () => {
  const prevFetch = globalThis.fetch;
  let fetchCalls = 0;

  globalThis.fetch = async () => {
    fetchCalls += 1;
    return { ok: false, status: 404, async blob() { return new Blob(); } };
  };

  try {
    const fetcher = createStudioAssetFetcher({
      studioWorkspaceToken: () => 'local-ws',
      studioAuthHeadersAsync: async () => ({ Authorization: 'Bearer local-ws' })
    });

    await assert.rejects(
      fetcher.cachedStudioAssetBlob({ baseUrl: 'http://127.0.0.1:8787', url: '/studio-api/assets/missing', session: null }),
      /HTTP_404/
    );
    await assert.rejects(
      fetcher.cachedStudioAssetBlob({ baseUrl: 'http://127.0.0.1:8787', url: '/studio-api/assets/missing', session: null }),
      /ASSET_RECENTLY_FAILED/
    );
    assert.equal(fetchCalls, 1);
  } finally {
    globalThis.fetch = prevFetch;
  }
});
