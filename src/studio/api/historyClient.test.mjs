import assert from 'node:assert/strict';
import test from 'node:test';
import { createStudioHistoryClientClass } from './historyClient.js';

test('StudioHistoryClient builds pagination query, injects auth headers, and parses structured errors', async () => {
  const prevFetch = globalThis.fetch;
  const requests = [];

  globalThis.fetch = async (url, options) => {
    requests.push({ url, options });
    if (url.includes('/history?limit=10&offset=20')) {
      return {
        ok: true,
        status: 200,
        async json() {
          return { records: [{ id: 'rec-1' }], total: 25, nextOffset: 30 };
        }
      };
    }
    return {
      ok: false,
      status: 403,
      async json() {
        return {
          ok: false,
          error: { code: 'ORIGIN_NOT_ALLOWED', message: 'Origin blocked', requestId: 'req-99' }
        };
      }
    };
  };

  try {
    const Client = createStudioHistoryClientClass({
      standalone: false,
      getConfiguredBaseUrls: () => ({ studioHistoryBaseUrl: 'http://127.0.0.1:8787/' }),
      loadSession: () => ({ accessToken: 'tok-abc' }),
      studioAuthHeadersAsync: async (session) => ({ Authorization: `Bearer ${session.accessToken}` }),
      cachedStudioAssetBlob: async () => new Blob()
    });

    const client = new Client();
    assert.equal(client.baseUrl, 'http://127.0.0.1:8787');

    const page = await client.listRecords({ limit: 10, offset: 20 });
    assert.equal(page.records.length, 1);
    assert.equal(page.total, 25);
    assert.equal(page.nextOffset, 30);
    assert.equal(requests[0].options.headers.Authorization, 'Bearer tok-abc');

    await assert.rejects(
      client.request('/session'),
      (err) => err.code === 'ORIGIN_NOT_ALLOWED' && err.status === 403 && err.requestId === 'req-99'
    );
  } finally {
    globalThis.fetch = prevFetch;
  }
});
