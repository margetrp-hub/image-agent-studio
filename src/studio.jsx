// Image Agent Studio — Author: ohlao
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { KeyRound } from 'lucide-react';
import './studio.css';
import './styles/studio.polish-legacy.css';
import './styles/studio.canvas-workspace.css';
import './styles/studio.composer-workspace.css';
import './styles/studio.composer-shell.css';
import './styles/studio.queue-progress.css';
import './styles/studio.composer-layout.css';
import './styles/studio.reference-panel.css';
import './styles/studio.composer-conversation.css';
import './styles/studio.interactions.css';
import './styles/studio.final-state.css';
import './styles/studio.composer-final.css';
import './styles/studio.imageforge-polish.css';
import './styles/studio.composer-codex.css';
import './styles/studio.workstation-shell.css';
import './styles/studio.embedded.css';
import './styles/studio.composer-state-polish.css';
import './styles/studio.apple-refinement.css';
import './styles/studio.single-flow.css';
import './styles/studio.typography.css';
import {
  clearSession,
  getLoginUrl,
  hasSameOriginGatewaySession,
  isEmbeddedStudioLaunch,
  loadSession,
  STUDIO_GATEWAY_PROXY,
  STUDIO_STANDALONE
} from './aiGatewayClient';
import { WORKSPACES } from './studio/util/studioHelpers.js';
import { CreationDesk } from './studio/components/CreationDesk.jsx';
import { buildCreationDeskProps, buildGalleryWorkspaceProps } from './studio/state/deskPropsContract.js';
import { StudioAppModals } from './studio/components/StudioModalHost.jsx';
import { createTranslator, loadStudioLanguage, nextLanguage, saveStudioLanguage, SUPPORTED_LANGUAGES } from './studio/i18n.js';
import { LeftRail } from './studio/components/leftRail.jsx';
import { apiKeyDisplay, providerLabel } from './studio/util/providerSettings.js';
import {
  loadAppearance,
  loadTheme,
  normalizeAppearance,
  resetAppearanceStorage,
  saveAppearance,
  saveTheme
} from './studio/storage/themeStorage.js';
import { Topbar } from './studio/components/topbar.jsx';
import { StudioToastBridge } from './studio/components/StudioToastBridge.jsx';
import { StudioErrorBoundary } from './studio/components/StudioErrorBoundary.jsx';
import { pushStudioToast } from './studio/util/toastBus.js';
import { createScrollRestoration } from './studio/util/uxPrimitives.js';
import { loadFirstRunState } from './studio/util/firstRun.js';
import {
  clearCurrentSessionCache,
  FALLBACK_VIDEO_INSPIRATIONS,
  loadActiveCurrentSession,
  loadCurrentSession,
  PROMPT_PRESETS
} from './studio/runtime/studioShared.js';
import { useStudioAuthAndProviders } from './studio/hooks/useStudioAuthAndProviders.js';
import { useStudioLibraryAndHistory } from './studio/hooks/useStudioLibraryAndHistory.js';

const GalleryWorkspacePanel = React.lazy(() => import('./studio/components/galleryWorkspace.jsx').then((module) => ({
  default: module.GalleryWorkspacePanel
})));

const BASE_PATH = import.meta.env.BASE_URL || '/';
const STUDIO_BACK_URL = import.meta.env.VITE_STUDIO_BACK_URL || '/';
const STUDIO_ADMIN_URL = new URL('admin.html', new URL(BASE_PATH, window.location.origin)).pathname;
const LIBRARY_AUTH_REQUIRED = String(import.meta.env.VITE_STUDIO_LIBRARY_AUTH_REQUIRED || '').toLowerCase() === 'true';

function canUseClientGenerationFallback() {
  return Boolean(import.meta.env.DEV && !STUDIO_STANDALONE && !STUDIO_GATEWAY_PROXY);
}

const isStudioEmbedded = typeof window !== 'undefined' && window.self !== window.top;
if (isStudioEmbedded && typeof document !== 'undefined') {
  document.documentElement.dataset.studioEmbedded = '1';
}

function applyHostStudioTokens(tokens) {
  if (typeof document === 'undefined' || !tokens || typeof tokens !== 'object') return;
  const root = document.documentElement;
  for (const [key, value] of Object.entries(tokens)) {
    if ((key.startsWith('--studio-') || key.startsWith('--ias-')) && typeof value === 'string' && value.length <= 220) {
      root.style.setProperty(key, value);
    }
  }
}

function syncInitialHostThemeFromParent() {
  if (!isStudioEmbedded || typeof window === 'undefined') return null;
  try {
    const pDoc = window.parent.document.documentElement;
    const scheme = pDoc.getAttribute('data-theme') === 'dark' || pDoc.classList.contains('dark') ? 'dark' : 'light';
    const cs = window.parent.getComputedStyle(pDoc);
    const pick = (name) => cs.getPropertyValue(name).trim();
    const bg = pick('--canvas');
    const surface = pick('--surface');
    const soft = pick('--surface-soft');
    const border = pick('--border');
    const text = pick('--text');
    const muted = pick('--muted');
    const accent = pick('--accent');
    const onAccent = pick('--on-accent');
    const accentSoft = pick('--accent-soft');
    const radiusPanel = pick('--radius-panel');
    const radiusCtrl = pick('--radius-control');
    const fontSans = pick('--font-sans');
    const tokens = {};
    if (bg) { tokens['--studio-bg'] = bg; tokens['--ias-bg'] = bg; tokens['--studio-stage-bg'] = bg; }
    if (surface) {
      tokens['--studio-surface'] = surface;
      tokens['--studio-surface-strong'] = surface;
      tokens['--ias-surface'] = surface;
    }
    if (soft) { tokens['--studio-surface-soft'] = soft; tokens['--studio-surface-hover'] = soft; }
    if (border) { tokens['--studio-border'] = border; tokens['--studio-border-strong'] = border; tokens['--ias-line'] = border; }
    if (text) { tokens['--studio-text'] = text; tokens['--studio-text-strong'] = text; tokens['--ias-ink'] = text; }
    if (muted) { tokens['--studio-muted'] = muted; tokens['--ias-copy'] = muted; }
    if (accent) {
      tokens['--studio-primary'] = accent;
      tokens['--studio-primary-strong'] = accent;
      tokens['--studio-cta-bg'] = accent;
      tokens['--studio-cta-hover'] = accent;
      tokens['--studio-accent'] = accent;
      tokens['--studio-info'] = accent;
      tokens['--ias-accent'] = accent;
    }
    if (onAccent) tokens['--studio-on-primary'] = onAccent;
    if (accentSoft) tokens['--studio-accent-soft'] = accentSoft;
    if (radiusPanel) tokens['--studio-radius-panel'] = radiusPanel;
    if (radiusCtrl) tokens['--studio-radius-control'] = radiusCtrl;
    if (fontSans) tokens['--studio-font-sans'] = fontSans;
    applyHostStudioTokens(tokens);
    const design = pDoc.getAttribute('data-ui-design');
    const pack = pDoc.getAttribute('data-ui-pack');
    const palette = pDoc.getAttribute('data-palette');
    if (design) document.documentElement.dataset.uiDesign = design;
    if (pack) document.documentElement.dataset.uiPack = pack;
    if (palette) {
      document.documentElement.dataset.palette = palette;
      document.documentElement.dataset.uiPalette = palette;
    }
    return scheme;
  } catch {
    return null;
  }
}

const initialParentTheme = syncInitialHostThemeFromParent();

// A host-authorized entry must not hydrate a different, previously stored account.
// Clear only the old login, before any client or mount effect can read it; history stays intact.
const explicitEmbeddedAuth = (STUDIO_STANDALONE || STUDIO_GATEWAY_PROXY) && isEmbeddedStudioLaunch();
const sameOriginAutoAuth = !explicitEmbeddedAuth && hasSameOriginGatewaySession();
const authorizingStudioEntry = explicitEmbeddedAuth || sameOriginAutoAuth;
if (explicitEmbeddedAuth) clearSession();

function StudioApp() {
  const authorizingOnEntry = authorizingStudioEntry;
  const initialSession = useMemo(() => (authorizingOnEntry ? null : loadSession()), [authorizingOnEntry]);
  const initialCurrentSession = useMemo(() => (
    authorizingOnEntry ? null : (initialSession?.accessToken ? loadActiveCurrentSession() : loadCurrentSession())
  ), [initialSession?.accessToken, authorizingOnEntry]);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsIntent, setSettingsIntent] = useState('library');
  const handleOpenSettings = (intent) => {
    setSettingsIntent(typeof intent === 'string' ? intent : 'library');
    setSettingsOpen(true);
  };
  const [billingOpen, setBillingOpen] = useState(false);
  const [inspirationUploadOpen, setInspirationUploadOpen] = useState(false);
  const [inspirationUploadDraft, setInspirationUploadDraft] = useState(null);
  const [language, setLanguage] = useState(() => loadStudioLanguage());
  const t = useMemo(() => createTranslator(language), [language]);
  const [theme, setTheme] = useState(() => initialParentTheme || loadTheme());
  const [appearance, setAppearance] = useState(() => loadAppearance());
  const [railCollapsed, setRailCollapsed] = useState(false);
  const [mobileRailOpen, setMobileRailOpen] = useState(false);
  const [activeWorkspace, setActiveWorkspace] = useState(() => {
    const hashMatch = typeof window !== 'undefined' ? window.location.hash.match(/workspace=(image|video|inspiration|history)/) : null;
    if (hashMatch) return hashMatch[1];
    return initialCurrentSession?.mode === 'video' ? 'video' : 'image';
  });
  const scrollRestorationRef = useRef(null);
  if (!scrollRestorationRef.current) {
    scrollRestorationRef.current = createScrollRestoration({ storageKey: 'image-sub2api-studio:scroll:v1' });
  }
  const prevWorkspaceRef = useRef(activeWorkspace);
  useEffect(() => {
    const prev = prevWorkspaceRef.current;
    const scroller = document.querySelector('.galleryWorkspace') || document.querySelector('.studioWorkspaceShell') || window;
    if (prev && prev !== activeWorkspace) {
      scrollRestorationRef.current.save(prev, scroller);
    }
    prevWorkspaceRef.current = activeWorkspace;
    const nextScroller = document.querySelector('.galleryWorkspace') || window;
    scrollRestorationRef.current.restore(activeWorkspace, nextScroller);
    if (typeof window !== 'undefined' && !window.location.search.includes('code=')) {
      const nextHash = `#workspace=${activeWorkspace}`;
      if (window.location.hash !== nextHash && (!window.location.hash || window.location.hash.startsWith('#workspace='))) {
        window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}${nextHash}`);
      }
    }
  }, [activeWorkspace]);
  const [canvasFocusSignal, setCanvasFocusSignal] = useState(0);

  const localRuntimeDetected = !STUDIO_STANDALONE && !STUDIO_GATEWAY_PROXY && typeof document !== 'undefined' && (
    document.querySelector('meta[name="studio-auth-mode"]')?.getAttribute('content') === 'local'
    || Boolean(window?.studioDesktop)
    || import.meta.env.VITE_DEV_LOCAL_RUNTIME === 'true'
  );

  const resetLibraryRef = useRef(null);
  const auth = useStudioAuthAndProviders({
    authorizingOnEntry,
    initialSession,
    localRuntimeDetected,
    settingsOpen,
    setSettingsOpen,
    setActiveWorkspace,
    onResetLibraryForLogout: () => resetLibraryRef.current?.(),
    t
  });

  const lib = useStudioLibraryAndHistory({
    initialCurrentSession,
    session: auth.session,
    profile: auth.profile,
    activeWorkspace,
    setActiveWorkspace,
    setSettingsOpen,
    setCreditsEnabled: auth.setCreditsEnabled,
    setBootError: auth.setBootError,
    handleRequireLogin: auth.handleRequireLogin,
    setInspirationUploadOpen,
    setInspirationUploadDraft,
    STUDIO_STANDALONE,
    t
  });
  resetLibraryRef.current = lib.resetLibraryForLogout;

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme;
    root.dataset.iasTheme = theme;
    root.dataset.studioSkin = 'glisse';
    root.style.colorScheme = theme;
    if (!isStudioEmbedded) {
      root.dataset.uiDesign = appearance.design;
      root.dataset.uiPalette = appearance.palette;
      root.dataset.uiFont = appearance.font;
      root.dataset.uiDensity = appearance.density;
      root.style.setProperty('--studio-font-scale', String((appearance.fontSize || 15) / 15));
      saveTheme(theme);
      saveAppearance(appearance);
    }
  }, [theme, appearance]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    if (window.self !== window.top) {
      document.documentElement.dataset.studioEmbedded = '1';
    }
    const onHostTheme = (event) => {
      if (event.origin !== window.location.origin) return;
      const data = event.data;
      if (!data || (data.type !== 'ohlao:theme-sync' && data.type !== 'ohlao:theme')) return;
      const nextScheme = data.scheme === 'dark' || data.theme === 'dark'
        ? 'dark'
        : (data.scheme === 'light' || data.theme === 'light' ? 'light' : null);
      if (nextScheme) setTheme(nextScheme);
      const root = document.documentElement;
      if (data.palette) {
        root.dataset.palette = data.palette;
        root.dataset.uiPalette = data.palette;
      }
      if (data.design) root.dataset.uiDesign = data.design;
      if (data.pack) root.dataset.uiPack = data.pack;
      else if ('pack' in data) delete root.dataset.uiPack;
      if (data.uiTheme) root.dataset.uiTheme = data.uiTheme;
      if (data.decoration) root.dataset.decoration = data.decoration;
      if (data.font) root.dataset.font = data.font;
      if (data.fontSize) root.style.fontSize = data.fontSize;
      if (data.tokens) applyHostStudioTokens(data.tokens);
      if (typeof data.locale === 'string' && data.locale) {
        setLanguage(data.locale.toLowerCase().startsWith('en') ? 'en' : 'zh-CN');
      }
    };
    window.addEventListener('message', onHostTheme);
    return () => window.removeEventListener('message', onHostTheme);
  }, []);

  useEffect(() => {
    document.documentElement.lang = language;
    document.title = t('app.title', '创作工作台');
    saveStudioLanguage(language);
  }, [language, t]);

  const isLibraryLocked = LIBRARY_AUTH_REQUIRED && !auth.session?.accessToken;
  const workspaceIsDesk = activeWorkspace === 'image' || activeWorkspace === 'video';
  const handleThemeToggle = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    pushStudioToast({
      title: next === 'dark' ? t('toast.themeDark', '已切换至深色主题') : t('toast.themeLight', '已切换至浅色主题'),
      variant: 'info',
      durationMs: 2800
    });
  };
  const handleAppearanceChange = (patch = {}) => {
    if (patch.mode === 'light' || patch.mode === 'dark') {
      setTheme(patch.mode);
    }
    const { mode: _ignoredMode, ...rest } = patch;
    if (Object.keys(rest).length) {
      setAppearance((current) => normalizeAppearance({ ...current, ...rest }));
    }
  };
  const handleAppearanceReset = () => {
    setTheme('light');
    setAppearance(resetAppearanceStorage());
  };

  if (!STUDIO_GATEWAY_PROXY && auth.bootError && lib.libraryRequested && !lib.siteData) {
    return <main className="studioError">{t('errors.loadFailedPrefix', '加载失败：')}{auth.bootError}</main>;
  }

  if ((STUDIO_GATEWAY_PROXY && !auth.session?.accessToken) || (STUDIO_STANDALONE && !auth.session?.accessToken && auth.embeddedAuthStatus === 'pending')) {
    if (isStudioEmbedded && auth.bootError) {
      return (
        <main className="studioError">
          <span>{t('auth.gatewayReconnectNotice', '登录状态尚未同步，请点击右上角刷新重试。')}</span>
        </main>
      );
    }
    return (
      <main className="studioError">
        {authorizingOnEntry
          ? t('auth.syncingSession', '正在同步账号会话...')
          : t('auth.redirectingToLogin', '正在前往登录...')}
      </main>
    );
  }

  const creationDeskProps = buildCreationDeskProps({
    sessionState: {
      sessionId: lib.deskSessionId,
      activeWorkspace,
      remoteSession: lib.remoteSession,
      remoteSessionReady: lib.remoteSessionReady,
      persistenceKey: lib.persistenceKey,
      sessionSnapshot: lib.currentSessionSnapshot,
      promptPresets: lib.siteData?.promptPresets || PROMPT_PRESETS,
      focusSignal: canvasFocusSignal,
      theme,
      appearance,
      language,
      currentLanguage: SUPPORTED_LANGUAGES.find((item) => item.value === language) || SUPPORTED_LANGUAGES[0],
      t
    },
    libraryState: {
      selectedCase: lib.selectedCase,
      selectedHistory: lib.selectedHistory,
      appendTemplateRequest: lib.appendTemplateRequest
    },
    providerState: {
      apiKey: auth.apiKey,
      client: auth.client,
      assistantClient: auth.assistantClient,
      assistantProviderSettings: auth.assistantProviderSettings,
      assistantRoute: auth.assistantRoute,
      providerSettings: auth.providerSettings,
      providerProfiles: auth.workspaceProviderProfiles,
      activeProviderProfileId: auth.workspaceProviderId,
      modelOptions: auth.modelOptions,
      modelsStatus: auth.modelsStatus,
      usageSummary: auth.usageSummary,
      isAuthenticated: Boolean(auth.session?.accessToken),
      canClientGenerationFallback: canUseClientGenerationFallback()
    },
    onboardingState: {
      firstRunRequest: auth.firstRunRequest
    },
    deskActions: {
      onResolveCase: lib.resolveLibraryCase,
      onProviderChange: auth.handleProviderChange,
      onSelectProvider: auth.handleSelectProvider,
      onRequireLogin: auth.handleRequireLogin,
      onOpenSettings: handleOpenSettings,
      onSyncModels: auth.syncProviderModels,
      onOpenMissingConnection: () => {
        if (!['completed', 'dismissed'].includes(loadFirstRunState())) auth.handleOpenFirstRun();
        else setSettingsOpen(true);
      },
      onProfileRefresh: auth.refreshProfile,
      onHistoryAdd: lib.handleHistoryAdd,
      onSessionSnapshot: lib.handleSessionSnapshot,
      onAppendTemplateConsumed: (requestId) => {
        lib.setAppendTemplateRequest((current) => (current?.id === requestId ? null : current));
      },
      onOpenWorkspace: (workspace) => lib.handleWorkspaceChange(workspace, { preserveHistory: true }),
      onFirstRunRequestConsumed: (requestId) => auth.setFirstRunRequest((current) => (current?.id === requestId ? null : current)),
      onShareResult: lib.handleOpenCommunityShare,
      onOpenMobileRail: () => setMobileRailOpen(true),
      onAppearanceChange: handleAppearanceChange,
      onAppearanceReset: handleAppearanceReset,
      onThemeToggle: handleThemeToggle,
      onLanguageToggle: () => setLanguage((current) => nextLanguage(current)),
      onOpenFirstRun: auth.handleOpenFirstRun,
      onAssistantConfigChange: auth.handleAssistantConfigChange
    }
  });

  const buildGalleryBundle = (type, overrides = {}) => buildGalleryWorkspaceProps({
    viewState: {
      type,
      query: lib.query,
      category: lib.category,
      showFavoritesOnly: lib.showFavoritesOnly,
      loading: !lib.siteData,
      theme,
      appearance,
      currentLanguage: SUPPORTED_LANGUAGES.find((item) => item.value === language) || SUPPORTED_LANGUAGES[0]
    },
    catalogState: {
      cases: lib.visibleCases,
      categoryGroups: lib.categoryGroups,
      selected: lib.selectedCase,
      totalCaseCount: lib.siteData?.cases?.length || 0,
      videoInspirations: lib.siteData?.videoInspirations || FALLBACK_VIDEO_INSPIRATIONS,
      favoriteTemplates: lib.favoriteTemplates,
      licenseNotice: lib.siteData?.license
    },
    historyState: {
      historyItems: lib.filteredHistoryItems,
      historyStatus: lib.historyStatus,
      historyHasMore: lib.historyNextOffset !== null,
      historyLoadingMore: lib.historyLoadingMore,
      selectedHistoryId: lib.selectedHistory?.id
    },
    galleryActions: {
      onSelect: lib.handleSelectCase,
      setQuery: lib.setQuery,
      setCategory: lib.setCategory,
      onSelectHistory: overrides.onSelectHistory || lib.handleSelectHistory,
      onDeleteHistory: lib.handleDeleteHistory,
      onClearHistory: lib.handleClearHistory,
      onLoadMoreHistory: lib.handleLoadMoreHistory,
      onToggleFavoritesOnly: () => lib.setShowFavoritesOnly((value) => !value),
      onToggleTemplateFavorite: lib.handleToggleTemplateFavorite,
      onReactTemplate: lib.handleReactTemplate,
      onResolveCase: lib.resolveLibraryCase,
      onAppendTemplate: lib.handleAppendTemplate,
      onOpenUpload: () => lib.handleOpenCommunityShare(null),
      onShareResult: lib.handleOpenCommunityShare,
      onOpenWorkspace: (workspace) => lib.handleWorkspaceChange(workspace, { preserveHistory: true }),
      onCloseHistoryDetail: overrides.onCloseHistoryDetail,
      onOpenMobileRail: () => setMobileRailOpen(true),
      onAppearanceChange: handleAppearanceChange,
      onAppearanceReset: handleAppearanceReset,
      onThemeToggle: handleThemeToggle,
      onLanguageToggle: () => setLanguage((current) => nextLanguage(current)),
      onOpenFirstRun: auth.handleOpenFirstRun
    },
    t
  });
  const inspirationGalleryProps = buildGalleryBundle('inspiration');
  const historyGalleryProps = buildGalleryBundle('history', {
    onSelectHistory: (item) => lib.handleSelectHistory(item, { openWorkspace: false }),
    onCloseHistoryDetail: () => lib.setSelectedHistory(null)
  });

  return (
    <main>
      {STUDIO_GATEWAY_PROXY && auth.bootError ? (
        <div className="libraryLockNotice" role="alert">
          <span>{auth.bootError.startsWith('GATEWAY_') ? t('auth.gatewayReconnectNotice', '网关连接失效或暂时不可用，请检查凭据后重新连接。') : auth.bootError}</span>
          {auth.session?.gatewaySiteUrl ? <a href={auth.session.gatewaySiteUrl} target="_blank" rel="noopener noreferrer">{t('auth.openGateway', '打开网关')}</a> : null}
          <button type="button" onClick={() => { window.location.href = getLoginUrl(); }}>{t('auth.reconnect', '重新连接')}</button>
        </div>
      ) : null}
      {isLibraryLocked ? (
        <div className="libraryLockNotice">
          <KeyRound size={15} />
          <span>{t('lock.protected', '受保护素材登录后加载，公开模板可继续使用。')}</span>
          <button type="button" onClick={auth.handleRequireLogin}>{t('topbar.login', '登录')}</button>
        </div>
      ) : null}
      <Topbar
        profile={auth.profile}
        apiKey={auth.apiKey}
        providerSettings={auth.providerSettings}
        isAuthenticated={Boolean(auth.session?.accessToken)}
        activeWorkspace={activeWorkspace}
        onWorkspaceChange={lib.handleWorkspaceChange}
        t={t}
        theme={theme}
        appearance={appearance}
        onAppearanceChange={handleAppearanceChange}
        onAppearanceReset={handleAppearanceReset}
        onLogin={auth.handleRequireLogin}
        onLogout={auth.handleLogout}
        onOpenSettings={() => handleOpenSettings('library')}
        onThemeToggle={handleThemeToggle}
        workspaces={WORKSPACES}
        studioBackUrl={STUDIO_BACK_URL}
        imageGenerationRouteLabel={t('statusMessages.autoRoute', '自动选择')}
        embedded={isStudioEmbedded}
      />
      <div className={`studioLayout ${railCollapsed ? 'railCollapsed' : ''}`}>
        <LeftRail
          workspaceState={{
            activeWorkspace,
            onWorkspaceChange: lib.handleWorkspaceChange,
            onNewSession: lib.handleNewSession
          }}
          accountState={{
            accountLabel: Boolean(auth.session?.accessToken)
              ? (auth.profile?.email || auth.profile?.username || auth.session?.user?.email || auth.session?.user?.username || t('rail.loggedIn', '已登录用户'))
              : (STUDIO_STANDALONE ? t('rail.guestMode', '访客模式') : t('rail.notLoggedIn', '未登录')),
            accountDetail: Boolean(auth.session?.accessToken)
              ? (STUDIO_STANDALONE
                ? (auth.providerSettings.apiKeySource === 'manual'
                  ? (auth.providerSettings.manualGatewayBaseUrl ? t('rail.customProvider', '自定义接口') : t('rail.providerNotConfigured', '请配置 URL 与 Key'))
                  : t('rail.serverManaged', 'Server managed'))
                : (apiKeyDisplay(auth.apiKey) || t('rail.hiddenKey', 'Key 已隐藏')))
              : (auth.providerSettings.apiKeySource === 'manual' && auth.providerSettings.manualGatewayBaseUrl
                ? providerLabel(auth.providerSettings, auth.apiKey, t)
                : (STUDIO_STANDALONE ? t('rail.guestByokHint', '配置自有 Key 免注册') : t('rail.notLoggedIn', '未登录'))),
            accountCredits: STUDIO_STANDALONE && auth.creditsEnabled && auth.profile?.credits
              ? Number(auth.profile.credits.balance || 0).toLocaleString(language === 'en' ? 'en-US' : 'zh-CN')
              : null,
            isAdmin: STUDIO_STANDALONE && auth.profile?.role === 'admin',
            onOpenSettings: () => handleOpenSettings('library'),
            onOpenFirstRun: auth.handleOpenFirstRun,
            onOpenBilling: () => setBillingOpen(true),
            onOpenAdmin: () => { window.location.href = STUDIO_ADMIN_URL; },
            onLogin: STUDIO_STANDALONE && !auth.session?.accessToken ? auth.handleRequireLogin : undefined,
            onLogout: auth.session?.accessToken ? auth.handleLogout : undefined
          }}
          historyState={{
            currentProject: lib.currentProject,
            historyItems: lib.historyItems,
            selectedHistoryId: lib.selectedHistory?.id,
            onSelectHistory: lib.handleSelectHistory,
            onDeleteHistory: lib.handleDeleteHistory,
            onFocusCurrentProject: () => setCanvasFocusSignal((value) => value + 1)
          }}
          shellState={{
            theme,
            appearance,
            onAppearanceChange: handleAppearanceChange,
            onAppearanceReset: handleAppearanceReset,
            onThemeToggle: handleThemeToggle,
            currentLanguage: SUPPORTED_LANGUAGES.find((item) => item.value === language) || SUPPORTED_LANGUAGES[0],
            onLanguageToggle: () => setLanguage((current) => nextLanguage(current)),
            collapsed: railCollapsed,
            onToggleCollapse: () => setRailCollapsed((value) => !value),
            mobileOpen: mobileRailOpen,
            onCloseMobile: () => setMobileRailOpen(false),
            embedded: isStudioEmbedded
          }}
          t={t}
        />
        {workspaceIsDesk ? (
          <StudioErrorBoundary scope="panel" t={t}>
            <CreationDesk
              key={lib.deskSessionId}
              sessionState={creationDeskProps.sessionState}
              libraryState={creationDeskProps.libraryState}
              providerState={creationDeskProps.providerState}
              onboardingState={creationDeskProps.onboardingState}
              deskActions={creationDeskProps.deskActions}
            />
          </StudioErrorBoundary>
        ) : activeWorkspace === 'inspiration' ? (
          <StudioErrorBoundary scope="panel" t={t}>
            <React.Suspense fallback={<section className="galleryRouteSkeleton" aria-busy="true"><div className="gallerySkeletonBar" /><div className="gallerySkeletonGrid"><i /><i /><i /><i /><i /><i /></div></section>}>
              <GalleryWorkspacePanel
                viewState={inspirationGalleryProps.viewState}
                catalogState={inspirationGalleryProps.catalogState}
                historyState={inspirationGalleryProps.historyState}
                galleryActions={inspirationGalleryProps.galleryActions}
                t={inspirationGalleryProps.t}
              />
            </React.Suspense>
          </StudioErrorBoundary>
        ) : (
          <StudioErrorBoundary scope="panel" t={t}>
            <React.Suspense fallback={<section className="galleryRouteSkeleton" aria-busy="true"><div className="gallerySkeletonBar" /><div className="gallerySkeletonGrid"><i /><i /><i /><i /></div></section>}>
              <GalleryWorkspacePanel
                viewState={historyGalleryProps.viewState}
                catalogState={historyGalleryProps.catalogState}
                historyState={historyGalleryProps.historyState}
                galleryActions={historyGalleryProps.galleryActions}
                t={historyGalleryProps.t}
              />
            </React.Suspense>
          </StudioErrorBoundary>
        )}
      </div>
      <StudioAppModals
        onboardingState={{
          firstRunOpen: auth.firstRunOpen,
          handleCloseFirstRun: auth.handleCloseFirstRun,
          handleFirstRunComplete: auth.handleFirstRunComplete,
          handleFirstRunTestConnection: auth.handleFirstRunTestConnection,
          platformCatalog: auth.platformCatalog,
          handleFirstRunPlatformSelection: auth.handleFirstRunPlatformSelection
        }}
        authDialogState={{
          authDialogOpen: auth.authDialogOpen,
          authDialogMode: auth.authDialogMode,
          authDialogReason: auth.authDialogReason,
          handleCloseAuthDialog: auth.handleCloseAuthDialog,
          handleAuthDialogSuccess: auth.handleAuthDialogSuccess,
          handleUseOwnKeyFromAuth: () => handleOpenSettings('edit-active')
        }}
        settingsState={{
          settingsOpen,
          setSettingsOpen,
          settingsIntent,
          setSettingsIntent,
          settingsProps: {
            apiKey: auth.apiKey,
            keys: auth.keys,
            onSelectKey: auth.handleSelectKey,
            providerSettings: auth.providerSettings,
            onProviderChange: auth.handleProviderChange,
            onSelectPlatformProvider: auth.handleSelectPlatformProvider,
            providerProfiles: auth.providerLibrary.profiles,
            activeProviderProfileId: auth.workspaceProviderId,
            assistantProviderProfileId: auth.assistantConfig.providerProfileId,
            assistantModel: auth.assistantConfig.model,
            onAssistantConfigChange: auth.handleAssistantConfigChange,
            onSelectProvider: auth.handleSelectProvider,
            onSaveProvider: auth.handleSaveProvider,
            onDeleteProvider: auth.handleDeleteProvider,
            providerConnections: auth.providerConnections,
            providerConnectionsEnabled: auth.billingConfig.providerConnections?.enabled === true,
            onBindProvider: auth.handleBindProviderConnection,
            onDeleteProviderConnection: auth.handleDeleteProviderConnection,
            onTestProviderConnection: auth.handleTestProviderConnection,
            modelOptions: auth.modelOptions,
            modelsStatus: auth.modelsStatus,
            modelSyncError: auth.modelSyncError,
            onSyncModels: auth.syncProviderModels,
            onTestActiveConnection: auth.testActiveConnection,
            onOpenOnboarding: auth.handleOpenFirstRun,
            isAuthenticated: Boolean(auth.session?.accessToken),
            onLogin: auth.handleRequireLogin,
            onLogout: auth.session?.accessToken ? auth.handleLogout : undefined,
            accountLabel: Boolean(auth.session?.accessToken)
              ? (auth.profile?.email || auth.profile?.username || auth.session?.user?.email || auth.session?.user?.username || t('rail.loggedIn', '已登录用户'))
              : t('rail.guestMode', '访客模式'),
            accountCredits: STUDIO_STANDALONE && auth.creditsEnabled && auth.profile?.credits
              ? Number(auth.profile.credits.balance || 0).toLocaleString(language === 'en' ? 'en-US' : 'zh-CN')
              : null,
            isAdmin: STUDIO_STANDALONE && auth.profile?.role === 'admin',
            onOpenBilling: () => setBillingOpen(true),
            onOpenAdmin: () => { window.location.href = STUDIO_ADMIN_URL; },
            theme,
            appearance,
            onAppearanceChange: handleAppearanceChange,
            onAppearanceReset: handleAppearanceReset,
            onThemeToggle: handleThemeToggle,
            currentLanguage: SUPPORTED_LANGUAGES.find((item) => item.value === language) || SUPPORTED_LANGUAGES[0],
            onLanguageToggle: () => setLanguage((current) => nextLanguage(current))
          }
        }}
        billingState={{
          billingOpen,
          setBillingOpen,
          setProfile: auth.setProfile,
          client: auth.client,
          profile: auth.profile,
          billingConfig: auth.billingConfig
        }}
        communityState={{
          inspirationUploadOpen,
          setInspirationUploadOpen,
          inspirationUploadDraft,
          setInspirationUploadDraft,
          handleCreateCommunityPrompt: lib.handleCreateCommunityPrompt
        }}
        language={language}
        t={t}
      />
      <StudioToastBridge t={t} />
    </main>
  );
}

createRoot(document.getElementById('studio-root')).render(
  <StudioErrorBoundary scope="root" onClearCache={clearCurrentSessionCache}>
    <StudioApp />
  </StudioErrorBoundary>
);
