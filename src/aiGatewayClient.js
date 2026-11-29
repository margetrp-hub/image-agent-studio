import {
  compactGatewayObject,
  createImageEditForm,
  createImagesGenerationBody,
  createResponsesImageBody,
  isDirectImageResponsesModel,
  resolveImageAdapterContext,
  resolveImageEditAdapterContext,
  responsesImageParams,
  selectImageEditModel,
  selectImageGenerationModel,
  shouldFallbackToImagesTransport
} from './gateway/index.js';
import { PROVIDER_VIDEO_TRANSPORTS, normalizeImageRouteMode, normalizeProviderId } from './studio/providers/index.js';
import { normalizeProviderEndpoint } from './studio/util/urlNormalize.js';
import { authorizedLaunchParams, receiveAuthorizedLaunch } from './studio/auth/authorizedLaunch.js';
import {
  PROVIDER_SETTINGS_KEY,
  LEGACY_PROVIDER_SETTINGS_KEY,
  MANUAL_PROVIDER_SECRET_KEY,
  createAuthStorage,
  ensureDesktopWorkspaceToken,
  getDesktopWorkspaceToken,
  trimTrailingSlash
} from './studio/api/authStorage.js';
import { createStudioAssetFetcher } from './studio/api/assetCache.js';
import { createStudioHistoryClientClass } from './studio/api/historyClient.js';

export { ensureDesktopWorkspaceToken, getDesktopWorkspaceToken };

const viteEnv = import.meta.env || {};
export const STUDIO_STANDALONE = String(viteEnv.VITE_STUDIO_STANDALONE || '').toLowerCase() === 'true';
export const STUDIO_GATEWAY_PROXY = !STUDIO_STANDALONE && String(viteEnv.VITE_STUDIO_GATEWAY_PROXY || '').toLowerCase() === 'true';
const envBaseUrl = viteEnv.VITE_AI_GATEWAY_BASE_URL || viteEnv.VITE_SUB2API_BASE_URL || '';
const envGatewayBaseUrl = viteEnv.VITE_AI_GATEWAY_MODEL_BASE_URL || viteEnv.VITE_SUB2API_GATEWAY_BASE_URL || '';
const envLoginUrl = viteEnv.VITE_AI_GATEWAY_LOGIN_URL || viteEnv.VITE_SUB2API_LOGIN_URL || '';
const envStudioHistoryBaseUrl = viteEnv.VITE_STUDIO_HISTORY_BASE_URL || '';
const envImageRoute = String(viteEnv.VITE_AI_IMAGE_ROUTE || viteEnv.VITE_SUB2API_IMAGE_ROUTE || 'auto').toLowerCase();
const DEFAULT_RESPONSES_MODEL = 'gpt-5.5';
const envResponsesModelRaw = viteEnv.VITE_AI_RESPONSES_MODEL || viteEnv.VITE_SUB2API_RESPONSES_MODEL || DEFAULT_RESPONSES_MODEL;
const envResponsesModel = String(envResponsesModelRaw).trim() === 'gpt-5.4'
  ? DEFAULT_RESPONSES_MODEL
  : String(envResponsesModelRaw).trim();
const envResponsesPartialImages = Number(viteEnv.VITE_AI_RESPONSES_PARTIAL_IMAGES || viteEnv.VITE_SUB2API_RESPONSES_PARTIAL_IMAGES || 2);
const envPromptOptimizerModel = viteEnv.VITE_AI_PROMPT_OPTIMIZER_MODEL || viteEnv.VITE_SUB2API_PROMPT_OPTIMIZER_MODEL || '';
const STANDALONE_PROVIDER_KEY = Object.freeze({
  id: 'studio-managed',
  name: 'Studio Managed Provider',
  key: 'studio-managed',
  displayKey: 'Server managed',
  status: 'active',
  scope: 'Image Studio',
  synthetic: true
});

const providerDefaults = {
  providerId: STUDIO_STANDALONE ? 'openai-compatible' : 'gateway-account',
  apiKeySource: STUDIO_STANDALONE ? 'manual' : 'gateway',
  route: normalizeImageRoute(envImageRoute || 'auto'),
  manualApiKey: '',
  manualGatewayBaseUrl: '',
  imageGenerationModel: '',
  imageEditModel: '',
  videoModel: '',
  videoGatewayBaseUrl: '',
  responsesModel: envResponsesModel,
  partialImages: normalizePartialImageCount(envResponsesPartialImages)
};

function defaultDevSub2ApiOrigin() {
  if (!viteEnv.DEV) return '';
  if (viteEnv.VITE_DEV_AI_GATEWAY_PROXY_TARGET || viteEnv.VITE_DEV_SUB2API_PROXY_TARGET) return '';
  const host = window.location.hostname;
  if ((host === 'localhost' || host === '127.0.0.1') && window.location.port !== '8080') {
    return `${window.location.protocol}//${host}:8080`;
  }
  return '';
}

const {
  readJsonStorage,
  persistUrlTokens,
  embeddedLaunchParams,
  clearEmbeddedLaunchParams,
  isEmbeddedStudioLaunch,
  loadSub2ApiSession,
  authHeadersFromSession,
  studioWorkspaceToken,
  studioAuthHeaders,
  studioAuthHeadersAsync,
  loadSession,
  saveSession,
  clearSession,
  loadSelectedKeyId,
  saveSelectedKeyId,
  getLoginUrl,
  readManualProviderSecret,
  writeManualProviderSecret
} = createAuthStorage({
  standalone: STUDIO_STANDALONE,
  gatewayProxy: STUDIO_GATEWAY_PROXY,
  baseUrl: viteEnv.BASE_URL || '',
  envBaseUrl,
  envLoginUrl,
  defaultDevOrigin: defaultDevSub2ApiOrigin
});

const { cachedStudioAssetBlob } = createStudioAssetFetcher({
  studioWorkspaceToken,
  studioAuthHeadersAsync
});

export {
  isEmbeddedStudioLaunch,
  loadSession,
  saveSession,
  clearSession,
  loadSelectedKeyId,
  saveSelectedKeyId,
  getLoginUrl
};

function normalizeApiBaseUrl(value) {
  const raw = trimTrailingSlash(value || envBaseUrl || defaultDevSub2ApiOrigin() || window.location.origin);
  if (raw.endsWith('/api/v1')) return raw;
  return `${raw}/api/v1`;
}

function normalizeGatewayBaseUrl(value) {
  const input = String(value || envGatewayBaseUrl || envBaseUrl || defaultDevSub2ApiOrigin() || window.location.origin).trim();
  const normalized = trimTrailingSlash(normalizeProviderEndpoint(input, 'openai-compatible').url || input);
  if (!normalized) return '';
  return normalized.endsWith('/v1') ? normalized : `${normalized}/v1`;
}

function normalizeGeminiGatewayBaseUrl(value) {
  const input = String(value || envGatewayBaseUrl || envBaseUrl || defaultDevSub2ApiOrigin() || window.location.origin).trim();
  return trimTrailingSlash(normalizeProviderEndpoint(input, 'gemini-compatible').url || input);
}

function imageAspectRatioFromSize(size) {
  if (size === '1024x1024') return '1:1';
  if (size === '1536x1024' || size === '1792x1024') return '3:2';
  if (size === '1024x1536' || size === '1024x1792') return '2:3';
  return '';
}

function gatewayEndpointUrl(baseUrl, endpoint) {
  const base = normalizeGatewayBaseUrl(baseUrl);
  const path = String(endpoint || '').trim();
  if (/^https?:\/\//i.test(path)) return path;
  const normalizedPath = path.startsWith('/v1/') ? path.slice(3) : path.startsWith('/') ? path : `/${path}`;
  return `${base}${normalizedPath}`;
}

function normalizeImageRoute(value) {
  const route = normalizeImageRouteMode(value);
  if (route === 'images') return 'legacy';
  return route;
}

function normalizeApiKeySource(value) {
  return value === 'manual' || value === 'linked' || value === 'platform' ? value : 'gateway';
}

function normalizeSettingsProviderId(value, apiKeySource) {
  return normalizeProviderId(value, apiKeySource);
}

function normalizeResponsesModel(value) {
  const model = String(value || DEFAULT_RESPONSES_MODEL).trim();
  return model === 'gpt-5.4' ? DEFAULT_RESPONSES_MODEL : model;
}

function imageMimeType(format) {
  const normalized = String(format || 'png').toLowerCase();
  if (normalized === 'jpg' || normalized === 'jpeg') return 'image/jpeg';
  if (normalized === 'webp') return 'image/webp';
  return 'image/png';
}

function base64ToDataUrl(base64, format = 'png') {
  return base64 ? `data:${imageMimeType(format)};base64,${base64}` : '';
}

function dataUrlToBlob(value) {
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

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('FILE_READ_FAILED'));
    reader.readAsDataURL(file);
  });
}

const compactObject = compactGatewayObject;

function applyEndpointTemplate(endpoint, values = {}) {
  return String(endpoint || '').replace(/\{([a-zA-Z0-9_]+)\}/g, (_, key) => encodeURIComponent(values[key] || ''));
}

function sleep(ms, signal) {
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

function extractKeyItems(payload) {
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

function normalizeApiKeyItem(apiKey) {
  if (!apiKey || typeof apiKey !== 'object') return apiKey;
  return {
    ...apiKey,
    key: apiKey.key || apiKey.plain || apiKey.mask || '',
    displayKey: apiKey.mask || apiKey.name || ''
  };
}

function keyStatusIsUsable(status) {
  if (status === undefined || status === null || status === '') return true;
  if (typeof status === 'number') return status === 1;
  const normalized = String(status).toLowerCase();
  if (['1', 'active', 'enabled', 'enable', 'usable'].includes(normalized)) return true;
  if (['0', 'disabled', 'deleted', 'revoked', 'inactive'].includes(normalized)) return false;
  return true;
}

function keyIsUsable(apiKey) {
  return Boolean(apiKey?.key || apiKey?.plain || apiKey?.mask) && keyStatusIsUsable(apiKey?.status);
}

function normalizeProviderSettings(value = {}) {
  if (STUDIO_STANDALONE) {
    const apiKeySource = ['linked', 'platform'].includes(value.apiKeySource) ? value.apiKeySource : 'manual';
    const requestedProviderId = String(value.providerId || '').trim();
    const providerId = apiKeySource === 'manual' && requestedProviderId === 'gateway-account'
      ? 'openai-compatible'
      : normalizeSettingsProviderId(requestedProviderId, apiKeySource);
    return {
      ...providerDefaults,
      ...value,
      providerProfileId: String(value.providerProfileId || '').trim(),
      platformProviderId: String(value.platformProviderId || '').trim(),
      providerId,
      apiKeySource,
      route: normalizeImageRoute(value.route || providerDefaults.route),
      manualApiKey: String(value.manualApiKey || ''),
      manualGatewayBaseUrl: String(value.manualGatewayBaseUrl || ''),
      imageGenerationModel: String(value.imageGenerationModel || ''),
      imageEditModel: String(value.imageEditModel || ''),
      videoModel: String(value.videoModel || ''),
      videoGatewayBaseUrl: String(value.videoGatewayBaseUrl || ''),
      responsesModel: normalizeResponsesModel(value.responsesModel),
      partialImages: normalizePartialImageCount(value.partialImages)
    };
  }
  const apiKeySource = normalizeApiKeySource(value.apiKeySource);
  return {
    ...providerDefaults,
    ...value,
    providerProfileId: String(value.providerProfileId || '').trim(),
    apiKeySource,
    providerId: normalizeSettingsProviderId(value.providerId, apiKeySource),
    route: normalizeImageRoute(value.route || providerDefaults.route),
    manualApiKey: String(value.manualApiKey || ''),
    manualGatewayBaseUrl: String(value.manualGatewayBaseUrl || ''),
    imageGenerationModel: String(value.imageGenerationModel || ''),
    imageEditModel: String(value.imageEditModel || ''),
    videoModel: String(value.videoModel || ''),
    videoGatewayBaseUrl: String(value.videoGatewayBaseUrl || ''),
    responsesModel: normalizeResponsesModel(value.responsesModel),
    partialImages: normalizePartialImageCount(value.partialImages)
  };
}

export function getConfiguredBaseUrls() {
  if (STUDIO_GATEWAY_PROXY) {
    const historyBase = trimTrailingSlash(envStudioHistoryBaseUrl || window.location.origin);
    return { apiBaseUrl: `${historyBase}/studio-api/gateway`, gatewayBaseUrl: loadSession()?.gatewayBaseUrl || '', studioHistoryBaseUrl: historyBase };
  }
  if (STUDIO_STANDALONE) {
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

export function getDefaultProviderSettings() {
  return normalizeProviderSettings(providerDefaults);
}

function providerSettingsForStorage(settings) {
  if (STUDIO_STANDALONE) {
    const normalized = normalizeProviderSettings(settings);
    return {
      providerProfileId: normalized.providerProfileId,
      platformProviderId: normalized.platformProviderId,
      providerName: normalized.providerName,
      providerId: normalized.providerId,
      apiKeySource: normalized.apiKeySource,
      route: normalized.route,
      manualGatewayBaseUrl: normalized.manualGatewayBaseUrl,
      imageGenerationModel: normalized.imageGenerationModel,
      imageEditModel: normalized.imageEditModel,
      videoModel: normalized.videoModel,
      videoGatewayBaseUrl: normalized.videoGatewayBaseUrl,
      partialImages: normalized.partialImages
    };
  }
  const storedSettings = { ...normalizeProviderSettings(settings) };
  delete storedSettings.manualApiKey;
  delete storedSettings.responsesModel;
  return storedSettings;
}

export function loadProviderSettings() {
  if (STUDIO_STANDALONE) {
    try {
      const parsed = JSON.parse(localStorage.getItem(PROVIDER_SETTINGS_KEY) || 'null') || {};
      const sessionManualSecret = readManualProviderSecret();
      const nextSettings = normalizeProviderSettings({
        ...parsed,
        apiKeySource: ['linked', 'platform'].includes(parsed.apiKeySource) ? parsed.apiKeySource : 'manual',
        providerId: parsed.providerId === 'gateway-account' ? 'openai-compatible' : parsed.providerId,
        manualApiKey: sessionManualSecret
      });
      localStorage.removeItem(LEGACY_PROVIDER_SETTINGS_KEY);
      localStorage.setItem(PROVIDER_SETTINGS_KEY, JSON.stringify(providerSettingsForStorage(nextSettings)));
      return nextSettings;
    } catch {
      return getDefaultProviderSettings();
    }
  }
  try {
    const raw = localStorage.getItem(PROVIDER_SETTINGS_KEY) || localStorage.getItem(LEGACY_PROVIDER_SETTINGS_KEY);
    const parsed = JSON.parse(raw || 'null') || {};
    const legacyManualSecret = String(parsed.manualApiKey || '');
    const sessionManualSecret = readManualProviderSecret();
    if (legacyManualSecret && !sessionManualSecret) {
      writeManualProviderSecret(legacyManualSecret);
    }
    const nextSettings = normalizeProviderSettings({
      ...parsed,
      manualApiKey: sessionManualSecret || legacyManualSecret
    });
    if (legacyManualSecret) {
      localStorage.setItem(PROVIDER_SETTINGS_KEY, JSON.stringify(providerSettingsForStorage(nextSettings)));
    }
    return nextSettings;
  } catch {
    return getDefaultProviderSettings();
  }
}

export function saveProviderSettings(settings) {
  const nextSettings = normalizeProviderSettings(settings);
  if (STUDIO_STANDALONE) {
    try {
      if (nextSettings.apiKeySource === 'manual') {
        writeManualProviderSecret(nextSettings.manualApiKey);
      } else if (nextSettings.apiKeySource !== 'platform') {
        sessionStorage.removeItem(MANUAL_PROVIDER_SECRET_KEY);
      }
      localStorage.removeItem(LEGACY_PROVIDER_SETTINGS_KEY);
    } catch {
      // Standalone provider settings do not depend on browser secret storage.
    }
    localStorage.setItem(PROVIDER_SETTINGS_KEY, JSON.stringify(providerSettingsForStorage(nextSettings)));
    return nextSettings;
  }
  writeManualProviderSecret(nextSettings.manualApiKey);
  localStorage.setItem(PROVIDER_SETTINGS_KEY, JSON.stringify(providerSettingsForStorage(nextSettings)));
  return nextSettings;
}

let authorizedBootstrap;
export async function bootstrapEmbeddedSession() {
  if (!STUDIO_STANDALONE && !STUDIO_GATEWAY_PROXY) return null;
  // Share one exchange across React effect restarts; never create two sessions for one click.
  if (authorizedBootstrap) return authorizedBootstrap;
  if (authorizedLaunchParams()) {
    authorizedBootstrap = receiveAuthorizedLaunch(exchangeEmbeddedSession);
    return authorizedBootstrap;
  }
  // Gateway embedding only accepts the exact-frame handshake, never URL credentials.
  if (STUDIO_GATEWAY_PROXY) return null;
  const launch = embeddedLaunchParams();
  if (!launch) return null;
  clearEmbeddedLaunchParams();
  return exchangeEmbeddedSession(launch);
}

async function exchangeEmbeddedSession(launch, signal) {
  const response = await fetch(`${trimTrailingSlash(window.location.origin)}/studio-api/auth/embedded`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(launch),
    signal
  });
  const data = await readJsonResponse(response);
  const session = STUDIO_GATEWAY_PROXY ? data.session : sessionFromAuthResponse(data);
  if (!session?.accessToken) throw new Error('EMBED_SESSION_TOKEN_MISSING');
  if (signal?.aborted) throw new Error('AUTHORIZATION_CANCELLED');
  saveSession(session);
  return session;
}

function normalizeResponseData(payload) {
  // Studio's successful CDK response has a code object, not a gateway status code.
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

function extractChatCompletionText(payload) {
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

async function readChatCompletionStream(response, onText, signal) {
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

function normalizeModelItems(payload) {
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

function normalizePartialImageCount(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 2;
  return Math.max(0, Math.min(3, Math.trunc(number)));
}

function normalizeVideoStatus(value) {
  const status = String(value || '').toLowerCase();
  if (['completed', 'succeeded', 'success', 'done', 'finished'].includes(status)) return 'completed';
  if (['failed', 'fail', 'error', 'canceled', 'cancelled'].includes(status)) return 'failed';
  if (['processing', 'running', 'generating', 'in_progress', 'in-progress'].includes(status)) return 'in_progress';
  return status || 'queued';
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

function extractResponsesImages(payload) {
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

function parseSseBlock(block) {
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

function streamErrorMessage(payload, fallback = 'RESPONSES_STREAM_FAILED') {
  return String(
    payload?.error?.message
      || payload?.response?.error?.message
      || payload?.message
      || fallback
  );
}

function throwIfResponsesStreamError(event) {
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

async function readResponsesStream(response, onEvent, signal) {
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

function sessionFromAuthResponse(data, previousSession = {}) {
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

async function readJsonResponse(response) {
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

export class AiGatewayClient {
  constructor({ apiBaseUrl, gatewayBaseUrl, session, providerSettings } = {}) {
    const bases = getConfiguredBaseUrls();
    this.apiBaseUrl = STUDIO_GATEWAY_PROXY ? bases.apiBaseUrl : STUDIO_STANDALONE
      ? `${trimTrailingSlash(window.location.origin)}/studio-api`
      : normalizeApiBaseUrl(apiBaseUrl || bases.apiBaseUrl);
    this.gatewayBaseUrl = STUDIO_GATEWAY_PROXY ? (session?.gatewayBaseUrl || bases.gatewayBaseUrl) : STUDIO_STANDALONE
      ? ''
      : normalizeGatewayBaseUrl(gatewayBaseUrl || bases.gatewayBaseUrl);
    this.session = session || loadSession();
    this.providerSettings = normalizeProviderSettings(providerSettings || loadProviderSettings());
  }

  setProviderSettings(settings) {
    this.providerSettings = normalizeProviderSettings(settings);
  }

  authHeaders() {
    return authHeadersFromSession(this.session);
  }

  async refreshSession() {
    if (STUDIO_STANDALONE) {
      throw new Error('STANDALONE_SESSION_REFRESH_UNSUPPORTED');
    }
    if (!this.session?.refreshToken) {
      throw new Error('NO_REFRESH_TOKEN');
    }

    const data = await this.request('/auth/refresh', {
      method: 'POST',
      skipAuth: true,
      skipRefresh: true,
      body: JSON.stringify({ refresh_token: this.session.refreshToken })
    });

    const session = sessionFromAuthResponse(data, this.session);
    this.session = session;
    saveSession(session);
    return session;
  }

  async ensureFreshSession() {
    if (!this.session?.accessToken || !this.session?.refreshToken || !this.session.expiresAt) return;
    if (Date.now() < Number(this.session.expiresAt) - 60_000) return;
    await this.refreshSession();
  }

  async request(path, options = {}) {
    const {
      skipAuth = false,
      skipRefresh = false,
      headers = {},
      signal,
      ...fetchOptions
    } = options;

    if (!skipAuth && !skipRefresh) {
      await this.ensureFreshSession();
    }

    const requestBase = STUDIO_GATEWAY_PROXY && path.startsWith('/prompt/') ? getConfiguredBaseUrls().studioHistoryBaseUrl + '/studio-api' : this.apiBaseUrl;
    const isStudioBackendCall = requestBase.includes('/studio-api');
    const resolvedAuthHeaders = skipAuth
      ? {}
      : isStudioBackendCall
        ? await studioAuthHeadersAsync(this.session)
        : this.authHeaders();
    const response = await fetch(`${requestBase}${path}`, {
      ...fetchOptions,
      ...(signal ? { signal } : {}),
      headers: {
        'Content-Type': 'application/json',
        ...headers,
        ...resolvedAuthHeaders
      }
    });

    try {
      return await readJsonResponse(response);
    } catch (error) {
      if (error.status === 401 && !skipAuth && !skipRefresh && this.session?.refreshToken) {
        await this.refreshSession();
        return this.request(path, { ...options, skipRefresh: true });
      }
      throw error;
    }
  }

  async login({ email, identifier, password, turnstileToken }) {
    if (STUDIO_STANDALONE) {
      const data = await this.request('/auth/login', {
        method: 'POST',
        skipAuth: true,
        skipRefresh: true,
        body: JSON.stringify({ identifier: identifier || email, password })
      });
      const session = sessionFromAuthResponse(data);
      if (!session.accessToken) throw new Error('STANDALONE_LOGIN_TOKEN_MISSING');
      this.session = session;
      saveSession(session);
      return session;
    }
    const data = await this.request('/auth/login', {
      method: 'POST',
      skipAuth: true,
      skipRefresh: true,
      body: JSON.stringify({
        email,
        password,
        ...(turnstileToken ? { turnstile_token: turnstileToken } : {})
      })
    });

    if (data?.requires_2fa) {
      const error = new Error('TWO_FACTOR_REQUIRED');
      error.payload = data;
      throw error;
    }

    const session = sessionFromAuthResponse(data);
    this.session = session;
    saveSession(session);
    return session;
  }

  async register({ email, username, password }) {
    if (!STUDIO_STANDALONE) {
      throw new Error('STANDALONE_REGISTER_UNSUPPORTED');
    }
    const data = await this.request('/auth/register', {
      method: 'POST',
      skipAuth: true,
      skipRefresh: true,
      body: JSON.stringify({ email, username, password })
    });
    const session = sessionFromAuthResponse(data);
    if (!session.accessToken) throw new Error('STANDALONE_REGISTER_TOKEN_MISSING');
    this.session = session;
    saveSession(session);
    return session;
  }

  async resetPassword({ identifier, token, password }) {
    if (!STUDIO_STANDALONE) throw new Error('STANDALONE_PASSWORD_RESET_UNSUPPORTED');
    return this.request('/auth/password/reset', {
      method: 'POST',
      skipAuth: true,
      skipRefresh: true,
      body: JSON.stringify({ identifier, token, password })
    });
  }

  async getStandaloneConfig() {
    if (!STUDIO_STANDALONE) throw new Error('STANDALONE_CONFIG_UNSUPPORTED');
    return this.request('/auth/config', { skipAuth: true, skipRefresh: true });
  }

  async getCredits() {
    if (!STUDIO_STANDALONE) throw new Error('STANDALONE_CREDITS_UNSUPPORTED');
    const payload = await this.request('/auth/credits');
    return payload.credits || null;
  }

  async listCreditTransactions(limit = 50) {
    if (!STUDIO_STANDALONE) throw new Error('STANDALONE_CREDITS_UNSUPPORTED');
    const payload = await this.request(`/auth/credits/transactions?limit=${encodeURIComponent(limit)}`);
    return {
      credits: payload.credits || null,
      transactions: Array.isArray(payload.transactions) ? payload.transactions : []
    };
  }

  async redeemCreditCode(code) {
    if (!STUDIO_STANDALONE) throw new Error('STANDALONE_CREDITS_UNSUPPORTED');
    const payload = await this.request('/auth/credits/redeem', {
      method: 'POST',
      body: JSON.stringify({ code })
    });
    return payload.credits || null;
  }

  async listProviderConnections() {
    if (!STUDIO_STANDALONE) throw new Error('STANDALONE_PROVIDER_CONNECTIONS_UNSUPPORTED');
    const payload = await this.request('/auth/provider-connections');
    return Array.isArray(payload.connections) ? payload.connections : [];
  }

  async bindProviderConnection(connection) {
    if (!STUDIO_STANDALONE) throw new Error('STANDALONE_PROVIDER_CONNECTIONS_UNSUPPORTED');
    const payload = await this.request('/auth/provider-connections', {
      method: 'POST',
      body: JSON.stringify(connection || {})
    });
    return payload.connection || null;
  }

  async removeProviderConnection(connectionId) {
    if (!STUDIO_STANDALONE) throw new Error('STANDALONE_PROVIDER_CONNECTIONS_UNSUPPORTED');
    return this.request(`/auth/provider-connections/${encodeURIComponent(connectionId)}`, { method: 'DELETE' });
  }

  async testProviderConnection(connectionId) {
    if (!STUDIO_STANDALONE) throw new Error('STANDALONE_PROVIDER_CONNECTIONS_UNSUPPORTED');
    const payload = await this.request(`/auth/provider-connections/${encodeURIComponent(connectionId)}/test`, { method: 'POST' });
    return payload.connection || null;
  }

  async getAdminBillingSettings() {
    const payload = await this.request('/auth/admin/billing/settings');
    return payload.settings || {};
  }

  async listAdminProviders() {
    const payload = await this.request('/auth/admin/providers');
    return Array.isArray(payload.providers) ? payload.providers : [];
  }

  async saveAdminProvider(id, settings) {
    const payload = await this.request(`/auth/admin/providers${id ? `/${encodeURIComponent(id)}` : ''}`, {
      method: 'POST',
      body: JSON.stringify(settings)
    });
    return payload.provider;
  }

  async deleteAdminProvider(id) {
    return this.request(`/auth/admin/providers/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  async syncAdminProviderModels(id) {
    const payload = await this.request(`/auth/admin/providers/${encodeURIComponent(id)}/models`, { method: 'POST' });
    return payload.provider;
  }

  async listPlatformModels({ signal } = {}) {
    return this.request('/auth/platform-models', { signal });
  }

  async updateAdminBillingSettings(settings) {
    const payload = await this.request('/auth/admin/billing/settings', {
      method: 'POST',
      body: JSON.stringify(settings)
    });
    return payload.settings || {};
  }

  async getAdminBillingStats() {
    const payload = await this.request('/auth/admin/billing/stats');
    return payload.stats || {};
  }

  async getAdminUpdateStatus() {
    const payload = await this.request('/auth/admin/update/status');
    return payload.update || {};
  }

  async requestAdminUpdate() {
    const payload = await this.request('/auth/admin/update', { method: 'POST' });
    return payload.update || {};
  }

  async listAdminCreditCodes(limit = 200) {
    const payload = await this.request(`/auth/admin/billing/codes?limit=${encodeURIComponent(limit)}`);
    return Array.isArray(payload.codes) ? payload.codes : [];
  }

  async createAdminCreditCode({ amount, code, expiresAt, note } = {}) {
    const payload = await this.request('/auth/admin/billing/codes', {
      method: 'POST',
      body: JSON.stringify({ amount, code, expiresAt, note })
    });
    return payload.code || null;
  }

  async disableAdminCreditCode(codeId) {
    const payload = await this.request(`/auth/admin/billing/codes/${encodeURIComponent(codeId)}/disable`, {
      method: 'POST'
    });
    return payload.code || null;
  }

  async listAdminUsers() {
    const payload = await this.request('/auth/admin/users');
    return Array.isArray(payload.users) ? payload.users : [];
  }

  async adjustAdminUserCredits(userId, { amount, reason, referenceId } = {}) {
    const payload = await this.request(`/auth/admin/users/${encodeURIComponent(userId)}/credits`, {
      method: 'POST',
      body: JSON.stringify({ amount, reason, referenceId })
    });
    return { user: payload.user || null, credits: payload.credits || null };
  }

  async disableAdminUser(userId) {
    const payload = await this.request(`/auth/admin/users/${encodeURIComponent(userId)}/disable`, {
      method: 'POST'
    });
    return payload.user || null;
  }

  async createAdminPasswordReset(userId) {
    const payload = await this.request(`/auth/admin/users/${encodeURIComponent(userId)}/password-reset`, {
      method: 'POST'
    });
    return {
      token: payload.token || '',
      expiresAt: payload.expiresAt || '',
      user: payload.user || null
    };
  }

  async login2FA({ tempToken, totpCode }) {
    const data = await this.request('/auth/login/2fa', {
      method: 'POST',
      skipAuth: true,
      skipRefresh: true,
      body: JSON.stringify({
        temp_token: tempToken,
        totp_code: totpCode
      })
    });

    const session = sessionFromAuthResponse(data);
    this.session = session;
    saveSession(session);
    return session;
  }

  async me() {
    const data = await this.request('/auth/me');
    const user = STUDIO_STANDALONE ? (data?.user || data) : data;
    this.session = {
      ...(this.session || {}),
      user
    };
    saveSession(this.session);
    return user;
  }

  async profile() {
    if (STUDIO_STANDALONE) return this.me();
    return this.request('/user/profile');
  }

  async logout() {
    if (!STUDIO_STANDALONE) return;
    await this.request('/auth/logout', { method: 'POST', skipRefresh: true });
  }

  async listKeys() {
    if (STUDIO_STANDALONE) return this.session?.accessToken ? [{ ...STANDALONE_PROVIDER_KEY }] : [];
    const data = await this.request('/keys?page=1&page_size=50');
    return extractKeyItems(data);
  }

  async createStudioKey() {
    if (STUDIO_GATEWAY_PROXY) return null;
    if (STUDIO_STANDALONE) return { ...STANDALONE_PROVIDER_KEY };
    const created = await this.request('/keys', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Creative Studio',
        scope: 'image,video,chat'
      })
    });
    return normalizeApiKeyItem(created);
  }

  async ensureApiKey() {
    if (STUDIO_STANDALONE) return this.session?.accessToken ? { ...STANDALONE_PROVIDER_KEY } : null;
    const selectedId = loadSelectedKeyId();
    const keys = await this.listKeys();
    if (STUDIO_GATEWAY_PROXY) {
      const candidate = keys.find((key) => key.id === selectedId && keyStatusIsUsable(key.status)) || keys.find((key) => keyStatusIsUsable(key.status));
      if (!candidate) return null;
      const key = await this.resolveApiKey(candidate);
      saveSelectedKeyId(key.id);
      return key;
    }
    const selected = keys.find((key) => key.id === selectedId);
    if (keyIsUsable(selected)) return selected;

    const reusable = keys.find(keyIsUsable);
    if (reusable) {
      saveSelectedKeyId(reusable.id);
      return reusable;
    }

    const created = await this.createStudioKey();
    if (created?.id) saveSelectedKeyId(created.id);
    return created;
  }

  async resolveApiKey(key) {
    if (!STUDIO_GATEWAY_PROXY || key?.key) return key;
    return normalizeApiKeyItem(await this.request(`/keys/${encodeURIComponent(key.id)}`));
  }

  async generateImageViaLegacy({ apiKey, model, prompt, size, quality, n, gatewayBaseUrl, endpoint = '/v1/images/generations', payloadFormat = 'images-json', onProgress, signal }) {
    if (STUDIO_STANDALONE) throw new Error('STUDIO_SERVER_QUEUE_REQUIRED');
    const total = Math.max(1, Number(n || 1));
    const data = [];
    const payloads = [];
    const requestUrl = gatewayEndpointUrl(gatewayBaseUrl || this.gatewayBaseUrl, endpoint);
    onProgress?.({
      stage: 'request',
      completed: 0,
      total,
      percent: 12
    });
    for (let index = 0; index < total; index += 1) {
      const response = await fetch(requestUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(createImagesGenerationBody({ model, prompt, size, quality, payloadFormat })),
        ...(signal ? { signal } : {})
      });
      const payload = await readJsonResponse(response);
      payloads.push(payload);
      const items = Array.isArray(payload?.data) ? payload.data : [];
      if (!items.length) throw new Error('IMAGES_GENERATIONS_RETURNED_NO_IMAGES');
      data.push(...items);
      onProgress?.({
        stage: 'image',
        completed: Math.min(data.length, total),
        total,
        percent: Math.min(99, Math.max(12, Math.round((Math.min(data.length, total) / total) * 100)))
      });
    }
    onProgress?.({
      stage: 'completed',
      completed: data.length,
      total,
      percent: 100
    });
    return {
      ...(payloads[0] || {}),
      created: payloads.at(-1)?.created || payloads[0]?.created || Math.floor(Date.now() / 1000),
      data: data.slice(0, total),
      usage: payloads.find((payload) => payload?.usage)?.usage,
      responses: payloads
    };
  }

  async generateImageViaGemini({ apiKey, model, prompt, size, referenceImages = [], gatewayBaseUrl, endpoint = '/v1beta/models/{model}:generateContent', onProgress, signal }) {
    if (STUDIO_STANDALONE) throw new Error('STUDIO_SERVER_QUEUE_REQUIRED');
    const requestUrl = `${normalizeGeminiGatewayBaseUrl(gatewayBaseUrl || this.gatewayBaseUrl)}${applyEndpointTemplate(endpoint, { model })}`;
    const parts = [{ text: prompt }];
    for (const file of (referenceImages || []).slice(0, 4)) {
      const dataUrl = await fileToDataUrl(file);
      const match = dataUrl.match(/^data:([^;,]+);base64,(.+)$/i);
      if (match) parts.push({ inlineData: { mimeType: match[1], data: match[2].replace(/\s+/g, '') } });
    }
    const generationConfig = { responseModalities: ['TEXT', 'IMAGE'] };
    const aspectRatio = imageAspectRatioFromSize(size);
    if (aspectRatio) generationConfig.imageConfig = { aspectRatio };
    onProgress?.({ stage: 'request', completed: 0, total: 1, percent: 12 });
    const response = await fetch(requestUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'X-Goog-Api-Key': apiKey,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ contents: [{ parts }], generationConfig }),
      ...(signal ? { signal } : {})
    });
    const payload = await readJsonResponse(response);
    const data = (payload?.candidates || []).flatMap((candidate) => (candidate?.content?.parts || [])
      .map((part) => part?.inlineData || part?.inline_data)
      .filter((inline) => inline?.data)
      .map((inline) => ({ b64_json: String(inline.data).replace(/\s+/g, '') })));
    if (!response.ok) throw Object.assign(new Error('GEMINI_IMAGE_REQUEST_FAILED'), { status: response.status, payload });
    if (!data.length) throw new Error('GEMINI_IMAGE_GENERATION_RETURNED_NO_IMAGES');
    onProgress?.({ stage: 'completed', completed: data.length, total: 1, percent: 100 });
    return { ...payload, data };
  }

  async optimizePrompt({ apiKey, prompt, instruction = '', size = '', aspectRatio = '', quality = '', resolutionTier = '', gatewayBaseUrl, model, onPartial, signal }) {
    if (this.providerSettings.apiKeySource === 'platform') throw new Error('PLATFORM_PROMPT_UNSUPPORTED');
    if (STUDIO_STANDALONE || STUDIO_GATEWAY_PROXY) {
      const providerRequest = STUDIO_GATEWAY_PROXY ? { apiKey, gatewayBaseUrl: gatewayBaseUrl || this.gatewayBaseUrl } : this.providerSettings.apiKeySource === 'manual'
        ? { apiKey, gatewayBaseUrl, providerType: this.providerSettings.providerId, apiKeySource: 'manual' }
        : this.providerSettings.apiKeySource === 'linked'
          ? { providerConnectionId: this.providerSettings.providerProfileId, providerType: this.providerSettings.providerId, apiKeySource: 'linked' }
          : {};
      const result = await this.request('/prompt/optimize', {
        method: 'POST',
        signal,
        body: JSON.stringify({ prompt, instruction, size, aspectRatio, quality, resolutionTier, model, ...providerRequest })
      });
      const normalized = result?.prompt ? result : (result?.data || result);
      if (!normalized?.prompt) throw new Error('PROMPT_OPTIMIZER_RETURNED_EMPTY');
      onPartial?.(normalized.prompt);
      return normalized;
    }
    const resolvedGatewayBaseUrl = normalizeGatewayBaseUrl(gatewayBaseUrl || this.gatewayBaseUrl);
    const optimizerModel = normalizeResponsesModel(model || envPromptOptimizerModel || this.providerSettings.responsesModel || envResponsesModel);
    const inputLines = [
      `原始提示词:\n${String(prompt || '').trim()}`
    ];
    if (String(instruction || '').trim()) {
      inputLines.push(`修改要求:\n${String(instruction || '').trim()}`);
    }
    const extra = [];
    if (aspectRatio) extra.push(`比例 ${aspectRatio}`);
    if (size) extra.push(`尺寸 ${size}`);
    if (resolutionTier) extra.push(`输出清晰度目标 ${resolutionTier}`);
    if (quality) extra.push(`质量 ${quality}`);
    if (extra.length) {
      inputLines.push(`当前参数: ${extra.join('，')}`);
    }

    const response = await fetch(`${resolvedGatewayBaseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: optimizerModel,
        messages: [
          {
            role: 'system',
            content: [
              '你是中文图像提示词整理师。',
              '请保留原始意图，不要删掉用户给出的主体、产品、人物、文字和限制。',
              '把优化建议拆成清晰字段，便于用户选择合并。',
              '只输出 JSON，不要输出 Markdown。',
              'JSON 字段必须是：subject, scene, composition, style, lighting, details, textRules, constraints, finalPrompt。',
              '所有字段内容使用中文；finalPrompt 可以保留必要英文专有名词、模型名和品牌名。'
            ].join('')
          },
          {
            role: 'user',
            content: inputLines.join('\n\n')
          }
        ],
        temperature: 0.5,
        max_tokens: 700,
        stream: true
      }),
      ...(signal ? { signal } : {})
    });

    if (!response.ok) {
      await readJsonResponse(response);
    }

    const contentType = response.headers.get('content-type') || '';
    const text = contentType.includes('text/event-stream') && response.body
      ? await readChatCompletionStream(response, onPartial, signal)
      : extractChatCompletionText(await readJsonResponse(response));

    if (!text) {
      throw new Error('PROMPT_OPTIMIZER_RETURNED_EMPTY');
    }
    return {
      prompt: text,
      model: optimizerModel,
      raw: text
    };
  }

  async chatPromptAssistant({ apiKey, prompt, basePrompt = '', userInstruction = '', selectedCanvasLabel = '', messages = [], size = '', aspectRatio = '', quality = '', resolutionTier = '', gatewayBaseUrl, model, onPartial, signal }) {
    if (this.providerSettings.apiKeySource === 'platform') throw new Error('PLATFORM_PROMPT_UNSUPPORTED');
    if (STUDIO_STANDALONE || STUDIO_GATEWAY_PROXY) {
      const providerRequest = STUDIO_GATEWAY_PROXY ? { apiKey, gatewayBaseUrl: gatewayBaseUrl || this.gatewayBaseUrl } : this.providerSettings.apiKeySource === 'manual'
        ? { apiKey, gatewayBaseUrl, providerType: this.providerSettings.providerId, apiKeySource: 'manual' }
        : this.providerSettings.apiKeySource === 'linked'
          ? { providerConnectionId: this.providerSettings.providerProfileId, providerType: this.providerSettings.providerId, apiKeySource: 'linked' }
          : {};
      const result = await this.request('/prompt/assistant', {
        method: 'POST',
        signal,
        body: JSON.stringify({
          prompt,
          basePrompt,
          userInstruction,
          selectedCanvasLabel,
          messages,
          size,
          aspectRatio,
          quality,
          resolutionTier,
          model,
          ...providerRequest
        })
      });
      const normalized = result?.text ? result : (result?.data || result);
      if (!normalized?.text) throw new Error('PROMPT_ASSISTANT_RETURNED_EMPTY');
      onPartial?.(normalized.text);
      return normalized;
    }
    const resolvedGatewayBaseUrl = normalizeGatewayBaseUrl(gatewayBaseUrl || this.gatewayBaseUrl);
    const assistantModel = normalizeResponsesModel(model || envPromptOptimizerModel || this.providerSettings.responsesModel || envResponsesModel);
    const context = [
      basePrompt ? `当前选中的画布基础提示词（仅作为上下文，不是必须保留）:\n${String(basePrompt).trim()}` : '',
      userInstruction ? `用户最新创作方向（最高优先级）:\n${String(userInstruction).trim()}` : '',
      !basePrompt && prompt ? `当前可生成提示词:\n${String(prompt).trim()}` : '',
      selectedCanvasLabel ? `当前画布: ${String(selectedCanvasLabel).trim()}` : '',
      aspectRatio || size || resolutionTier || quality
        ? `当前生图参数: ${[
          aspectRatio ? `比例 ${aspectRatio}` : '',
          size ? `尺寸 ${size}` : '',
          resolutionTier ? `清晰度 ${resolutionTier}` : '',
          quality ? `质量 ${quality}` : ''
        ].filter(Boolean).join('，')}`
        : ''
    ].filter(Boolean).join('\n\n');
    const safeMessages = (Array.isArray(messages) ? messages : [])
      .slice(-8)
      .map((item) => ({
        role: item.role === 'assistant' ? 'assistant' : 'user',
        content: String(item.content || '').slice(0, 4000)
      }))
      .filter((item) => item.content.trim());

    const response = await fetch(`${resolvedGatewayBaseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: assistantModel,
        messages: [
          {
            role: 'system',
            content: [
              '你是图片和视频创作工作台里的中文提示词助手。',
              '你和用户对话，帮助澄清想法、补全画面要素、整理可直接用于生成的提示词。',
              '不要直接生成图片，也不要假装已经生成图片。',
              '用户最新消息优先级最高。如果用户说“不是、不要、去掉、改成、替换、删除”，必须移除被否定的元素，不能再绕回旧设定。',
              '先判断方向：局部修改=保留未冲突的主体和风格；衍生=保留部分视觉语言但允许更换主体、场景或构图；重写=只按用户最新要求重新整理。',
              '基础提示词只作为上下文。不要为了延续而强行保留和用户最新要求冲突的主体、材质、场景、文字或限制。',
              '如果用户只是在聊天澄清，你可以简短追问；如果信息已足够，给出可直接生图的 finalPrompt。',
              '只输出 JSON，不要输出 Markdown。',
              'JSON 字段必须是：reply, finalPrompt。',
              'reply 是给用户看的简短中文回复；finalPrompt 是整理后的可生成提示词。'
            ].join('')
          },
          ...(context ? [{ role: 'user', content: context }] : []),
          ...safeMessages
        ],
        temperature: 0.6,
        max_tokens: 900,
        stream: true
      }),
      ...(signal ? { signal } : {})
    });

    if (!response.ok) {
      await readJsonResponse(response);
    }

    const contentType = response.headers.get('content-type') || '';
    const text = contentType.includes('text/event-stream') && response.body
      ? await readChatCompletionStream(response, onPartial, signal)
      : extractChatCompletionText(await readJsonResponse(response));

    if (!text) {
      throw new Error('PROMPT_ASSISTANT_RETURNED_EMPTY');
    }
    return {
      text,
      model: assistantModel
    };
  }

  async listGatewayModels({ apiKey, gatewayBaseUrl, signal } = {}) {
    if (STUDIO_GATEWAY_PROXY) return this.listGatewayModelsViaStudio({ apiKey, gatewayBaseUrl: gatewayBaseUrl || this.gatewayBaseUrl, signal });
    if (STUDIO_STANDALONE && this.providerSettings.apiKeySource === 'platform') {
      const catalog = await this.listPlatformModels({ signal });
      const provider = catalog.creditsEnabled ? catalog.providers?.find((item) => item.id === this.providerSettings.platformProviderId) : null;
      return normalizeModelItems(provider?.models || []);
    }
    if (STUDIO_STANDALONE) {
      // The standalone service is the only supported upstream boundary. A browser
      // fallback would turn a provider error into a misleading CORS/Failed to fetch.
      return this.listGatewayModelsViaStudio({
        apiKey,
        gatewayBaseUrl: normalizeGatewayBaseUrl(gatewayBaseUrl || this.gatewayBaseUrl),
        signal
      });
    }
    const resolvedGatewayBaseUrl = normalizeGatewayBaseUrl(gatewayBaseUrl || this.gatewayBaseUrl);
    let models = [];
    try {
      models = await this.listGatewayModelsViaStudio({ apiKey, gatewayBaseUrl: resolvedGatewayBaseUrl, signal });
    } catch (error) {
      if (error?.name === 'AbortError') throw error;
      const errorCode = String(error?.payload?.error?.code || error?.payload?.error || error?.payload?.code || '');
      const hasStructuredBackendError = Boolean(error?.status >= 400 && error?.status < 500 && (error?.status !== 404 || error?.payload?.ok === false || error?.payload?.error));
      if (hasStructuredBackendError || ['INVALID_PROVIDER_URL', 'PROVIDER_URL_NOT_ALLOWED', 'INVALID_GATEWAY_URL', 'AUTH_REQUIRED'].includes(errorCode)) {
        throw error;
      }
      const response = await fetch(`${resolvedGatewayBaseUrl}/models`, {
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json'
        },
        ...(signal ? { signal } : {})
      });
      const payload = await readJsonResponse(response);
      models = normalizeModelItems(payload);
    }
    try {
      const pricedModels = normalizeModelItems(await this.request('/models', { signal }));
      const priceById = new Map(pricedModels.map((item) => [item.id, item]));
      return models.map((item) => {
        const priced = priceById.get(item.id);
        if (!priced) return item;
        const rawItem = item.raw && typeof item.raw === 'object' ? item.raw : {};
        const rawPrice = priced.raw && typeof priced.raw === 'object' ? priced.raw : {};
        return {
          ...item,
          ...rawPrice,
          label: item.label || priced.label,
          raw: {
            ...rawItem,
            ...rawPrice
          }
        };
      });
    } catch (error) {
      if (error?.name === 'AbortError') throw error;
      return models;
    }
  }

  async listGatewayModelsViaStudio({ apiKey, gatewayBaseUrl, signal } = {}) {
    const historyBaseUrl = STUDIO_STANDALONE
      ? trimTrailingSlash(window.location.origin)
      : getConfiguredBaseUrls().studioHistoryBaseUrl;
    const body = STUDIO_STANDALONE
      ? this.providerSettings.apiKeySource === 'manual'
        ? {
          apiKey,
          gatewayBaseUrl: normalizeGatewayBaseUrl(gatewayBaseUrl),
          providerType: this.providerSettings.providerId,
          apiKeySource: 'manual'
        }
        : this.providerSettings.apiKeySource === 'linked'
          ? {
            providerConnectionId: this.providerSettings.providerProfileId,
            providerType: this.providerSettings.providerId,
            apiKeySource: 'linked'
          }
          : {}
      : {
        apiKey,
        gatewayBaseUrl: normalizeGatewayBaseUrl(gatewayBaseUrl || this.gatewayBaseUrl),
        providerType: this.providerSettings.providerId
      };
    const authHeaders = await studioAuthHeadersAsync(this.session);
    const response = await fetch(`${historyBaseUrl}/studio-api/model-sync`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders
      },
      body: JSON.stringify(body),
      ...(signal ? { signal } : {})
    });
    const payload = await readJsonResponse(response);
    return normalizeModelItems(payload.models || payload);
  }

  async reversePromptFromImage({ apiKey, imageDataUrl = '', imageUrl = '', hint = '', language = 'zh', gatewayBaseUrl, model, signal } = {}) {
    if (this.providerSettings.apiKeySource === 'platform') throw new Error('PLATFORM_PROMPT_UNSUPPORTED');
    const resolvedImage = String(imageDataUrl || imageUrl || '').trim();
    if (!resolvedImage) throw new Error('IMAGE_REQUIRED');
    if (STUDIO_STANDALONE || STUDIO_GATEWAY_PROXY) {
      const providerRequest = STUDIO_GATEWAY_PROXY ? { apiKey, gatewayBaseUrl: gatewayBaseUrl || this.gatewayBaseUrl } : this.providerSettings.apiKeySource === 'manual'
        ? { apiKey, gatewayBaseUrl, providerType: this.providerSettings.providerId, apiKeySource: 'manual' }
        : this.providerSettings.apiKeySource === 'linked'
          ? { providerConnectionId: this.providerSettings.providerProfileId, providerType: this.providerSettings.providerId, apiKeySource: 'linked' }
          : {};
      const result = await this.request('/prompt/reverse', {
        method: 'POST',
        signal,
        body: JSON.stringify({
          imageDataUrl: imageDataUrl || '',
          imageUrl: imageUrl || '',
          hint,
          language,
          model,
          ...providerRequest
        })
      });
      const prompt = String(result?.prompt || result?.text || '').trim();
      if (!prompt) throw new Error('PROMPT_REVERSE_RETURNED_EMPTY');
      return { prompt, text: prompt, model: result?.model || model || '' };
    }
    const resolvedGatewayBaseUrl = normalizeGatewayBaseUrl(gatewayBaseUrl || this.gatewayBaseUrl);
    const reverseModel = normalizeResponsesModel(model || envPromptOptimizerModel || this.providerSettings.responsesModel || envResponsesModel);
    const response = await fetch(`${resolvedGatewayBaseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: reverseModel,
        messages: [
          {
            role: 'system',
            content: language.startsWith('en')
              ? 'Inspect the image and return ONLY one detailed English generation prompt with no preamble or markdown fences.'
              : '你是资深图像提示词逆向分析师。请仔细观察参考图中的主体、姿态、构图、镜头、光线、色彩与质感，仅输出一段可直接用于生成的高质量提示词，不要任何额外说明或代码块。'
          },
          {
            role: 'user',
            content: [
              { type: 'text', text: hint ? `补充要求：${hint}` : '请反推还原这张图片的高质量生成提示词。' },
              { type: 'image_url', image_url: { url: resolvedImage } }
            ]
          }
        ],
        temperature: 0.5,
        max_tokens: 700,
        stream: false
      }),
      ...(signal ? { signal } : {})
    });
    const text = extractChatCompletionText(await readJsonResponse(response));
    if (!text) throw new Error('PROMPT_REVERSE_RETURNED_EMPTY');
    return { prompt: text, text, model: reverseModel };
  }

  async testConnection({ apiKey, gatewayBaseUrl, signal } = {}) {
    const started = performance.now();
    const models = await this.listGatewayModels({ apiKey, gatewayBaseUrl, signal });
    const latencyMs = Math.max(1, Math.round(performance.now() - started));
    return {
      ok: true,
      latencyMs,
      modelCount: Array.isArray(models) ? models.length : 0,
      models: Array.isArray(models) ? models : []
    };
  }

  async getGatewayUsage({ apiKey, gatewayBaseUrl, signal } = {}) {
    if (STUDIO_STANDALONE || STUDIO_GATEWAY_PROXY) return {};
    const resolvedGatewayBaseUrl = normalizeGatewayBaseUrl(gatewayBaseUrl || this.gatewayBaseUrl);
    const response = await fetch(`${resolvedGatewayBaseUrl}/usage`, {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      ...(signal ? { signal } : {})
    });
    return readJsonResponse(response);
  }

  async createVideoTask({
    apiKey,
    model,
    prompt,
    image,
    duration,
    width,
    height,
    fps,
    n,
    seed,
    responseFormat = 'url',
    metadata = {},
    transport = PROVIDER_VIDEO_TRANSPORTS.TASK_JSON,
    createEndpoint = '/v1/video/generations',
    gatewayBaseUrl,
    signal
  }) {
    if (STUDIO_STANDALONE) throw new Error('STANDALONE_VIDEO_QUEUE_UNAVAILABLE');
    const resolvedGatewayBaseUrl = normalizeGatewayBaseUrl(gatewayBaseUrl || this.gatewayBaseUrl);
    const requestUrl = gatewayEndpointUrl(resolvedGatewayBaseUrl, createEndpoint);
    const isOpenAiVideos = transport === PROVIDER_VIDEO_TRANSPORTS.OPENAI_VIDEOS;
    const isXaiVideos = transport === PROVIDER_VIDEO_TRANSPORTS.XAI_VIDEOS;
    const body = isOpenAiVideos
      ? (() => {
        const form = new FormData();
        form.append('model', model);
        form.append('prompt', prompt);
        if (width && height) form.append('size', `${width}x${height}`);
        if (duration) form.append('seconds', String(duration));
        if (n) form.append('n', String(n));
        if (seed !== undefined && seed !== null && seed !== '') form.append('seed', String(seed));
        const referenceBlob = dataUrlToBlob(image);
        if (referenceBlob) form.append('input_reference', referenceBlob, 'reference.png');
        return form;
      })()
      : JSON.stringify(isXaiVideos
        ? compactObject({ model, prompt, duration, image })
        : compactObject({
          model,
          prompt,
          image,
          duration,
          width,
          height,
          fps,
          seed,
          n,
          response_format: responseFormat,
          metadata: compactObject(metadata)
        }));
    const response = await fetch(requestUrl, {
      method: 'POST',
      headers: isOpenAiVideos
        ? { Authorization: `Bearer ${apiKey}` }
        : {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json'
        },
      body,
      ...(signal ? { signal } : {})
    });
    return normalizeVideoTask(await readJsonResponse(response), { gatewayBaseUrl: resolvedGatewayBaseUrl });
  }

  async getVideoTask({ apiKey, taskId, retrieveEndpoint = '/v1/video/generations/{id}', gatewayBaseUrl, signal }) {
    const resolvedGatewayBaseUrl = normalizeGatewayBaseUrl(gatewayBaseUrl || this.gatewayBaseUrl);
    const response = await fetch(gatewayEndpointUrl(resolvedGatewayBaseUrl, applyEndpointTemplate(retrieveEndpoint, { id: taskId })), {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      ...(signal ? { signal } : {})
    });
    return normalizeVideoTask(await readJsonResponse(response), { gatewayBaseUrl: resolvedGatewayBaseUrl });
  }

  async getVideoContentUrl({ apiKey, taskId, contentEndpoint, contentUrl, gatewayBaseUrl, signal }) {
    if (!contentEndpoint && !contentUrl) return '';
    const resolvedGatewayBaseUrl = normalizeGatewayBaseUrl(gatewayBaseUrl || this.gatewayBaseUrl);
    const requestUrl = gatewayEndpointUrl(resolvedGatewayBaseUrl, contentUrl || applyEndpointTemplate(contentEndpoint, { id: taskId }));
    const response = await fetch(requestUrl, {
      headers: new URL(requestUrl).origin === new URL(resolvedGatewayBaseUrl).origin
        ? { Authorization: `Bearer ${apiKey}` }
        : {},
      ...(signal ? { signal } : {})
    });
    if (!response.ok) await readJsonResponse(response);
    const blob = await response.blob();
    return URL.createObjectURL(blob);
  }

  async generateVideo({
    apiKey,
    model,
    prompt,
    image,
    duration,
    width,
    height,
    fps,
    n,
    seed,
    metadata,
    gatewayBaseUrl,
    transport = PROVIDER_VIDEO_TRANSPORTS.TASK_JSON,
    createEndpoint = '/v1/video/generations',
    retrieveEndpoint = '/v1/video/generations/{id}',
    contentEndpoint = '',
    onProgress,
    pollIntervalMs = 4000,
    maxPollAttempts = 90,
    signal
  }) {
    if (STUDIO_STANDALONE) throw new Error('STANDALONE_VIDEO_QUEUE_UNAVAILABLE');
    onProgress?.({ stage: 'request', percent: 8, completed: 0, total: Math.max(1, Number(n || 1)) });
    const created = await this.createVideoTask({
      apiKey,
      model,
      prompt,
      image,
      duration,
      width,
      height,
      fps,
      n,
      seed,
      metadata,
      transport,
      createEndpoint,
      gatewayBaseUrl,
      signal
    });
    const taskId = created.task_id || created.id;
    if (!taskId) throw new Error('VIDEO_TASK_ID_MISSING');

    const withContentUrl = async (task) => {
      if (task?.status !== 'completed') return task;
      const preferAuthenticatedContent = transport === PROVIDER_VIDEO_TRANSPORTS.XAI_VIDEOS;
      if (!contentEndpoint || (!preferAuthenticatedContent && task.video_url)) return task;
      try {
        const resolvedContentUrl = await this.getVideoContentUrl({
          apiKey,
          taskId,
          contentEndpoint,
          contentUrl: preferAuthenticatedContent ? task.raw_video_url : '',
          gatewayBaseUrl,
          signal
        });
        if (!resolvedContentUrl) return task;
        return normalizeVideoTask({
          ...task.raw,
          ...task,
          url: resolvedContentUrl,
          video_url: resolvedContentUrl
        }, { gatewayBaseUrl });
      } catch (error) {
        if (/^https?:\/\//i.test(task.video_url || '')) return task;
        throw error;
      }
    };

    onProgress?.({
      stage: created.status === 'in_progress' ? 'video' : 'queued',
      percent: Math.max(12, Number(created.progress || 0)),
      taskId,
      task: created,
      completed: 0,
      total: Math.max(1, Number(n || 1))
    });

    if (created.status === 'completed') return withContentUrl(created);
    if (created.status === 'failed') throw new Error(created.error?.message || 'VIDEO_GENERATION_FAILED');

    let latest = created;
    for (let attempt = 0; attempt < maxPollAttempts; attempt += 1) {
      await sleep(pollIntervalMs, signal);
      latest = await this.getVideoTask({ apiKey, taskId, retrieveEndpoint, gatewayBaseUrl, signal });
      const fallbackPercent = Math.min(96, 16 + Math.round(((attempt + 1) / maxPollAttempts) * 76));
      onProgress?.({
        stage: latest.status === 'completed' ? 'completed' : latest.status === 'failed' ? 'failed' : latest.status === 'in_progress' ? 'video' : 'queued',
        percent: Math.max(12, Number(latest.progress ?? fallbackPercent)),
        taskId,
        task: latest,
        completed: latest.status === 'completed' ? 1 : 0,
        total: Math.max(1, Number(n || 1))
      });
      if (latest.status === 'completed') return withContentUrl(latest);
      if (latest.status === 'failed') throw new Error(latest.error?.message || 'VIDEO_GENERATION_FAILED');
    }

    return withContentUrl(latest);
  }

  async generateImageViaResponses({ apiKey, model, prompt, size, quality, outputFormat, moderation, n, referenceImages = [], onPartial, onProgress, gatewayBaseUrl, responsesModel, partialImages, endpoint = '/v1/responses', signal }) {
    if (STUDIO_STANDALONE) throw new Error('STUDIO_SERVER_QUEUE_REQUIRED');
    const count = Math.max(1, Number(n || 1));
    const selectedModel = String(model || '').trim();
    const directImageModel = isDirectImageResponsesModel(selectedModel);
    const responseModel = directImageModel
      ? selectedModel
      : String(selectedModel || responsesModel || this.providerSettings.responsesModel || envResponsesModel).trim();
    const partialImageCount = normalizePartialImageCount(partialImages ?? this.providerSettings.partialImages ?? envResponsesPartialImages);
    const requestUrl = gatewayEndpointUrl(gatewayBaseUrl || this.gatewayBaseUrl, endpoint);
    const resultFormat = outputFormat || 'png';
    const imageParams = responsesImageParams({ size, quality, outputFormat: resultFormat, moderation });
    const inputContent = [{ type: 'input_text', text: prompt }];
    for (const file of referenceImages.slice(0, 4)) {
      inputContent.push({ type: 'input_image', image_url: await fileToDataUrl(file) });
    }
    const input = inputContent.length > 1
      ? [{ role: 'user', content: inputContent }]
      : prompt;
    const data = [];

    for (let index = 0; index < count; index += 1) {
      const progressBase = Math.round((index / count) * 90);
      onProgress?.({
        stage: 'request',
        completed: data.length,
        total: count,
        percent: Math.max(5, progressBase)
      });
      const response = await fetch(requestUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          Accept: directImageModel ? 'application/json' : 'text/event-stream'
        },
        body: JSON.stringify(createResponsesImageBody({
          model: responseModel,
          input,
          directImageModel,
          partialImageCount,
          imageParams
        })),
        ...(signal ? { signal } : {})
      });

      if (!response.ok) {
        await readJsonResponse(response);
      }

      onProgress?.({
        stage: 'connected',
        completed: data.length,
        total: count,
        percent: Math.min(92, progressBase + 18)
      });

      const contentType = response.headers.get('content-type') || '';
      if (contentType.includes('text/event-stream') && response.body) {
        const partials = [];
        const { finalResponse, fallbackItem } = await readResponsesStream(response, ({ type, payload }) => {
          if (type !== 'response.image_generation_call.partial_image' && type !== 'response.output_image.delta' && type !== 'response.output_image.done') return;
          const base64 = payload?.partial_image_b64 || payload?.b64_json || payload?.image_base64 || payload?.delta || '';
          if (!base64) return;

          const partialIndex = Number.isFinite(Number(payload?.partial_image_index))
            ? Number(payload.partial_image_index)
            : partials.length;
          partials[partialIndex] = base64;
          const partialUrls = partials.filter(Boolean).map((item) => base64ToDataUrl(item, resultFormat));
          onPartial?.([...data.map((item) => base64ToDataUrl(item.b64_json, resultFormat)), ...partialUrls]);
          onProgress?.({
            stage: 'partial',
            completed: data.length,
            total: count,
            partials: partialUrls.length,
            percent: Math.min(96, progressBase + 35 + partialUrls.length * 12)
          });
        }, signal);

        const normalized = extractResponsesImages(finalResponse || {
          model: responseModel,
          output: fallbackItem ? [fallbackItem] : []
        });
        if (!normalized.data.length && fallbackItem?.result) {
          normalized.data.push({
            b64_json: fallbackItem.result,
            revised_prompt: fallbackItem.revised_prompt || ''
          });
        }
        if (!normalized.data.length && partials.filter(Boolean).length) {
          normalized.data.push({
            b64_json: partials.filter(Boolean).at(-1),
            revised_prompt: ''
          });
        }
        if (!normalized.data.length) {
          throw new Error('RESPONSES_IMAGE_GENERATION_RETURNED_NO_IMAGES');
        }

        data.push(...normalized.data);
        onPartial?.(data.map((item) => base64ToDataUrl(item.b64_json, resultFormat)));
        onProgress?.({
          stage: 'image',
          completed: Math.min(data.length, count),
          total: count,
          percent: Math.min(99, Math.round((Math.min(data.length, count) / count) * 100))
        });
        continue;
      }

      const payload = await readJsonResponse(response);
      const normalized = extractResponsesImages(payload);
      if (!normalized.data.length) {
        throw new Error('RESPONSES_IMAGE_GENERATION_RETURNED_NO_IMAGES');
      }
      data.push(...normalized.data);
      onPartial?.(data.map((item) => base64ToDataUrl(item.b64_json, resultFormat)));
      onProgress?.({
        stage: 'image',
        completed: Math.min(data.length, count),
        total: count,
        percent: Math.min(99, Math.round((Math.min(data.length, count) / count) * 100))
      });
    }

    onProgress?.({
      stage: 'completed',
      completed: data.length,
      total: count,
      percent: 100
    });

    return {
      route: 'responses',
      model: responseModel,
      outputFormat: resultFormat,
      data
    };
  }

  async generateImage({ apiKey, model, prompt, size, quality, outputFormat, moderation, n, referenceImages, onPartial, onProgress, route, gatewayBaseUrl, responsesModel, partialImages, signal }) {
    if (STUDIO_STANDALONE) throw new Error('STUDIO_SERVER_QUEUE_REQUIRED');
    const { adapter, normalizedParameters, plan } = resolveImageAdapterContext({
      providerSettings: this.providerSettings,
      route,
      parameters: {
        size,
        quality,
        outputFormat,
        moderation,
        n
      }
    });
    const imageModel = selectImageGenerationModel({
      requestedModel: model,
      providerSettings: this.providerSettings,
      provider: adapter.provider
    });
    if (plan.transport === 'gemini-images') {
      return this.generateImageViaGemini({
        apiKey,
        model: imageModel,
        prompt,
        size: normalizedParameters.size,
        referenceImages,
        gatewayBaseUrl,
        endpoint: plan.endpoint,
        onProgress,
        signal
      });
    }
    if (plan.transport === 'responses') {
      try {
        return await this.generateImageViaResponses({
          apiKey,
          prompt,
          size: normalizedParameters.size,
          quality: normalizedParameters.quality,
          outputFormat: normalizedParameters.outputFormat,
          moderation: normalizedParameters.moderation,
          n: normalizedParameters.n,
          model: imageModel,
          referenceImages,
          onPartial,
          onProgress,
          gatewayBaseUrl,
          responsesModel,
          partialImages,
          endpoint: plan.endpoint,
          signal
        });
      } catch (error) {
        if (!plan.allowImagesFallback || !shouldFallbackToImagesTransport(error)) {
          throw error;
        }
      }
    }

    return this.generateImageViaLegacy({
      apiKey,
      model: imageModel,
      prompt,
      size: normalizedParameters.size,
      quality: normalizedParameters.quality,
      outputFormat: normalizedParameters.outputFormat,
      moderation: normalizedParameters.moderation,
      n: normalizedParameters.n,
      gatewayBaseUrl,
      endpoint: plan.endpoint,
      payloadFormat: plan.payloadFormat,
      onProgress,
      signal
    });
  }

  async editImage({ apiKey, model, prompt, size, quality, outputFormat, moderation, n, images, mask, gatewayBaseUrl, onProgress, signal }) {
    if (STUDIO_STANDALONE) throw new Error('STUDIO_SERVER_QUEUE_REQUIRED');
    const { adapter, normalizedParameters, plan } = resolveImageEditAdapterContext({
      providerSettings: this.providerSettings,
      parameters: {
        size,
        quality,
        outputFormat,
        moderation,
        n
      }
    });
    onProgress?.({
      stage: 'request',
      completed: 0,
      total: normalizedParameters.n,
      percent: 12
    });
    const editModel = selectImageEditModel({
      requestedModel: model,
      providerSettings: this.providerSettings,
      provider: adapter.provider
    });
    if (plan.transport === 'gemini-images') {
      return this.generateImageViaGemini({
        apiKey,
        model: editModel,
        prompt,
        size: normalizedParameters.size,
        referenceImages: images,
        gatewayBaseUrl,
        endpoint: plan.endpoint,
        onProgress,
        signal
      });
    }
    const form = createImageEditForm({
      model: selectImageEditModel({
        requestedModel: model,
        providerSettings: this.providerSettings,
        provider: adapter.provider
      }),
      prompt,
      size: normalizedParameters.size,
      quality: normalizedParameters.quality,
      outputFormat: normalizedParameters.outputFormat,
      moderation: normalizedParameters.moderation,
      n: normalizedParameters.n,
      images,
      mask
    });
    const response = await fetch(gatewayEndpointUrl(gatewayBaseUrl || this.gatewayBaseUrl, plan.endpoint), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`
      },
      body: form,
      ...(signal ? { signal } : {})
    });
    const payload = await readJsonResponse(response);
    onProgress?.({
      stage: 'completed',
      completed: Array.isArray(payload?.data) ? payload.data.length : normalizedParameters.n,
      total: normalizedParameters.n,
      percent: 100
    });
    return payload;
  }
}

export class Sub2ApiClient extends AiGatewayClient {}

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

export function getVideoUrls(payload) {
  const task = normalizeVideoTask(payload);
  const urls = [
    task.url,
    task.video_url,
    payload?.url,
    payload?.video_url,
    payload?.videoUrl,
    payload?.output_url,
    payload?.result_url
  ];
  if (Array.isArray(payload?.data)) {
    urls.push(...payload.data.map((item) => item?.url || item?.video_url || item?.videoUrl || '').filter(Boolean));
  }
  return [...new Set(urls.filter(Boolean))];
}

export const StudioHistoryClient = createStudioHistoryClientClass({
  standalone: STUDIO_STANDALONE,
  getConfiguredBaseUrls,
  loadSession,
  studioAuthHeadersAsync,
  cachedStudioAssetBlob
});
