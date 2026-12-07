import { trimTrailingSlash } from './authStorage.js';

export function createStudioHistoryClientClass({
  standalone = false,
  getConfiguredBaseUrls,
  loadSession,
  studioAuthHeadersAsync,
  studioGuestHeaders = () => ({}),
  cachedStudioAssetBlob
}) {
  return class StudioHistoryClient {
    constructor({ baseUrl, session } = {}) {
      const bases = getConfiguredBaseUrls();
      this.baseUrl = standalone
        ? trimTrailingSlash(window.location.origin)
        : trimTrailingSlash(baseUrl || bases.studioHistoryBaseUrl);
      this.session = session || loadSession();
    }

    async request(path, options = {}) {
      const authHeaders = await studioAuthHeadersAsync(this.session);
      const guestHeaders = standalone && !this.session?.accessToken && path.startsWith('/generation-jobs')
        ? studioGuestHeaders(this.session)
        : {};
      const response = await fetch(`${this.baseUrl}/studio-api${path}`, {
        ...options,
        headers: {
          'Content-Type': 'application/json',
          ...guestHeaders,
          ...authHeaders,
          ...(options.headers || {})
        }
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || payload?.ok === false) {
        const rawError = payload?.error;
        const errorCode = typeof rawError === 'string'
          ? rawError
          : rawError?.code || payload?.code || `HTTP_${response.status}`;
        const errorMessage = typeof rawError === 'object'
          ? rawError?.message || rawError?.code
          : rawError || payload?.message || `HTTP_${response.status}`;
        const error = new Error(String(errorMessage));
        error.code = String(errorCode);
        error.status = response.status;
        error.payload = payload;
        error.requestId = payload?.request_id
          || payload?.requestId
          || rawError?.request_id
          || rawError?.requestId
          || '';
        throw error;
      }
      return payload;
    }

    async listRecords({ limit = 30, offset = 0 } = {}) {
      const params = new URLSearchParams();
      if (limit) params.set('limit', String(limit));
      if (offset) params.set('offset', String(offset));
      const payload = await this.request(`/history${params.toString() ? `?${params}` : ''}`);
      const records = Array.isArray(payload.records) ? payload.records : [];
      return {
        records,
        total: Number(payload.total || records.length),
        nextOffset: payload.nextOffset === null || payload.nextOffset === undefined ? null : Number(payload.nextOffset)
      };
    }

    async listLibrary({ signal, limit, offset, q, category, source } = {}) {
      const params = new URLSearchParams();
      if (limit) params.set('limit', String(limit));
      if (offset) params.set('offset', String(offset));
      if (q) params.set('q', String(q));
      if (category) params.set('category', String(category));
      if (source) params.set('source', String(source));
      const query = params.toString();
      const payload = await this.request(`/library${query ? `?${query}` : ''}`, { signal });
      return {
        ...payload,
        cases: Array.isArray(payload.cases) ? payload.cases : []
      };
    }

    async getLibraryCase(caseId) {
      const payload = await this.request(`/library/${encodeURIComponent(caseId)}`);
      return payload.case || null;
    }

    async listCommunityPrompts() {
      const payload = await this.request('/community-prompts');
      return Array.isArray(payload.items) ? payload.items : [];
    }

    async createCommunityPrompt(item) {
      const payload = await this.request('/community-prompts', {
        method: 'POST',
        body: JSON.stringify(item)
      });
      return payload.item || null;
    }

    async reactCommunityPrompt(promptId, action) {
      const payload = await this.request(`/community-prompts/${encodeURIComponent(promptId)}/reaction`, {
        method: 'POST',
        body: JSON.stringify({ action })
      });
      return payload.item || null;
    }

    async withdrawCommunityPrompt(promptId) {
      await this.request(`/community-prompts/${encodeURIComponent(promptId)}`, { method: 'DELETE' });
    }

    async getPromptPreset(presetId) {
      const payload = await this.request(`/prompt-presets/${encodeURIComponent(presetId)}`);
      return payload.preset || null;
    }

    async getVideoInspiration(inspirationId) {
      const payload = await this.request(`/video-inspirations/${encodeURIComponent(inspirationId)}`);
      return payload.inspiration || null;
    }

    async getCurrentSession(sessionId = '') {
      const query = sessionId ? `?sessionId=${encodeURIComponent(sessionId)}` : '';
      const payload = await this.request(`/session${query}`);
      return payload.session || null;
    }

    async saveCurrentSession(session) {
      const sessionId = String(session?.sessionId || '').trim();
      const query = sessionId ? `?sessionId=${encodeURIComponent(sessionId)}` : '';
      const payload = await this.request(`/session${query}`, {
        method: 'POST',
        body: JSON.stringify(session)
      });
      return payload.session || session;
    }

    async clearCurrentSession(sessionId = '') {
      const query = sessionId ? `?sessionId=${encodeURIComponent(sessionId)}` : '';
      await this.request(`/session${query}`, { method: 'DELETE' });
    }

    async createGenerationJob(job) {
      const payload = await this.request('/generation-jobs', {
        method: 'POST',
        body: JSON.stringify(job)
      });
      return payload.job || null;
    }

    async listGenerationJobs({ sessionId = '', limit = 40 } = {}) {
      const params = new URLSearchParams();
      if (sessionId) params.set('sessionId', sessionId);
      if (limit) params.set('limit', String(limit));
      const payload = await this.request(`/generation-jobs${params.toString() ? `?${params}` : ''}`);
      return Array.isArray(payload.jobs) ? payload.jobs : [];
    }

    async getGenerationJob(jobId) {
      const payload = await this.request(`/generation-jobs/${encodeURIComponent(jobId)}`);
      return payload.job || null;
    }

    async cancelGenerationJob(jobId) {
      const payload = await this.request(`/generation-jobs/${encodeURIComponent(jobId)}`, { method: 'DELETE' });
      return payload.job || null;
    }

    async saveRecord(record) {
      const payload = await this.request('/history', {
        method: 'POST',
        body: JSON.stringify(record)
      });
      return payload.record || record;
    }

    async deleteRecord(recordId) {
      await this.request(`/history/${encodeURIComponent(recordId)}`, { method: 'DELETE' });
    }

    async clearRecords() {
      await this.request('/history', { method: 'DELETE' });
    }

    async resolveAssetUrl(url) {
      const value = String(url || '');
      if (
        !value.startsWith('/studio-api/history/')
        && !value.startsWith('/studio-api/generation-jobs/')
        && !value.startsWith('/studio-api/community-prompts/')
        && !value.startsWith('/studio-api/library-assets/')
      ) return value;
      const blob = await cachedStudioAssetBlob({ baseUrl: this.baseUrl, url: value, session: this.session });
      return URL.createObjectURL(blob);
    }

    async resolveSessionAssets(session) {
      if (!session) return null;
      const resultUrls = Array.isArray(session.results) ? session.results : [];
      const videoUrls = Array.isArray(session.videoResults) ? session.videoResults : [];
      const canvasNodes = Array.isArray(session.canvasNodes) ? session.canvasNodes : [];
      return {
        ...session,
        persistedResults: resultUrls,
        persistedVideoResults: videoUrls,
        results: resultUrls,
        videoResults: videoUrls,
        canvasNodes: canvasNodes.map((node, index) => ({
          ...node,
          persistedUrl: canvasNodes[index]?.url || ''
        }))
      };
    }

    async resolveRecordAssets(record) {
      const resultUrls = Array.isArray(record?.resultUrls) ? record.resultUrls : [];
      return {
        ...record,
        displayResultUrls: resultUrls
      };
    }

    subscribeGenerationJobs({ sessionId = '', onJob, onSnapshot, onError, signal } = {}) {
      const controller = new AbortController();
      const onAbort = () => controller.abort();
      if (signal) {
        if (signal.aborted) controller.abort();
        else signal.addEventListener('abort', onAbort, { once: true });
      }
      const query = sessionId ? `?sessionId=${encodeURIComponent(sessionId)}` : '';
      const url = `${this.baseUrl}/studio-api/generation-jobs/stream${query}`;
      (async () => {
        try {
          const authHeaders = await studioAuthHeadersAsync(this.session);
          const guestHeaders = standalone && !this.session?.accessToken
            ? studioGuestHeaders(this.session)
            : {};
          const response = await fetch(url, {
            headers: {
              Accept: 'text/event-stream',
              ...guestHeaders,
              ...authHeaders
            },
            signal: controller.signal
          });
          if (!response.ok || !response.body) {
            throw new Error(`JOB_STREAM_HTTP_${response.status}`);
          }
          const reader = response.body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';
          let eventName = 'message';
          let dataLines = [];
          const dispatch = () => {
            if (!dataLines.length) {
              eventName = 'message';
              return;
            }
            const rawData = dataLines.join('\n');
            dataLines = [];
            try {
              const parsed = JSON.parse(rawData);
              if (eventName === 'snapshot') onSnapshot?.(parsed);
              else if (eventName === 'job') onJob?.(parsed);
            } catch {
              // Ignore keepalive or malformed event payload
            }
            eventName = 'message';
          };
          while (!controller.signal.aborted) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split(/\r?\n/);
            buffer = lines.pop() || '';
            for (const line of lines) {
              if (!line) {
                dispatch();
              } else if (line.startsWith('event:')) {
                eventName = line.slice(6).trim() || 'message';
              } else if (line.startsWith('data:')) {
                dataLines.push(line.slice(5).trim());
              }
            }
          }
        } catch (error) {
          if (!controller.signal.aborted) {
            onError?.(error);
          }
        } finally {
          if (signal) signal.removeEventListener('abort', onAbort);
        }
      })();
      return {
        close() {
          controller.abort();
        }
      };
    }
  };
}
