import { authorizedLaunchParams } from '../auth/authorizedLaunch.js';

export const SESSION_KEY = 'sub2api-studio:session:v1';
export const STANDALONE_SESSION_KEY = 'image-agent-studio:session:v1';
export const SELECTED_KEY_ID = 'sub2api-studio:selected-key-id:v1';
export const PROVIDER_SETTINGS_KEY = 'image-sub2api-studio:provider-settings:v1';
export const LEGACY_PROVIDER_SETTINGS_KEY = 'ohlaoo-studio:provider-settings:v1';
export const MANUAL_PROVIDER_SECRET_KEY = 'image-sub2api-studio:manual-provider-secret:v1';
export const STUDIO_WORKSPACE_TOKEN_KEY = 'ai-image-workbench:workspace-token:v1';
export const STUDIO_GUEST_ID_KEY = 'image-agent-studio:guest-id:v1';
export const GATEWAY_SESSION_KEY = 'image-agent-studio:gateway-session:v1';

const SUB2API_TOKEN_KEY = 'auth_token';
const SUB2API_REFRESH_TOKEN_KEY = 'refresh_token';
const SUB2API_USER_KEY = 'auth_user';
const SUB2API_EXPIRES_AT_KEY = 'token_expires_at';

let cachedDesktopWorkspaceToken = '';
let desktopTokenPromise = null;
let fallbackGuestId = '';

const GUEST_ID_PATTERN = /^guest-[A-Za-z0-9_-]{12,64}$/;

export function trimTrailingSlash(value) {
  return String(value || '').replace(/\/+$/, '');
}

export async function ensureDesktopWorkspaceToken() {
  if (cachedDesktopWorkspaceToken) return cachedDesktopWorkspaceToken;
  if (typeof window === 'undefined' || typeof window.studioDesktop?.getWorkspaceToken !== 'function') {
    return '';
  }
  if (!desktopTokenPromise) {
    desktopTokenPromise = Promise.resolve(window.studioDesktop.getWorkspaceToken())
      .then((res) => {
        const token = res?.ok && typeof res?.token === 'string' ? res.token.trim() : '';
        if (token) cachedDesktopWorkspaceToken = token;
        return token;
      })
      .catch(() => '')
      .finally(() => {
        desktopTokenPromise = null;
      });
  }
  return desktopTokenPromise;
}

export function getDesktopWorkspaceToken() {
  return cachedDesktopWorkspaceToken;
}

export function createAuthStorage({
  standalone = false,
  gatewayProxy = false,
  baseUrl = '',
  envBaseUrl = '',
  envLoginUrl = '',
  defaultDevOrigin = () => ''
} = {}) {
  function readJsonStorage(key) {
    try {
      return JSON.parse(localStorage.getItem(key) || 'null');
    } catch {
      return null;
    }
  }

  function persistUrlTokens() {
    const params = new URLSearchParams(window.location.search);
    const hash = window.location.hash.startsWith('#') ? window.location.hash.slice(1) : window.location.hash;
    const hashParams = new URLSearchParams(hash);
    const accessToken = params.get('access_token') || params.get('token') || hashParams.get('access_token') || hashParams.get('token');
    if (!accessToken) return false;

    const refreshToken = params.get('refresh_token') || hashParams.get('refresh_token') || '';
    const expiresIn = Number(params.get('expires_in') || hashParams.get('expires_in') || 0);
    const redirect = params.get('redirect') || hashParams.get('redirect') || '';

    localStorage.setItem(SUB2API_TOKEN_KEY, accessToken);
    if (refreshToken) localStorage.setItem(SUB2API_REFRESH_TOKEN_KEY, refreshToken);
    if (Number.isFinite(expiresIn) && expiresIn > 0) {
      localStorage.setItem(SUB2API_EXPIRES_AT_KEY, String(Date.now() + expiresIn * 1000));
    }

    const nextUrl = redirect && redirect.startsWith('/')
      ? redirect
      : `${window.location.pathname}${window.location.search ? window.location.search.replace(/[?&](access_token|token|refresh_token|expires_in|token_type|user_id|ui_mode|src_host|src_url|redirect)=[^&]*/g, '').replace(/^&/, '?') : ''}`;
    window.history.replaceState(null, '', nextUrl || window.location.pathname);
    return true;
  }

  function embeddedLaunchParams() {
    const params = new URLSearchParams(window.location.search);
    if (params.get('ui_mode') !== 'embedded') return null;
    const token = params.get('token') || params.get('access_token') || '';
    if (!token) return null;
    return {
      token,
      parentOrigin: params.get('src_host') || ''
    };
  }

  function clearEmbeddedLaunchParams() {
    const next = new URL(window.location.href);
    for (const key of ['token', 'access_token', 'user_id', 'ui_mode', 'src_host', 'src_url']) {
      next.searchParams.delete(key);
    }
    window.history.replaceState(null, '', `${next.pathname}${next.search}${next.hash}`);
  }

  function isEmbeddedStudioLaunch() {
    const authorized = authorizedLaunchParams(window, { requireSameOrigin: gatewayProxy });
    if (authorized) return !authorized.invalid;
    return !gatewayProxy && Boolean(embeddedLaunchParams());
  }

  function loadSub2ApiSession() {
    persistUrlTokens();
    const accessToken = localStorage.getItem(SUB2API_TOKEN_KEY);
    if (!accessToken) return null;

    return {
      accessToken,
      refreshToken: localStorage.getItem(SUB2API_REFRESH_TOKEN_KEY) || '',
      expiresAt: Number(localStorage.getItem(SUB2API_EXPIRES_AT_KEY) || 0),
      user: readJsonStorage(SUB2API_USER_KEY)
    };
  }

  function authHeadersFromSession(session) {
    return session?.accessToken
      ? {
        Authorization: `Bearer ${session.accessToken}`,
        ...(session.gatewayType === 'newapi' && session.credentialMode === 'account' && session.user?.id
          ? { 'New-Api-User': String(session.user.id) }
          : {})
      }
      : {};
  }

  function saveWorkspaceToken(token) {
    const clean = String(token || '').trim();
    if (!clean) return;
    try {
      localStorage.setItem(STUDIO_WORKSPACE_TOKEN_KEY, clean);
    } catch {
      // Ignore storage quota / privacy mode errors cleanly.
    }
  }

  function studioWorkspaceToken() {
    if (standalone) return '';
    if (cachedDesktopWorkspaceToken) return cachedDesktopWorkspaceToken;
    try {
      const hashText = String(window.location.hash || '');
      if (hashText.includes('workspace_token=')) {
        const hashParams = new URLSearchParams(hashText.replace(/^#/, ''));
        if (hashParams.has('workspace_token')) {
          const hashToken = String(hashParams.get('workspace_token') || '').trim();
          if (hashToken) {
            saveWorkspaceToken(hashToken);
          }
          hashParams.delete('workspace_token');
          const nextHash = hashParams.toString();
          window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${nextHash ? `#${nextHash}` : ''}`);
        }
      }
      let token = localStorage.getItem(STUDIO_WORKSPACE_TOKEN_KEY);
      if (!token) {
        const random = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
        token = `local-${random}`;
        localStorage.setItem(STUDIO_WORKSPACE_TOKEN_KEY, token);
      }
      return token;
    } catch {
      return 'local-browser';
    }
  }

  function studioAuthHeaders(session) {
    if (session?.accessToken) return authHeadersFromSession(session);
    if (standalone) return {};
    return { Authorization: `Bearer ${studioWorkspaceToken()}` };
  }

  function hasStudioGuestId() {
    if (!standalone) return false;
    try {
      const existing = String(sessionStorage.getItem(STUDIO_GUEST_ID_KEY) || '').trim();
      return GUEST_ID_PATTERN.test(existing);
    } catch {
      return GUEST_ID_PATTERN.test(fallbackGuestId);
    }
  }

  function getStudioGuestId() {
    if (!standalone) return '';
    try {
      const existing = String(sessionStorage.getItem(STUDIO_GUEST_ID_KEY) || '').trim();
      if (GUEST_ID_PATTERN.test(existing)) return existing;
      const random = (globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`)
        .replace(/[^A-Za-z0-9_-]/g, '');
      const next = `guest-${random}`.slice(0, 48);
      sessionStorage.setItem(STUDIO_GUEST_ID_KEY, next);
      fallbackGuestId = next;
      return next;
    } catch {
      if (!GUEST_ID_PATTERN.test(fallbackGuestId)) {
        const random = `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`.replace(/[^A-Za-z0-9_-]/g, '');
        fallbackGuestId = `guest-${random}`.slice(0, 48);
      }
      return fallbackGuestId;
    }
  }

  function studioGuestHeaders(session) {
    if (!standalone || session?.accessToken) return {};
    const guestId = getStudioGuestId();
    return guestId ? { 'X-Studio-Guest-Id': guestId } : {};
  }

  async function studioAuthHeadersAsync(session) {
    if (session?.accessToken) return authHeadersFromSession(session);
    if (standalone) return {};
    const desktopToken = await ensureDesktopWorkspaceToken();
    return { Authorization: `Bearer ${desktopToken || studioWorkspaceToken()}` };
  }

  function loadSession() {
    if (gatewayProxy) {
      try {
        const session = JSON.parse(sessionStorage.getItem(GATEWAY_SESSION_KEY) || 'null');
        return session?.accessToken ? session : null;
      } catch {
        return null;
      }
    }
    if (standalone) {
      try {
        const parsed = JSON.parse(localStorage.getItem(STANDALONE_SESSION_KEY) || 'null');
        return parsed?.accessToken ? parsed : null;
      } catch {
        return null;
      }
    }
    try {
      const sub2ApiSession = loadSub2ApiSession();
      if (sub2ApiSession?.accessToken) return sub2ApiSession;
      const parsed = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
      return parsed?.accessToken ? parsed : null;
    } catch {
      return loadSub2ApiSession();
    }
  }

  function saveSession(session) {
    if (gatewayProxy) {
      sessionStorage.setItem(GATEWAY_SESSION_KEY, JSON.stringify(session));
      return;
    }
    if (standalone) {
      localStorage.setItem(STANDALONE_SESSION_KEY, JSON.stringify(session));
      return;
    }
    localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    if (session.accessToken) localStorage.setItem(SUB2API_TOKEN_KEY, session.accessToken);
    if (session.refreshToken) localStorage.setItem(SUB2API_REFRESH_TOKEN_KEY, session.refreshToken);
    if (session.expiresAt) localStorage.setItem(SUB2API_EXPIRES_AT_KEY, String(session.expiresAt));
    if (session.user) localStorage.setItem(SUB2API_USER_KEY, JSON.stringify(session.user));
  }

  function clearSession() {
    if (gatewayProxy) {
      sessionStorage.removeItem(GATEWAY_SESSION_KEY);
      localStorage.removeItem(SELECTED_KEY_ID);
      return;
    }
    if (standalone) {
      localStorage.removeItem(STANDALONE_SESSION_KEY);
      localStorage.removeItem(SELECTED_KEY_ID);
      return;
    }
    localStorage.removeItem(SESSION_KEY);
    localStorage.removeItem(SELECTED_KEY_ID);
    localStorage.removeItem(SUB2API_TOKEN_KEY);
    localStorage.removeItem(SUB2API_REFRESH_TOKEN_KEY);
    localStorage.removeItem(SUB2API_USER_KEY);
    localStorage.removeItem(SUB2API_EXPIRES_AT_KEY);
    localStorage.removeItem('sub2api-studio:api-base-url:v1');
    localStorage.removeItem('sub2api-studio:gateway-base-url:v1');
  }

  function loadSelectedKeyId() {
    if (standalone) return null;
    const value = localStorage.getItem(SELECTED_KEY_ID);
    return value ? Number(value) : null;
  }

  function saveSelectedKeyId(keyId) {
    if (standalone) return;
    if (keyId) localStorage.setItem(SELECTED_KEY_ID, String(keyId));
    else localStorage.removeItem(SELECTED_KEY_ID);
  }

  function getLoginUrl({ redirect = '', reason = '' } = {}) {
    if (standalone || gatewayProxy || reason === 'workspace_token') {
      const currentPath = String(window.location.pathname || '');
      const inferredBase = currentPath === '/studio' || currentPath.startsWith('/studio/')
        ? '/studio/'
        : '/';
      const configuredBase = String(baseUrl || '').trim();
      const targetBase = configuredBase && configuredBase !== '/' ? configuredBase : inferredBase;
      const appBase = new URL(targetBase.endsWith('/') ? targetBase : `${targetBase}/`, window.location.origin);
      const loginUrl = new URL('login.html', appBase);
      if (redirect) {
        const resolved = new URL(redirect, appBase);
        if (resolved.origin === window.location.origin) {
          loginUrl.searchParams.set('redirect', `${resolved.pathname}${resolved.search}${resolved.hash}`);
        } else {
          loginUrl.searchParams.set('redirect', `${appBase.pathname}studio.html`);
        }
      } else {
        const safeUrl = new URL(window.location.href);
        for (const key of ['token', 'access_token', 'refresh_token', 'user_id', 'ui_mode', 'src_host', 'src_url']) {
          safeUrl.searchParams.delete(key);
        }
        loginUrl.searchParams.set('redirect', `${safeUrl.pathname}${safeUrl.search}${safeUrl.hash}`);
      }
      if (reason) loginUrl.searchParams.set('reason', reason);
      return loginUrl.toString();
    }
    const loginBase = envLoginUrl || `${trimTrailingSlash(envBaseUrl || defaultDevOrigin() || window.location.origin)}/login`;
    const loginUrl = new URL(loginBase, window.location.origin);
    const localRedirect = `${window.location.pathname}${window.location.search || ''}${window.location.hash || ''}`;
    if (!loginUrl.searchParams.has('redirect')) {
      loginUrl.searchParams.set('redirect', localRedirect);
    }
    return loginUrl.toString();
  }

  function readManualProviderSecret() {
    try {
      return sessionStorage.getItem(MANUAL_PROVIDER_SECRET_KEY) || '';
    } catch {
      return '';
    }
  }

  function writeManualProviderSecret(value) {
    try {
      const secret = String(value || '');
      if (secret) sessionStorage.setItem(MANUAL_PROVIDER_SECRET_KEY, secret);
      else sessionStorage.removeItem(MANUAL_PROVIDER_SECRET_KEY);
    } catch {
      // Session-only manual secrets are a convenience, not required for boot.
    }
  }

  return {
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
  };
}
