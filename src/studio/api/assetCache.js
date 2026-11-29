import { createAssetBlobCache } from '../util/assetBlobCache.js';
import { trimTrailingSlash } from './authStorage.js';

const STUDIO_ASSET_BLOB_CACHE_LIMIT = 80;
const STUDIO_ASSET_FAILURE_TTL_MS = 5 * 60 * 1000;

export function createStudioAssetFetcher({ studioWorkspaceToken, studioAuthHeadersAsync }) {
  const studioAssetBlobCache = createAssetBlobCache({ maxEntries: STUDIO_ASSET_BLOB_CACHE_LIMIT });
  const studioAssetRequests = new Map();
  const studioAssetFailureCache = new Map();

  function studioAssetCacheKey(baseUrl, url, session) {
    const userId = session?.user?.id || session?.user?.email || session?.accessToken || studioWorkspaceToken() || 'anonymous';
    return `${userId}:${trimTrailingSlash(baseUrl)}:${url}`;
  }

  async function cachedStudioAssetBlob({ baseUrl, url, session }) {
    const authHeaders = await studioAuthHeadersAsync(session);
    const cacheKey = studioAssetCacheKey(baseUrl, url, session);
    const failedAt = studioAssetFailureCache.get(cacheKey);
    if (failedAt && Date.now() - failedAt < STUDIO_ASSET_FAILURE_TTL_MS) {
      throw new Error('ASSET_RECENTLY_FAILED');
    }
    if (failedAt) studioAssetFailureCache.delete(cacheKey);

    const cached = studioAssetBlobCache.get(cacheKey);
    if (cached) return cached;
    if (studioAssetRequests.has(cacheKey)) return studioAssetRequests.get(cacheKey);

    const pending = fetch(`${baseUrl}${url}`, {
      signal: AbortSignal.timeout(45000),
      headers: authHeaders
    }).then(async (response) => {
      if (!response.ok) throw new Error(`HTTP_${response.status}`);
      return response.blob();
    });
    studioAssetRequests.set(cacheKey, pending);

    try {
      const blob = await pending;
      studioAssetBlobCache.set(cacheKey, blob);
      return blob;
    } catch (error) {
      studioAssetFailureCache.set(cacheKey, Date.now());
      while (studioAssetFailureCache.size > STUDIO_ASSET_BLOB_CACHE_LIMIT) {
        const oldestKey = studioAssetFailureCache.keys().next().value;
        studioAssetFailureCache.delete(oldestKey);
      }
      throw error;
    } finally {
      studioAssetRequests.delete(cacheKey);
    }
  }

  return {
    studioAssetCacheKey,
    cachedStudioAssetBlob
  };
}
