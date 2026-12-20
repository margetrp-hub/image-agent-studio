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
import { adminApiMethods } from './studio/api/adminApiMethods.js';
import { createImageGatewayMethods } from './studio/api/imageGatewayMethods.js';
import { createPromptAssistantMethods } from './studio/api/promptAssistantMethods.js';
import { createVideoGatewayMethods } from './studio/api/videoGatewayMethods.js';
import {
  DEFAULT_RESPONSES_MODEL,
  createGatewayUrlHelpers,
  extractKeyItems,
  getImageUrls,
  keyIsUsable,
  keyStatusIsUsable,
  normalizeApiKeyItem,
  normalizeApiKeySource,
  normalizeImageRoute,
  normalizeModelItems,
  normalizePartialImageCount,
  normalizeResponsesModel,
  normalizeSettingsProviderId,
  readJsonResponse,
  sessionFromAuthResponse
} from './studio/api/gatewayHelpers.js';

export { ensureDesktopWorkspaceToken, getDesktopWorkspaceToken };

const viteEnv = import.meta.env || {};
const domAuthMode = typeof document !== 'undefined'
  ? String(document.querySelector('meta[name="studio-auth-mode"]')?.getAttribute('content') || '').trim().toLowerCase()
  : '';
export const STUDIO_STANDALONE = domAuthMode
  ? domAuthMode === 'standalone'
  : String(viteEnv.VITE_STUDIO_STANDALONE || '').toLowerCase() === 'true';
export const STUDIO_GATEWAY_PROXY = !STUDIO_STANDALONE && (
  domAuthMode
    ? domAuthMode === 'gateway'
    : String(viteEnv.VITE_STUDIO_GATEWAY_PROXY || '').toLowerCase() === 'true'
);
const envBaseUrl = viteEnv.VITE_AI_GATEWAY_BASE_URL || viteEnv.VITE_SUB2API_BASE_URL || '';
const envGatewayBaseUrl = viteEnv.VITE_AI_GATEWAY_MODEL_BASE_URL || viteEnv.VITE_SUB2API_GATEWAY_BASE_URL || '';
const envLoginUrl = viteEnv.VITE_AI_GATEWAY_LOGIN_URL || viteEnv.VITE_SUB2API_LOGIN_URL || '';
const envStudioHistoryBaseUrl = viteEnv.VITE_STUDIO_HISTORY_BASE_URL || '';
const envImageRoute = String(viteEnv.VITE_AI_IMAGE_ROUTE || viteEnv.VITE_SUB2API_IMAGE_ROUTE || 'auto').toLowerCase();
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
  saveWorkspaceToken,
  studioAuthHeaders,
  studioAuthHeadersAsync,
  hasStudioGuestId,
  getStudioGuestId,
  studioGuestHeaders,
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
  studioAuthHeadersAsync,
  studioGuestHeaders
});

export function hasSameOriginGatewaySession() {
  if (!STUDIO_GATEWAY_PROXY || typeof window === 'undefined') return false;
  if (loadSession()?.accessToken) return false;
  try {
    return Boolean(loadSub2ApiSession()?.accessToken);
  } catch {
    return false;
  }
}

export {
  isEmbeddedStudioLaunch,
  loadSession,
  saveSession,
  clearSession,
  loadSelectedKeyId,
  saveSelectedKeyId,
  getLoginUrl,
  getImageUrls,
  saveWorkspaceToken,
  studioWorkspaceToken,
  studioAuthHeaders,
  hasStudioGuestId,
  getStudioGuestId,
  studioGuestHeaders
};

const {
  normalizeApiBaseUrl,
  normalizeGatewayBaseUrl,
  normalizeGeminiGatewayBaseUrl,
  gatewayEndpointUrl,
  normalizeVideoTask,
  getConfiguredBaseUrls
} = createGatewayUrlHelpers({
  envBaseUrl,
  envGatewayBaseUrl,
  envStudioHistoryBaseUrl,
  defaultDevOrigin: defaultDevSub2ApiOrigin,
  loadSession,
  standalone: STUDIO_STANDALONE,
  gatewayProxy: STUDIO_GATEWAY_PROXY
});

export { getConfiguredBaseUrls };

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
async function trySameOriginGatewayExchange() {
  if (!STUDIO_GATEWAY_PROXY || typeof window === 'undefined') return null;
  let sub2Session = null;
  try {
    sub2Session = loadSub2ApiSession();
  } catch {
    return null;
  }
  if (!sub2Session?.accessToken) return null;
  try {
    return await exchangeEmbeddedSession({
      token: sub2Session.accessToken,
      parentOrigin: window.location.origin
    });
  } catch {
    return null;
  }
}

export async function bootstrapEmbeddedSession() {
  if (!STUDIO_STANDALONE && !STUDIO_GATEWAY_PROXY) return null;
  // Share one exchange across React effect restarts; never create two sessions for one click.
  if (authorizedBootstrap) return authorizedBootstrap;
  const authorized = authorizedLaunchParams(window, { requireSameOrigin: STUDIO_GATEWAY_PROXY });
  if (authorized) {
    if (authorized.invalid) {
      if (STUDIO_GATEWAY_PROXY) {
        authorizedBootstrap = trySameOriginGatewayExchange();
        return authorizedBootstrap;
      }
      return null;
    }
    authorizedBootstrap = receiveAuthorizedLaunch(exchangeEmbeddedSession, window, { requireSameOrigin: STUDIO_GATEWAY_PROXY }).catch(async (err) => {
      const fallback = await trySameOriginGatewayExchange();
      if (fallback?.accessToken) return fallback;
      throw err;
    });
    return authorizedBootstrap;
  }
  // Gateway embedding & fullscreen same-origin tabs can exchange the host's same-origin auth_token.
  if (STUDIO_GATEWAY_PROXY) {
    authorizedBootstrap = trySameOriginGatewayExchange();
    return authorizedBootstrap;
  }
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
  clearSession();
  saveSession(session);
  return session;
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
        ? {
          ...(STUDIO_STANDALONE && !this.session?.accessToken && path.startsWith('/prompt/') ? studioGuestHeaders(this.session) : {}),
          ...(await studioAuthHeadersAsync(this.session))
        }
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

  async bootstrapAdmin({ email, username, password, bootstrapToken = '' }) {
    if (!STUDIO_STANDALONE) {
      throw new Error('STANDALONE_BOOTSTRAP_UNSUPPORTED');
    }
    const headers = bootstrapToken ? { 'X-Studio-Bootstrap-Token': String(bootstrapToken).trim() } : {};
    const data = await this.request('/auth/bootstrap', {
      method: 'POST',
      skipAuth: true,
      skipRefresh: true,
      headers,
      body: JSON.stringify({ email, username, password })
    });
    const session = sessionFromAuthResponse(data);
    if (!session.accessToken) throw new Error('STANDALONE_BOOTSTRAP_TOKEN_MISSING');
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
    const guestHeaders = STUDIO_STANDALONE && !this.session?.accessToken && this.providerSettings.apiKeySource === 'manual'
      ? studioGuestHeaders(this.session)
      : {};
    const response = await fetch(`${historyBaseUrl}/studio-api/model-sync`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...guestHeaders,
        ...authHeaders
      },
      body: JSON.stringify(body),
      ...(signal ? { signal } : {})
    });
    const payload = await readJsonResponse(response);
    return normalizeModelItems(payload.models || payload);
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
}

Object.assign(
  AiGatewayClient.prototype,
  adminApiMethods,
  createPromptAssistantMethods({
    standalone: STUDIO_STANDALONE,
    gatewayProxy: STUDIO_GATEWAY_PROXY,
    envPromptOptimizerModel,
    envResponsesModel,
    normalizeGatewayBaseUrl
  }),
  createImageGatewayMethods({
    standalone: STUDIO_STANDALONE,
    envResponsesModel,
    envResponsesPartialImages,
    gatewayEndpointUrl,
    normalizeGeminiGatewayBaseUrl
  }),
  createVideoGatewayMethods({
    standalone: STUDIO_STANDALONE,
    normalizeGatewayBaseUrl,
    gatewayEndpointUrl,
    normalizeVideoTask
  })
);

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
  studioGuestHeaders,
  cachedStudioAssetBlob
});
