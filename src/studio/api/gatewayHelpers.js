import { normalizeImageRouteMode, normalizeProviderId } from '../providers/index.js';
import { normalizeProviderEndpoint } from '../util/urlNormalize.js';
import { trimTrailingSlash } from './authStorage.js';

export const DEFAULT_RESPONSES_MODEL = 'gpt-5.5';

export function imageAspectRatioFromSize(size) {
  if (size === '1024x1024') return '1:1';
  if (size === '1536x1024' || size === '1792x1024') return '3:2';
  if (size === '1024x1536' || size === '1024x1792') return '2:3';
  return '';
}

export function normalizeImageRoute(value) {
  const route = normalizeImageRouteMode(value);
  if (route === 'images') return 'legacy';
  return route;
}

export function normalizeApiKeySource(value) {
  return value === 'manual' || value === 'linked' || value === 'platform' ? value : 'gateway';
}

export function normalizeSettingsProviderId(value, apiKeySource) {
  return normalizeProviderId(value, apiKeySource);
}

export function normalizeResponsesModel(value) {
  const model = String(value || DEFAULT_RESPONSES_MODEL).trim();
  return model === 'gpt-5.4' ? DEFAULT_RESPONSES_MODEL : model;
}

export function imageMimeType(format) {
  const normalized = String(format || 'png').toLowerCase();
  if (normalized === 'jpg' || normalized === 'jpeg') return 'image/jpeg';
  if (normalized === 'webp') return 'image/webp';
  return 'image/png';
}

export function base64ToDataUrl(base64, format = 'png') {
  return base64 ? `data:${imageMimeType(format)};base64,${base64}` : '';
}

export function dataUrlToBlob(value) {
  const raw = String(value || '');
  const match = raw.match(/^data:([^;,]+);base64,([a-zA-Z0-9+/=\s]+)$/);
  if (!match) return null;
  const bytes = atob(match[2].replace(/\s+/g, ''));
  const buffer = new Uint8Array(bytes.length);
  for (let index = 0; index < bytes.length; index += 1) {
    buffer[index] = bytes.charCodeAt(index);
  }
  return new Blob([buffer], { type: match[1] || 'application/octet-stream' });
}

export function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('FILE_READ_FAILED'));
    reader.readAsDataURL(file);
  });
}

export function applyEndpointTemplate(endpoint, values = {}) {
  return String(endpoint || '').replace(/\{([a-zA-Z0-9_]+)\}/g, (_, key) => encodeURIComponent(values[key] || ''));
}

export function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = window.setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      window.clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    }, { once: true });
  });
}

export function normalizeApiKeyItem(apiKey) {
  if (!apiKey || typeof apiKey !== 'object') return apiKey;
  return {
    ...apiKey,
    key: apiKey.key || apiKey.plain || apiKey.mask || '',
    displayKey: apiKey.mask || apiKey.name || ''
  };
}

export function extractKeyItems(payload) {
  const items = Array.isArray(payload)
    ? payload
    : Array.isArray(payload?.items)
      ? payload.items
      : Array.isArray(payload?.list)
        ? payload.list
        : Array.isArray(payload?.keys)
          ? payload.keys
          : Array.isArray(payload?.records)
            ? payload.records
            : Array.isArray(payload?.data)
              ? payload.data
              : [];
  return items.map(normalizeApiKeyItem);
}

export function keyStatusIsUsable(status) {
  if (status === undefined || status === null || status === '') return true;
  if (typeof status === 'number') return status === 1;
  const normalized = String(status).toLowerCase();
  if (['1', 'active', 'enabled', 'enable', 'usable'].includes(normalized)) return true;
  if (['0', 'disabled', 'deleted', 'revoked', 'inactive'].includes(normalized)) return false;
  return true;
}

export function keyIsUsable(apiKey) {
  return Boolean(apiKey?.key || apiKey?.plain || apiKey?.mask) && keyStatusIsUsable(apiKey?.status);
}

export function normalizeResponseData(payload) {
  if (payload?.ok === true) return payload;
  if (payload && typeof payload === 'object' && 'code' in payload) {
    if (payload.code === 0) return payload.data;
    const error = new Error(payload.message || 'SUB2API_REQUEST_FAILED');
    error.code = payload.code;
    error.metadata = payload.metadata;
    throw error;
  }
  return payload;
}

export function extractChatCompletionText(payload) {
  if (!payload || typeof payload !== 'object') return '';
  if (typeof payload.output_text === 'string' && payload.output_text.trim()) {
    return payload.output_text.trim();
  }
  const choice = Array.isArray(payload.choices) ? payload.choices[0] : null;
  const content = choice?.message?.content;
  if (typeof content === 'string' && content.trim()) return content.trim();
  if (Array.isArray(content)) {
    const text = content
      .map((part) => (part && typeof part === 'object' && 'text' in part ? part.text : ''))
      .filter(Boolean)
      .join('');
    if (text.trim()) return text.trim();
  }
  const delta = choice?.delta?.content;
  if (typeof delta === 'string' && delta.trim()) return delta.trim();
  return '';
}

export function parseSseBlock(block) {
  if (!block.trim()) return null;

  let eventType = '';
  const dataLines = [];

  for (const rawLine of block.split('\n')) {
    const line = rawLine.trimEnd();
    if (!line || line.startsWith(':')) continue;

    const separatorIndex = line.indexOf(':');
    const field = separatorIndex === -1 ? line : line.slice(0, separatorIndex);
    const value = separatorIndex === -1 ? '' : line.slice(separatorIndex + 1).replace(/^\s/, '');

    if (field === 'event') eventType = value;
    if (field === 'data') dataLines.push(value);
  }

  const rawData = dataLines.join('\n').trim();
  if (!rawData || rawData === '[DONE]') return null;

  try {
    const payload = JSON.parse(rawData);
    return { type: payload?.type || eventType, payload };
  } catch {
    return null;
  }
}

export function streamErrorMessage(payload, fallback = 'RESPONSES_STREAM_FAILED') {
  return String(
    payload?.error?.message
      || payload?.response?.error?.message
      || payload?.message
      || fallback
  );
}

export function throwIfResponsesStreamError(event) {
  if (!event) return;
  const type = String(event.type || '').toLowerCase();
  const response = event.payload?.response;
  const status = String(response?.status || '').toLowerCase();

  if (
    type === 'error'
    || type === 'response.failed'
    || type === 'response.incomplete'
    || type.endsWith('.failed')
    || status === 'failed'
    || status === 'incomplete'
    || event.payload?.error
  ) {
    const error = new Error(streamErrorMessage(event.payload));
    error.payload = event.payload;
    throw error;
  }
}

export async function readChatCompletionStream(response, onText, signal) {
  if (!response.body) throw new Error('STREAM_UNAVAILABLE');

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let text = '';

  function consume(block) {
    const event = parseSseBlock(block);
    if (!event) return;
    throwIfResponsesStreamError(event);

    const delta = event.payload?.choices?.[0]?.delta?.content;
    if (typeof delta === 'string' && delta) {
      text += delta;
      onText?.(text);
    }
  }

  while (true) {
    if (signal?.aborted) {
      try { await reader.cancel(); } catch { /* swallow cancel errors */ }
      throw new DOMException('Aborted', 'AbortError');
    }

    const { value, done } = await reader.read();
    if (value) {
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
    }

    let index = buffer.indexOf('\n\n');
    while (index !== -1) {
      consume(buffer.slice(0, index));
      buffer = buffer.slice(index + 2);
      index = buffer.indexOf('\n\n');
    }

    if (done) break;
  }

  buffer += decoder.decode();
  if (buffer.trim()) consume(buffer.replace(/\r\n/g, '\n'));
  return text.trim();
}

export function normalizeModelItems(payload) {
  const source = Array.isArray(payload?.data)
    ? payload.data
    : Array.isArray(payload?.models)
      ? payload.models
      : Array.isArray(payload?.list)
        ? payload.list
        : Array.isArray(payload?.items)
          ? payload.items
          : Array.isArray(payload)
            ? payload
            : [];

  return source
    .map((item) => {
      if (typeof item === 'string') {
        return { id: item, label: item, raw: item };
      }
      const id = String(item?.id || item?.model || item?.model_code || item?.code || item?.name || '').trim();
      if (!id) return null;
      return {
        ...item,
        id,
        label: String(item?.label || item?.display_name || item?.displayName || item?.name || item?.model_code || id),
        raw: item
      };
    })
    .filter(Boolean);
}

export function normalizePartialImageCount(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 2;
  return Math.max(0, Math.min(3, Math.trunc(number)));
}

export function normalizeVideoStatus(value) {
  const status = String(value || '').toLowerCase();
  if (['completed', 'succeeded', 'success', 'done', 'finished'].includes(status)) return 'completed';
  if (['failed', 'fail', 'error', 'canceled', 'cancelled'].includes(status)) return 'failed';
  if (['processing', 'running', 'generating', 'in_progress', 'in-progress'].includes(status)) return 'in_progress';
  return status || 'queued';
}

export function extractResponsesImages(payload) {
  const directData = Array.isArray(payload?.data) ? payload.data : [];
  const directImages = directData
    .filter((item) => item?.b64_json || item?.url || item?.image_url || item?.image_base64)
    .map((item) => ({
      b64_json: item.b64_json || item.image_base64 || '',
      url: item.url || item.image_url || '',
      revised_prompt: item.revised_prompt || ''
    }));
  if (directImages.length) {
    return {
      id: payload?.id || '',
      model: payload?.model || '',
      data: directImages,
      response: payload || null
    };
  }

  const output = Array.isArray(payload?.output) ? payload.output : [];
  const data = output
    .filter((item) => (
      item?.type === 'image_generation_call'
      || item?.type === 'output_image'
      || item?.b64_json
      || item?.url
      || item?.image_url
      || item?.image_base64
    ))
    .map((item) => ({
      b64_json: item.result || item.b64_json || item.image_base64 || '',
      url: item.url || item.image_url || '',
      revised_prompt: item.revised_prompt || ''
    }))
    .filter((item) => item.b64_json || item.url);

  return {
    id: payload?.id || '',
    model: payload?.model || '',
    data,
    response: payload || null
  };
}

export async function readResponsesStream(response, onEvent, signal) {
  if (!response.body) throw new Error('STREAM_UNAVAILABLE');

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finalResponse = null;
  let fallbackItem = null;

  function consume(block) {
    const event = parseSseBlock(block);
    if (!event) return;

    throwIfResponsesStreamError(event);
    onEvent?.(event);

    if (event.type === 'response.completed') {
      finalResponse = event.payload?.response || finalResponse;
    } else if (
      event.type === 'response.output_item.done'
      && event.payload?.item?.type === 'image_generation_call'
    ) {
      fallbackItem = event.payload.item;
    }
  }

  while (true) {
    if (signal?.aborted) {
      try { await reader.cancel(); } catch { /* swallow cancel errors */ }
      throw new DOMException('Aborted', 'AbortError');
    }

    const { value, done } = await reader.read();
    if (value) {
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
    }

    let index = buffer.indexOf('\n\n');
    while (index !== -1) {
      consume(buffer.slice(0, index));
      buffer = buffer.slice(index + 2);
      index = buffer.indexOf('\n\n');
    }

    if (done) break;
  }

  buffer += decoder.decode();
  if (buffer.trim()) consume(buffer.replace(/\r\n/g, '\n'));

  return { finalResponse, fallbackItem };
}

export function sessionFromAuthResponse(data, previousSession = {}) {
  const source = data?.session && typeof data.session === 'object' ? { ...data, ...data.session } : (data || {});
  const rawExpiresAt = source.expiresAt || source.expires_at || previousSession.expiresAt || 0;
  const expiresAt = typeof rawExpiresAt === 'number'
    ? rawExpiresAt
    : (Number.isFinite(Number(rawExpiresAt)) && String(rawExpiresAt).trim() !== ''
      ? Number(rawExpiresAt)
      : (Date.parse(String(rawExpiresAt || '')) || 0));
  return {
    accessToken: source.access_token || source.accessToken || source.token || source.sessionToken,
    refreshToken: source.refresh_token || source.refreshToken || previousSession.refreshToken || '',
    expiresAt: source.expires_in ? Date.now() + Number(source.expires_in) * 1000 : expiresAt,
    user: source.user || previousSession.user || null
  };
}

export async function readJsonResponse(response) {
  const contentType = response.headers.get('content-type') || '';
  const payload = contentType.includes('application/json')
    ? await response.json().catch(() => ({}))
    : { message: await response.text().catch(() => '') };
  if (!response.ok) {
    const error = new Error(payload?.message || payload?.error?.message || `HTTP_${response.status}`);
    error.status = response.status;
    error.payload = payload;
    throw error;
  }
  return normalizeResponseData(payload);
}

export function createGatewayUrlHelpers({
  envBaseUrl = '',
  envGatewayBaseUrl = '',
  envStudioHistoryBaseUrl = '',
  defaultDevOrigin = () => '',
  loadSession = () => null,
  standalone = false,
  gatewayProxy = false
} = {}) {
  function normalizeApiBaseUrl(value) {
    const raw = trimTrailingSlash(value || envBaseUrl || defaultDevOrigin() || window.location.origin);
    if (raw.endsWith('/api/v1')) return raw;
    return `${raw}/api/v1`;
  }

  function normalizeGatewayBaseUrl(value) {
    const input = String(value || envGatewayBaseUrl || envBaseUrl || defaultDevOrigin() || window.location.origin).trim();
    const normalized = trimTrailingSlash(normalizeProviderEndpoint(input, 'openai-compatible').url || input);
    if (!normalized) return '';
    return normalized.endsWith('/v1') ? normalized : `${normalized}/v1`;
  }

  function normalizeGeminiGatewayBaseUrl(value) {
    const input = String(value || envGatewayBaseUrl || envBaseUrl || defaultDevOrigin() || window.location.origin).trim();
    return trimTrailingSlash(normalizeProviderEndpoint(input, 'gemini-compatible').url || input);
  }

  function gatewayEndpointUrl(baseUrl, endpoint) {
    const base = normalizeGatewayBaseUrl(baseUrl);
    const endpointPath = String(endpoint || '').trim();
    if (/^https?:\/\//i.test(endpointPath)) return endpointPath;
    const normalizedPath = endpointPath.startsWith('/v1/')
      ? endpointPath.slice(3)
      : endpointPath.startsWith('/')
        ? endpointPath
        : `/${endpointPath}`;
    return `${base}${normalizedPath}`;
  }

  function resolveGatewayMediaUrl(value, gatewayBaseUrl) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    if (/^(?:blob:|data:|https?:\/\/)/i.test(raw)) return raw;
    return gatewayEndpointUrl(gatewayBaseUrl, raw);
  }

  function normalizeVideoTask(payload, { gatewayBaseUrl } = {}) {
    const source = payload?.data && !Array.isArray(payload.data) ? payload.data : payload;
    const dataItem = Array.isArray(payload?.data) ? payload.data.find((item) => item?.url || item?.video_url || item?.videoUrl || item?.video?.url) : null;
    const video = source?.video || payload?.video || dataItem?.video || null;
    const id = source?.request_id || source?.requestId || source?.task_id || source?.taskId || source?.id || source?.video_id || source?.videoId || '';
    const rawUrl = source?.url || source?.video_url || source?.videoUrl || source?.output_url || source?.outputUrl || source?.result_url || source?.resultUrl || video?.url || video?.video_url || dataItem?.url || dataItem?.video_url || '';
    const url = resolveGatewayMediaUrl(rawUrl, gatewayBaseUrl);
    const status = normalizeVideoStatus(source?.status || payload?.status);
    const rawProgress = Number(source?.progress ?? payload?.progress);
    return {
      ...source,
      task_id: id,
      id,
      status,
      progress: Number.isFinite(rawProgress) ? rawProgress : undefined,
      url,
      video_url: url,
      raw_video_url: rawUrl,
      format: source?.format || video?.format || dataItem?.format || 'mp4',
      metadata: source?.metadata || payload?.metadata || {},
      error: source?.error || payload?.error || null,
      raw: payload
    };
  }

  function getConfiguredBaseUrls() {
    if (gatewayProxy) {
      const historyBase = trimTrailingSlash(envStudioHistoryBaseUrl || window.location.origin);
      return { apiBaseUrl: `${historyBase}/studio-api/gateway`, gatewayBaseUrl: loadSession()?.gatewayBaseUrl || '', studioHistoryBaseUrl: historyBase };
    }
    if (standalone) {
      return {
        apiBaseUrl: `${trimTrailingSlash(window.location.origin)}/studio-api`,
        gatewayBaseUrl: '',
        studioHistoryBaseUrl: trimTrailingSlash(window.location.origin)
      };
    }
    return {
      apiBaseUrl: normalizeApiBaseUrl(envBaseUrl),
      gatewayBaseUrl: normalizeGatewayBaseUrl(envGatewayBaseUrl || envBaseUrl),
      studioHistoryBaseUrl: trimTrailingSlash(envStudioHistoryBaseUrl || window.location.origin)
    };
  }

  return {
    normalizeApiBaseUrl,
    normalizeGatewayBaseUrl,
    normalizeGeminiGatewayBaseUrl,
    gatewayEndpointUrl,
    resolveGatewayMediaUrl,
    normalizeVideoTask,
    getConfiguredBaseUrls
  };
}

export function getImageUrls(payload) {
  const items = Array.isArray(payload?.data) ? payload.data : [];
  return items
    .map((item) => {
      if (item.url) return item.url;
      if (item.b64_json) return base64ToDataUrl(item.b64_json, item.output_format || item.outputFormat || payload?.output_format || payload?.outputFormat);
      return '';
    })
    .filter(Boolean);
}
