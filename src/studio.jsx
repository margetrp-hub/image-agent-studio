import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { KeyRound } from 'lucide-react';
import './studio.css';
import './styles/studio.polish-legacy.css';
import './styles/studio.canvas-workspace.css';
import './styles/studio.composer-workspace.css';
import './styles/studio.reference-overrides.css';
import './styles/studio.left-rail.css';
import './styles/studio.composer-shell.css';
import './styles/studio.queue-progress.css';
import './styles/studio.composer-layout.css';
import './styles/studio.reference-panel.css';
import './styles/studio.context-side-panel.css';
import './styles/studio.composer-conversation.css';
import './styles/studio.interactions.css';
import './styles/studio.final-state.css';
import './styles/studio.composer-final.css';
import './styles/studio.imageforge-polish.css';
import './styles/studio.composer-codex.css';
import './styles/studio.workstation-shell.css';
import './styles/studio.composer-state-polish.css';
import './styles/studio.canvas-composer-refinement.css';
import './styles/studio.apple-refinement.css';
import './styles/studio.single-flow.css';
import './styles/studio.typography.css';
import {
  bootstrapEmbeddedSession,
  clearSession,
  ensureDesktopWorkspaceToken,
  getLoginUrl,
  isEmbeddedStudioLaunch,
  loadProviderSettings,
  loadSession,
  saveProviderSettings,
  saveSelectedKeyId,
  STUDIO_STANDALONE,
  STUDIO_GATEWAY_PROXY
} from './aiGatewayClient';
import {
  WORKSPACES,
  buildCategoryGroups,
  categoryLabel,
  connectionReady
} from './studio/util/studioHelpers.js';
import { CreationDesk } from './studio/components/CreationDesk.jsx';
import { StudioAppModals } from './studio/components/StudioModalHost.jsx';
import { createTranslator, loadStudioLanguage, nextLanguage, saveStudioLanguage, SUPPORTED_LANGUAGES } from './studio/i18n.js';
import {
  historyScopeFromIdentity,
  mergeHistoryRecords
} from './studio/storage/index.js';
import { CURRENT_PROJECT_QUEUE_STATUSES } from './studio/util/generationJobs.js';
import { templateKey } from './studio/util/formatters.js';
import { hasMeaningfulSessionContent } from './studio/util/sessionPredicates.js';
import { LeftRail } from './studio/components/leftRail.jsx';
import { apiKeyDisplay, providerLabel } from './studio/util/providerSettings.js';
import {
  assistantConfigForLibrary,
  createProviderProfileId,
  deleteProviderProfile,
  loadProviderLibrary,
  modelOptionsForProfile,
  providerSettingsFromProfile,
  saveProviderLibrary,
  upsertProviderProfile
} from './studio/util/providerLibrary.js';
import { loadTheme, saveTheme } from './studio/storage/themeStorage.js';
import { platformModelOptions, platformModelSupports, platformProviderSettings } from './studio/providers/platformCatalog.js';
import { usePlatformCatalog } from './studio/providers/usePlatformCatalog.js';
import { syncGatewayModels } from './studio/generation/modelSync.js';
import { Topbar } from './studio/components/topbar.jsx';
import { StudioErrorBoundary } from './studio/components/StudioErrorBoundary.jsx';
import { hasExistingWorkspaceStorage, loadFirstRunState, saveFirstRunState, shouldOpenFirstRun } from './studio/util/firstRun.js';
import { buildCommunityInspirationDraft, prepareShareImage } from './studio/util/share.js';
import { currentSessionProject } from './studio/util/historyView.js';
import { buildHistoryInspirationCases, mergeHistoryInspirationCases } from './studio/util/historyInspiration.js';
import { clearDraft, loadDraft } from './studio/storage/draftStorage.js';
import { loadTemplateFavorites, saveTemplateFavorites } from './studio/storage/templateFavoritesStorage.js';
import { EMPTY_SITE_DATA, normalizeLibraryPayload } from './studio/util/library.js';
import { createGatewayClient, createHistoryClient } from './studio/runtime/clients.js';
import { buildLibrarySearchIndex, searchLibraryIndex } from './studio/util/librarySearch.js';
import {
  FALLBACK_VIDEO_INSPIRATIONS,
  HISTORY_PAGE_SIZE,
  LOCAL_HISTORY_LIMIT,
  PROMPT_PRESETS,
  clearCurrentSessionCache,
  clearPersistedHistory,
  deletePersistedHistory,
  loadActiveCurrentSession,
  loadCurrentSession,
  loadHistory,
  loadPersistedHistory,
  loadStaticLibraryData,
  prepareCurrentSessionForServer,
  saveCurrentSession,
  saveHistory,
  sessionSnapshotComparePayload
} from './studio/runtime/studioShared.js';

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

function loadProviderWorkspaceState() {
  const legacySettings = loadProviderSettings();
  const library = loadProviderLibrary(legacySettings);
  const activeProfile = library.profiles.find((profile) => profile.id === library.activeProfileId) || library.profiles[0];
  const settings = legacySettings.apiKeySource === 'platform' ? legacySettings : activeProfile ? saveProviderSettings(providerSettingsFromProfile(activeProfile)) : legacySettings;
  return {
    library: activeProfile
      ? { ...library, activeProfileId: activeProfile.id }
      : library,
    settings,
    modelOptions: settings.apiKeySource === 'platform' ? { image: [], video: [], responses: [] } : modelOptionsForProfile(activeProfile)
  };
}

// A host-authorized entry must not hydrate a different, previously stored account.
// Clear only the old login, before any client or mount effect can read it; history stays intact.
const authorizingStudioEntry = (STUDIO_STANDALONE || STUDIO_GATEWAY_PROXY) && isEmbeddedStudioLaunch();
if (authorizingStudioEntry) clearSession();

function StudioApp() {
  const authorizingOnEntry = authorizingStudioEntry;
  const initialSession = useMemo(() => authorizingOnEntry ? null : loadSession(), [authorizingOnEntry]);
  const initialCurrentSession = useMemo(() => (
    authorizingOnEntry ? null : initialSession?.accessToken ? loadActiveCurrentSession() : loadCurrentSession()
  ), [initialSession?.accessToken, authorizingOnEntry]);
  const [siteData, setSiteData] = useState(null);
  const [libraryRequested, setLibraryRequested] = useState(() => Boolean(loadDraft()?.caseId));
  const [session, setSession] = useState(() => initialSession);
  const [profile, setProfile] = useState(() => initialSession?.user || null);
  const [creditsEnabled, setCreditsEnabled] = useState(false);
  const [billingConfig, setBillingConfig] = useState({ credits: { enabled: false }, recharge: { enabled: false, creditCodeEnabled: false, shopUrl: '' } });
  const [billingOpen, setBillingOpen] = useState(false);
  const [providerConnections, setProviderConnections] = useState([]);
  const hadPriorWorkspaceStorageRef = useRef(null);
  if (hadPriorWorkspaceStorageRef.current === null) {
    hadPriorWorkspaceStorageRef.current = hasExistingWorkspaceStorage();
  }
  const initialProviderWorkspaceRef = useRef(null);
  if (!initialProviderWorkspaceRef.current) initialProviderWorkspaceRef.current = loadProviderWorkspaceState();
  const initialProviderWorkspace = initialProviderWorkspaceRef.current;
  const [providerLibrary, setProviderLibrary] = useState(() => initialProviderWorkspace.library);
  const [providerSettings, setProviderSettings] = useState(() => initialProviderWorkspace.settings);
  const [client, setClient] = useState(() => createGatewayClient({ session: initialSession, providerSettings: initialProviderWorkspace.settings }));
  const [apiKey, setApiKey] = useState(null);
  const [keys, setKeys] = useState([]);
  const [selectedCase, setSelectedCase] = useState(null);
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [category, setCategory] = useState('All');
  const [favoriteTemplates, setFavoriteTemplates] = useState(() => loadTemplateFavorites());
  const [showFavoritesOnly, setShowFavoritesOnly] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [language, setLanguage] = useState(() => loadStudioLanguage());
  const t = useMemo(() => createTranslator(language), [language]);
  const platformCatalog = usePlatformCatalog(client, STUDIO_STANDALONE && Boolean(session?.accessToken), settingsOpen);
  const workspaceProviderProfiles = [...providerLibrary.profiles, ...platformCatalog.catalog.providers.map((provider) => ({ id: `platform:${provider.id}`, name: `${provider.name} · ${t('platform.creditsTag', '平台积分')}` }))];
  const workspaceProviderId = providerSettings.apiKeySource === 'platform' ? `platform:${providerSettings.platformProviderId}` : providerLibrary.activeProfileId;
  if (providerSettings.apiKeySource === 'platform' && !workspaceProviderProfiles.some((item) => item.id === workspaceProviderId)) {
    workspaceProviderProfiles.push({ id: workspaceProviderId, name: `${providerSettings.providerName || t('platform.providerLabel', '平台供应商')} · ${t('platform.unavailableTag', '当前不可用')}`, disabled: true });
  }
  const [firstRunOpen, setFirstRunOpen] = useState(false);
  const localRuntimeDetected = !STUDIO_STANDALONE && !STUDIO_GATEWAY_PROXY && typeof document !== 'undefined' && (
    document.querySelector('meta[name="studio-auth-mode"]')?.getAttribute('content') === 'local'
    || Boolean(window?.studioDesktop)
    || import.meta.env.VITE_DEV_LOCAL_RUNTIME === 'true'
  );
  const [firstRunRequest, setFirstRunRequest] = useState(null);
  const [inspirationUploadOpen, setInspirationUploadOpen] = useState(false);
  const [inspirationUploadDraft, setInspirationUploadDraft] = useState(null);
  const [bootError, setBootError] = useState('');
  const [historyItems, setHistoryItems] = useState(() => loadHistory());
  const [historyStatus, setHistoryStatus] = useState('idle');
  const [historyNextOffset, setHistoryNextOffset] = useState(null);
  const [historyLoadingMore, setHistoryLoadingMore] = useState(false);
  const [selectedHistory, setSelectedHistory] = useState(null);
  const [modelOptions, setModelOptions] = useState(() => initialProviderWorkspace.modelOptions);
  const [modelsStatus, setModelsStatus] = useState('idle');
  const [modelSyncError, setModelSyncError] = useState(null);
  const [usageSummary, setUsageSummary] = useState('');
  const [theme, setTheme] = useState(() => loadTheme());
  const [railCollapsed, setRailCollapsed] = useState(false);
  const [mobileRailOpen, setMobileRailOpen] = useState(false);
  const [activeWorkspace, setActiveWorkspace] = useState(() => initialCurrentSession?.mode === 'video' ? 'video' : 'image');
  const [appendTemplateRequest, setAppendTemplateRequest] = useState(null);
  const [remoteSession, setRemoteSession] = useState(null);
  const [embeddedAuthStatus, setEmbeddedAuthStatus] = useState(() => (
    authorizingOnEntry ? 'pending' : 'idle'
  ));
  const [remoteSessionReady, setRemoteSessionReady] = useState(() => !initialSession?.accessToken);
  const [currentSessionSnapshot, setCurrentSessionSnapshot] = useState(() => initialCurrentSession);
  const [deskSessionId, setDeskSessionId] = useState(() => initialCurrentSession?.sessionId || `desk-${Date.now()}`);
  const [canvasFocusSignal, setCanvasFocusSignal] = useState(0);
  const sessionSaveRef = useRef({ timer: null, lastPayload: '' });
  const isLibraryLocked = LIBRARY_AUTH_REQUIRED && !session?.accessToken;
  useEffect(() => {
    ensureDesktopWorkspaceToken();
  }, []);
  const persistenceKey = session?.accessToken || 'local-workspace';
  const assistantConfig = useMemo(() => assistantConfigForLibrary(providerLibrary), [providerLibrary]);
  const assistantProviderSettings = useMemo(() => {
    const selected = providerLibrary.profiles.find((item) => item.id === assistantConfig.providerProfileId);
    if (!selected) return providerSettings;
    return {
      ...providerSettingsFromProfile(selected),
      responsesModel: assistantConfig.model
    };
  }, [providerLibrary, assistantConfig.providerProfileId, assistantConfig.model, providerSettings]);
  const assistantClient = useMemo(() => createGatewayClient({
    session,
    providerSettings: assistantProviderSettings
  }), [session, assistantProviderSettings]);

  function historyScope() {
    return historyScopeFromIdentity(session, profile);
  }

  async function hydrateSession(options = {}) {
    const nextSession = loadSession();
    if (!nextSession?.accessToken) {
      if (!options.keepExisting) {
        setSession(null);
        setProfile(null);
        setApiKey(null);
        setKeys([]);
      }
      return false;
    }

    const nextClient = createGatewayClient({ session: nextSession, providerSettings });
    try {
      const nextProfile = await nextClient.profile().catch(() => nextClient.me());
      setClient(nextClient);
      setSession(nextSession);
      setProfile(nextProfile || nextSession.user || null);
      return true;
    } catch {
      if (STUDIO_STANDALONE) clearSession();
      if (!options.keepExisting || STUDIO_STANDALONE) {
        setSession(null);
        setProfile(null);
        setApiKey(null);
        setKeys([]);
      }
      return false;
    }
  }

  function handleProviderChange(nextSettings) {
    const savedSettings = saveProviderSettings(nextSettings);
    setProviderSettings(savedSettings);
    setClient((current) => {
      current.setProviderSettings(savedSettings);
      return current;
    });
    if (savedSettings.apiKeySource === 'platform') return;
    setProviderLibrary((current) => {
      const profileId = savedSettings.providerProfileId || current.activeProfileId;
      const currentProfile = current.profiles.find((profile) => profile.id === profileId);
      return upsertProviderProfile({ ...current, activeProfileId: profileId }, {
        id: profileId,
        name: currentProfile?.name,
        settings: savedSettings,
        modelOptions
      });
    });
  }

  function handleAssistantConfigChange(nextConfig) {
    setProviderLibrary((current) => saveProviderLibrary({
      ...current,
      assistant: {
        ...current.assistant,
        ...nextConfig
      }
    }));
  }

  async function handleBindProviderConnection(input) {
    const connection = await client.bindProviderConnection(input);
    if (connection) setProviderConnections((current) => [connection, ...current.filter((item) => item.id !== connection.id)]);
    return connection;
  }

  async function handleDeleteProviderConnection(connectionId) {
    await client.removeProviderConnection(connectionId);
    setProviderConnections((current) => current.filter((item) => item.id !== connectionId));
  }

  async function handleTestProviderConnection(connectionId) {
    const connection = await client.testProviderConnection(connectionId);
    if (connection) setProviderConnections((current) => current.map((item) => item.id === connection.id ? connection : item));
    return connection;
  }

  function handleSelectProvider(profileId) {
    if (profileId.startsWith('platform:')) {
      const provider = platformCatalog.catalog.providers.find((item) => `platform:${item.id}` === profileId);
      if (provider) handleSelectPlatformProvider(provider);
      return;
    }
    const profile = providerLibrary.profiles.find((item) => item.id === profileId);
    if (!profile) return;
    const nextSettings = saveProviderSettings(providerSettingsFromProfile(profile));
    const nextLibrary = saveProviderLibrary({ ...providerLibrary, activeProfileId: profile.id });
    setProviderLibrary(nextLibrary);
    setProviderSettings(nextSettings);
    setModelOptions(modelOptionsForProfile(profile));
    setClient((current) => {
      current.setProviderSettings(nextSettings);
      return current;
    });
  }

  function handleSelectPlatformProvider(provider) {
    const nextSettings = saveProviderSettings(platformProviderSettings(provider));
    setProviderSettings(nextSettings);
    setModelOptions(platformModelOptions(provider));
    setModelsStatus('ready');
    setModelSyncError(null);
    setClient((current) => {
      current.setProviderSettings(nextSettings);
      return current;
    });
  }

  function handleSaveProvider({ id, name, settings, modelOptions: cachedModelOptions, activate = true } = {}) {
    const profileId = id || createProviderProfileId();
    const nextLibrary = upsertProviderProfile({
      ...providerLibrary,
      activeProfileId: activate ? profileId : providerLibrary.activeProfileId
    }, {
      id: profileId,
      name,
      settings: { ...settings, providerProfileId: profileId },
      modelOptions: cachedModelOptions
    });
    setProviderLibrary(nextLibrary);
    if (!activate) return;
    const profile = nextLibrary.profiles.find((item) => item.id === profileId);
    const nextSettings = saveProviderSettings(providerSettingsFromProfile(profile));
    setProviderSettings(nextSettings);
    setModelOptions(modelOptionsForProfile(profile));
    setClient((current) => {
      current.setProviderSettings(nextSettings);
      return current;
    });
  }

  async function handleFirstRunComplete(input) {
    const reusableProfile = providerLibrary.profiles.length === 1
      && !providerLibrary.profiles[0].manualGatewayBaseUrl
      ? providerLibrary.profiles[0]
      : null;
    const profileId = reusableProfile?.id || createProviderProfileId();
    const settings = {
      providerProfileId: profileId,
      providerId: input.providerId,
      apiKeySource: 'manual',
      route: 'auto',
      manualApiKey: input.apiKey,
      manualGatewayBaseUrl: input.baseUrl,
      imageGenerationModel: input.imageGenerationModel,
      imageEditModel: input.imageEditModel || input.imageGenerationModel,
      videoModel: '',
      videoGatewayBaseUrl: '',
      responsesModel: '',
      partialImages: 2
    };
    handleSaveProvider({ id: profileId, settings, activate: true });
    saveFirstRunState('completed');
    setActiveWorkspace('image');
    setFirstRunOpen(false);
    setFirstRunRequest({
      id: `first-run-${Date.now()}`,
      prompt: input.prompt,
      model: input.imageGenerationModel
    });
  }

  function handleCloseFirstRun() {
    saveFirstRunState('dismissed');
    setFirstRunOpen(false);
  }

  function handleFirstRunPlatformSelection({ providerId, model, mode }) {
    const provider = platformCatalog.catalog.providers.find((item) => item.id === providerId);
    const selected = provider?.models.find((item) => item.id === model);
    if (platformCatalog.status !== 'ready' || !platformCatalog.catalog.creditsEnabled || !platformModelSupports(selected, mode)) throw new Error('PLATFORM_MODEL_UNAVAILABLE');
    handleSelectPlatformProvider(provider);
    saveFirstRunState('completed');
    setFirstRunOpen(false);
    setActiveWorkspace(mode === 'video' ? 'video' : 'image');
    setFirstRunRequest({ id: `first-run-platform-${Date.now()}`, model, mode, prompt: '', generate: false });
  }

  function handleOpenFirstRun() {
    setSettingsOpen(false);
    setFirstRunOpen(true);
  }

  function handleDeleteProvider(profileId) {
    const nextLibrary = deleteProviderProfile(providerLibrary, profileId);
    setProviderLibrary(nextLibrary);
    if (providerLibrary.activeProfileId !== profileId) return;
    const nextProfile = nextLibrary.profiles[0];
    if (!nextProfile) return;
    const nextSettings = saveProviderSettings(providerSettingsFromProfile(nextProfile));
    setProviderSettings(nextSettings);
    setModelOptions(modelOptionsForProfile(nextProfile));
    setClient((current) => {
      current.setProviderSettings(nextSettings);
      return current;
    });
  }

  function syncProviderModels(options = {}) {
    setModelsStatus('loading');
    return syncGatewayModels({
      session,
      providerSettings,
      apiKey,
      signal: options.signal,
      t
    })
      .then((result) => {
        setModelOptions(result.modelOptions);
        setModelsStatus(result.modelsStatus);
        setModelSyncError(result.modelSyncError || null);
        setUsageSummary(result.usageSummary);
        if (providerSettings.apiKeySource === 'platform') return;
        setProviderLibrary((current) => {
          const profileId = current.activeProfileId || providerSettings.providerProfileId;
          const profile = current.profiles.find((item) => item.id === profileId);
          if (!profile) return current;
          return upsertProviderProfile(current, {
            id: profile.id,
            name: profile.name,
            settings: providerSettings,
            modelOptions: result.modelOptions
          });
        });
      })
      .catch((error) => {
        if (error?.name === 'AbortError') return;
        setModelOptions({ image: [], responses: [], video: [] });
        setModelsStatus('fallback');
        setModelSyncError({
          code: 'unknown',
          status: Number(error?.status || 0) || 0,
          message: String(error?.message || 'MODEL_SYNC_FAILED').slice(0, 320),
          endpoint: '',
          retryable: true,
          requestId: String(error?.requestId || '').slice(0, 160)
        });
        setUsageSummary(t('statusMessages.usageEndpointUnavailable', '后台未开放消费接口'));
      });
  }

  async function testActiveConnection() {
    return client.testConnection({
      apiKey: providerSettings.apiKeySource === 'manual' ? providerSettings.manualApiKey : apiKey?.key,
      gatewayBaseUrl: providerSettings.apiKeySource === 'manual' ? providerSettings.manualGatewayBaseUrl : undefined
    });
  }

  async function handleFirstRunTestConnection({ providerId, baseUrl, apiKey: key }) {
    const tempClient = createGatewayClient({
      session,
      providerSettings: {
        ...providerSettings,
        providerId,
        apiKeySource: 'manual',
        manualGatewayBaseUrl: baseUrl,
        manualApiKey: key
      }
    });
    return tempClient.testConnection({ apiKey: key, gatewayBaseUrl: baseUrl });
  }

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
    saveTheme(theme);
  }, [theme]);

  useEffect(() => {
    document.documentElement.lang = language;
    document.title = t('app.title', '创作工作台');
    saveStudioLanguage(language);
  }, [language, t]);

  useEffect(() => {
    if ((!STUDIO_STANDALONE && !STUDIO_GATEWAY_PROXY) || embeddedAuthStatus !== 'pending') return;
    let active = true;
    bootstrapEmbeddedSession()
      .then((nextSession) => {
        if (!active) return;
        if (nextSession?.accessToken) {
          setSession(nextSession);
          setProfile(nextSession.user || null);
          setClient(createGatewayClient({ session: nextSession, providerSettings }));
        }
        setEmbeddedAuthStatus(nextSession?.accessToken ? 'ready' : 'failed');
      })
      .catch(() => {
        if (active) setEmbeddedAuthStatus('failed');
      });
    return () => {
      active = false;
    };
  }, [embeddedAuthStatus, providerSettings]);

  useEffect(() => {
    if ((STUDIO_STANDALONE || STUDIO_GATEWAY_PROXY) && !session?.accessToken) {
      if (embeddedAuthStatus === 'pending') return;
      window.location.replace(getLoginUrl());
    }
  }, [session?.accessToken, embeddedAuthStatus]);

  useEffect(() => {
    if ((!STUDIO_STANDALONE && !localRuntimeDetected) || firstRunOpen) return;
    if (shouldOpenFirstRun({
      authenticated: Boolean(session?.accessToken),
      connectionReady: connectionReady(providerSettings, apiKey, Boolean(session?.accessToken)),
      localRuntime: localRuntimeDetected,
      hadPriorStorage: hadPriorWorkspaceStorageRef.current
    })) {
      setFirstRunOpen(true);
    }
  }, [
    localRuntimeDetected,
    session?.accessToken,
    apiKey?.key,
    providerSettings.providerProfileId,
    providerSettings.apiKeySource,
    providerSettings.manualGatewayBaseUrl,
    providerSettings.manualApiKey,
    firstRunOpen
  ]);

  const isPreservedCommunityItem = (item) => Boolean(
    item?.kind === 'community-prompt' || String(item?.id || '').startsWith('share-')
  );

  const mergePreservedCommunityCases = (currentData, nextData) => {
    const base = nextData || EMPTY_SITE_DATA;
    const preserved = (currentData?.cases || []).filter(isPreservedCommunityItem);
    if (!preserved.length) return base;
    const baseCases = Array.isArray(base.cases) ? base.cases : [];
    const seen = new Set(baseCases.map((item) => String(item?.id || '')));
    const additions = preserved.filter((item) => !seen.has(String(item?.id || '')));
    if (!additions.length) return base;
    const mergedCases = [...additions, ...baseCases];
    const mergedCategories = [...new Set([
      ...(Array.isArray(base.categories) ? base.categories : []),
      ...additions.map((item) => item?.category).filter(Boolean)
    ])].sort();
    return {
      ...base,
      totalCases: Math.max(Number(base.totalCases || 0) + additions.length, mergedCases.length),
      categories: mergedCategories,
      cases: mergedCases
    };
  };

  useEffect(() => {
    if (activeWorkspace === 'inspiration') setLibraryRequested(true);
  }, [activeWorkspace]);

  useEffect(() => {
    if (!session?.accessToken) setCreditsEnabled(false);
    if (!libraryRequested) return;
    const controller = new AbortController();
    const signal = controller.signal;
    if (!session?.accessToken) {
      let active = true;
      setSiteData((current) => (current?.cases?.some(isPreservedCommunityItem) ? current : null));
      loadStaticLibraryData({ signal })
        .then((nextSiteData) => {
          if (!active) return;
          setSiteData((current) => mergePreservedCommunityCases(current, nextSiteData));
          setSelectedCase(null);
        })
        .catch(() => {
          if (!active) return;
          setSiteData((current) => mergePreservedCommunityCases(current, EMPTY_SITE_DATA));
          setSelectedCase(null);
        });
      return () => {
        active = false;
        controller.abort();
      };
    }
    let active = true;
    const libraryClient = createHistoryClient({ session });
    setSiteData((current) => (current?.cases?.some(isPreservedCommunityItem) ? current : null));
    libraryClient.listLibrary({ signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]) })
      .then((payload) => {
        if (!active) return;
        const nextSiteData = normalizeLibraryPayload(payload);
        if (!nextSiteData.cases.length) {
          return loadStaticLibraryData({ signal, skipService: true });
        }
        return nextSiteData;
      })
      .then((nextSiteData) => {
        if (!active) return;
        setSiteData((current) => mergePreservedCommunityCases(current, nextSiteData));
        const savedDraft = loadDraft();
        const cases = nextSiteData?.cases || [];
        const draftedCase = savedDraft?.caseId ? cases.find((item) => String(item.id) === String(savedDraft.caseId)) : null;
        setSelectedCase(draftedCase || null);
      })
      .catch((error) => {
        if (!active) return;
        loadStaticLibraryData({ signal, skipService: true })
          .then((nextSiteData) => {
            if (!active) return;
            setSiteData((current) => mergePreservedCommunityCases(current, nextSiteData));
            setBootError('');
          })
          .catch(() => {
            if (!active) return;
            setSiteData((current) => mergePreservedCommunityCases(current, EMPTY_SITE_DATA));
            setBootError(error.message);
          });
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [session?.accessToken, libraryRequested]);

  useEffect(() => {
    hydrateSession({ keepExisting: true });

    const sync = () => hydrateSession({ keepExisting: true });
    window.addEventListener('focus', sync);
    window.addEventListener('storage', sync);
    document.addEventListener('visibilitychange', sync);
    return () => {
      window.removeEventListener('focus', sync);
      window.removeEventListener('storage', sync);
      document.removeEventListener('visibilitychange', sync);
    };
  }, []);

  useEffect(() => {
    if (!session?.accessToken) return;
    let active = true;
    const nextClient = createGatewayClient({ session, providerSettings });
    setClient(nextClient);
    Promise.all([
      nextClient.profile().catch(() => nextClient.me()),
      nextClient.ensureApiKey(),
      nextClient.listKeys().catch(() => []),
      STUDIO_STANDALONE ? nextClient.getStandaloneConfig().catch(() => null) : Promise.resolve(null),
      STUDIO_STANDALONE ? nextClient.listProviderConnections().catch(() => []) : Promise.resolve([])
    ]).then(([nextProfile, nextKey, nextKeys, standaloneConfig, nextProviderConnections]) => {
      if (!active) return;
      setProfile(nextProfile);
      setApiKey(nextKey);
      setKeys(nextKeys.length ? nextKeys : nextKey ? [nextKey] : []);
      setCreditsEnabled(STUDIO_STANDALONE && standaloneConfig?.credits?.enabled === true);
      if (standaloneConfig) setBillingConfig(standaloneConfig);
      setProviderConnections(nextProviderConnections);
      setBootError(STUDIO_GATEWAY_PROXY && !nextKey
        ? t('statusMessages.gatewayKeyMissing', '网关中没有可用的推理 Key，请在网关创建后重新连接。')
        : '');
    }).catch((error) => {
      if (!active) return;
      setBootError(error.message);
    });
    return () => {
      active = false;
    };
  }, [session?.accessToken]);

  useEffect(() => {
    const controller = new AbortController();
    syncProviderModels({ signal: controller.signal });
    return () => controller.abort();
  }, [
    providerSettings.providerId,
    providerSettings.apiKeySource,
    providerSettings.platformProviderId,
    providerSettings.providerProfileId,
    providerSettings.manualApiKey,
    providerSettings.manualGatewayBaseUrl,
    apiKey?.key,
    session?.accessToken
  ]);

  useEffect(() => {
    if (providerSettings.apiKeySource !== 'platform' || platformCatalog.status === 'loading') return;
    const provider = platformCatalog.catalog.providers.find((item) => item.id === providerSettings.platformProviderId);
    setModelOptions(platformModelOptions(provider));
  }, [platformCatalog.catalog, platformCatalog.status, providerSettings.apiKeySource, providerSettings.platformProviderId]);

  useEffect(() => {
    if (modelsStatus !== 'ready' || providerSettings.apiKeySource === 'platform') return;
    const imageModel = modelOptions.image?.[0]?.id || '';
    const videoModel = modelOptions.video?.[0]?.id || '';
    if (!imageModel && !videoModel) return;
    const patch = {};
    if (!String(providerSettings.imageGenerationModel || '').trim() && imageModel) patch.imageGenerationModel = imageModel;
    if (!String(providerSettings.imageEditModel || '').trim() && imageModel) patch.imageEditModel = imageModel;
    if (!String(providerSettings.videoModel || '').trim() && videoModel) patch.videoModel = videoModel;
    if (Object.keys(patch).length) {
      handleProviderChange({ ...providerSettings, ...patch });
    }
  }, [
    modelsStatus,
    modelOptions.image,
    modelOptions.responses,
    modelOptions.video,
    providerSettings.imageGenerationModel,
    providerSettings.imageEditModel,
    providerSettings.videoModel
  ]);

  useEffect(() => {
    let active = true;
    const historyClient = createHistoryClient({ session });
    const scope = historyScope();
    setHistoryStatus('loading');
    setHistoryNextOffset(null);
    Promise.all([
      historyClient.listRecords({ limit: HISTORY_PAGE_SIZE }),
      loadPersistedHistory(scope)
    ])
      .then(([{ records, nextOffset }, localRecords]) => {
        if (!active) return;
        const merged = mergeHistoryRecords(records, localRecords);
        setHistoryItems(merged);
        saveHistory(merged, scope);
        setHistoryNextOffset(nextOffset);
        setHistoryStatus('synced');
      })
      .catch(async () => {
        if (!active) return;
        const localRecords = await loadPersistedHistory(scope);
        if (!active) return;
        setHistoryItems(localRecords);
        setHistoryStatus(localRecords.length ? 'local' : 'idle');
      });
    return () => {
      active = false;
    };
  }, [persistenceKey, profile?.id, profile?.email, profile?.username]);

  function handleLoadMoreHistory() {
    if (historyNextOffset === null || historyLoadingMore) return;
    const historyClient = createHistoryClient({ session });
    const scope = historyScope();
    setHistoryLoadingMore(true);
    historyClient.listRecords({ limit: HISTORY_PAGE_SIZE, offset: historyNextOffset })
      .then(({ records, nextOffset }) => {
        const merged = mergeHistoryRecords(records, historyItems);
        setHistoryItems(merged);
        saveHistory(merged, scope);
        setHistoryNextOffset(nextOffset);
        setHistoryStatus('synced');
      })
      .catch(() => setHistoryStatus(historyItems.length ? 'local' : 'idle'))
      .finally(() => setHistoryLoadingMore(false));
  }

  useEffect(() => {
    let active = true;
    setRemoteSessionReady(false);
    // Local-first: the sessionId is the single source of truth here. We
    // seed the snapshot from localStorage so the desk renders instantly
    // (anonymous desk-* sessions have no remote counterpart), then layer
    // the remote snapshot on top if one exists — but we never rewrite
    // deskSessionId based on what the server returned. The previous
    // "adopt remote sessionId" branch was the root cause of canvas
    // cross-session bleed: a user clicks session B, the server (keyed on
    // user identity rather than sessionId) returns A's content, and we'd
    // bounce the user back to A while persisting A's canvas under B.
    const localSnapshot = loadCurrentSession(deskSessionId);
    if (localSnapshot) {
      setCurrentSessionSnapshot({ ...localSnapshot, sessionId: deskSessionId });
    }
    if (!session?.accessToken) {
      setRemoteSession(null);
      setRemoteSessionReady(true);
      return () => { active = false; };
    }
    const historyClient = createHistoryClient({ session });
    historyClient.getCurrentSession(deskSessionId)
      .then((snapshot) => snapshot ? historyClient.resolveSessionAssets(snapshot) : null)
      .then((snapshot) => {
        if (!active) return;
        if (snapshot) {
          // Stamp with the authoritative sessionId; do not adopt the
          // server's sessionId even if it differs — the user's click
          // decides which session is open.
          const remoteSnapshot = { ...snapshot, sessionId: deskSessionId };
          const remoteUpdated = Date.parse(remoteSnapshot.updatedAt || '') || 0;
          const localUpdated = Date.parse(localSnapshot?.updatedAt || '') || 0;
          if (localUpdated && localUpdated > remoteUpdated && hasMeaningfulSessionContent(localSnapshot)) {
            setCurrentSessionSnapshot({ ...localSnapshot, sessionId: deskSessionId });
          } else {
            const merged = saveCurrentSession({ ...remoteSnapshot, sessionId: deskSessionId });
            setCurrentSessionSnapshot(merged);
          }
        }
        setRemoteSession(snapshot ? { ...snapshot, sessionId: deskSessionId } : null);
        setRemoteSessionReady(true);
      })
      .catch(() => {
        if (!active) return;
        setRemoteSession(null);
        setRemoteSessionReady(true);
      });
    return () => {
      active = false;
    };
  }, [deskSessionId, persistenceKey, profile?.id, profile?.email, profile?.username]);

  // Derive the user's own top past work into inspiration cases and merge them
  // ahead of the community library, so the wall opens with "My Highlights"
  // pulled from real history rather than only bundled community prompts.
  const historyHighlightCases = useMemo(
    () => buildHistoryInspirationCases(historyItems, { t }),
    [historyItems, t]
  );
  const inspirationSourceCases = useMemo(
    () => mergeHistoryInspirationCases(siteData?.cases || [], historyHighlightCases),
    [siteData, historyHighlightCases]
  );
  const categoryGroups = useMemo(() => buildCategoryGroups(inspirationSourceCases, t), [inspirationSourceCases, t]);
  const librarySearchIndex = useMemo(() => buildLibrarySearchIndex(inspirationSourceCases, (val) => categoryLabel(val, t)), [inspirationSourceCases, t]);
  const visibleCases = useMemo(() => searchLibraryIndex(librarySearchIndex, {
    query: deferredQuery, category, favorites: favoriteTemplates, favoritesOnly: showFavoritesOnly
  }), [librarySearchIndex, deferredQuery, category, favoriteTemplates, showFavoritesOnly]);

  const filteredHistoryItems = useMemo(() => {
    if (activeWorkspace === 'image') return historyItems.filter((item) => item.mode !== 'video' && item.kind !== 'video');
    if (activeWorkspace === 'video') return historyItems.filter((item) => item.mode === 'video' || item.kind === 'video');
    return historyItems;
  }, [historyItems, activeWorkspace]);
  const workspaceIsDesk = activeWorkspace === 'image' || activeWorkspace === 'video';
  const currentProject = useMemo(
    () => currentSessionProject(currentSessionSnapshot || remoteSession, CURRENT_PROJECT_QUEUE_STATUSES),
    [currentSessionSnapshot, remoteSession]
  );

  function handleWorkspaceChange(nextWorkspace, options = {}) {
    setSettingsOpen(false);
    setActiveWorkspace(nextWorkspace);
    setQuery('');
    setCategory('All');
    if ((nextWorkspace === 'image' || nextWorkspace === 'video') && selectedHistory && options.preserveHistory) {
      handleSelectHistory(selectedHistory, { openWorkspace: false, adoptSession: true });
    }
    if (nextWorkspace !== 'history' && !options.preserveHistory) {
      setSelectedHistory(null);
    }
    setSelectedCase((current) => {
      if (!current) return current;
      if (nextWorkspace === 'video') return current.kind === 'video-inspiration' ? current : null;
      if (nextWorkspace === 'image') return current.kind === 'video-inspiration' ? null : current;
      return current;
    });
  }

  function handleNewSession() {
    if (sessionSaveRef.current.timer) {
      window.clearTimeout(sessionSaveRef.current.timer);
      sessionSaveRef.current.timer = null;
    }
    sessionSaveRef.current.lastPayload = '';
    clearDraft();
    const previousDeskSessionId = deskSessionId;
    const nextDeskSessionId = `desk-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    clearCurrentSessionCache(previousDeskSessionId);
    setCurrentSessionSnapshot(null);
    setRemoteSession(null);
    setSelectedCase(null);
    setSelectedHistory(null);
    setAppendTemplateRequest(null);
    setQuery('');
    setCategory('All');
    setActiveWorkspace('image');
    setDeskSessionId(nextDeskSessionId);
    const latestSession = loadSession() || session;
    const historyClient = createHistoryClient({ session: latestSession });
    historyClient.clearCurrentSession(nextDeskSessionId).catch(() => {});
  }

  async function refreshProfile() {
    if (!client || !session?.accessToken) return;
    const nextProfile = await client.profile().catch(() => profile);
    setProfile(nextProfile);
  }

  async function handleRequireLogin() {
    const ready = await hydrateSession();
    if (ready) return;
    window.location.href = getLoginUrl();
  }

  async function handleLogout() {
    try {
      await client?.logout?.();
    } catch {
      // Local session cleanup must still complete if the server is unavailable.
    }
    clearSession();
    setSession(null);
    setProfile(null);
    setApiKey(null);
    setKeys([]);
    setSiteData(EMPTY_SITE_DATA);
    setSelectedCase(null);
    setSelectedHistory(null);
    setHistoryItems(loadHistory('guest'));
    setHistoryStatus('idle');
    setModelOptions({ image: [], responses: [], video: [] });
    setModelsStatus('idle');
    setUsageSummary('');
  }

  async function handleSelectKey(nextKey) {
    try {
      const resolved = await client.resolveApiKey(nextKey);
      saveSelectedKeyId(resolved.id);
      setApiKey(resolved);
    } catch (error) {
      setModelSyncError({ code: error.message, message: t('statusMessages.selectKeyFailed', '读取 API Key 失败，请重试或在网关检查权限。'), retryable: true });
      setModelsStatus('error');
    }
  }

  function handleLanguageToggle() {
    setLanguage((current) => nextLanguage(current));
  }

  function handleSelectCase(item) {
    setSelectedHistory(null);
    setSelectedCase(item);
  }

  async function handleAppendTemplate(item) {
    setSelectedHistory(null);
    const resolved = await resolveLibraryCase(item, { updateSelection: false }).catch(() => item);
    const nextPrompt = resolved?.prompt || resolved?.promptPreview || item?.prompt || item?.promptPreview || item?.summary || '';
    if (!nextPrompt) return;
    setSelectedCase(resolved || item);
    setActiveWorkspace(!STUDIO_STANDALONE && (resolved || item)?.kind === 'video-inspiration' ? 'video' : 'image');
    setAppendTemplateRequest({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      prompt: nextPrompt
    });
  }

  async function handleCreateCommunityPrompt(item) {
    const historyClient = createHistoryClient({ session });
    let image = item.image;
    if (/^\/studio-api\/(?:community-prompts|library-assets)\//.test(image || '')) {
      const resolved = await historyClient.resolveAssetUrl(image);
      try { image = await prepareShareImage(resolved); }
      finally { if (resolved.startsWith('blob:')) URL.revokeObjectURL(resolved); }
    }
    const created = await historyClient.createCommunityPrompt({ ...item, image });
    if (!created) return;
    setSiteData((current) => ({
      ...(current || {}),
      totalCases: Math.max(Number(current?.totalCases || 0) + 1, (current?.cases || []).length + 1),
      categories: [...new Set([...(current?.categories || []), created.category].filter(Boolean))].sort(),
      cases: [created, ...((current?.cases || []).filter((caseItem) => String(caseItem.id) !== String(created.id)))]
    }));
    setCategory(created.category || 'Community Prompts');
    setActiveWorkspace('inspiration');
    setInspirationUploadOpen(false);
    setInspirationUploadDraft(null);
  }

  async function handleOpenCommunityShare(draft) {
    if (!session?.accessToken) {
      await handleRequireLogin();
      return;
    }
    setInspirationUploadDraft(draft || null);
    setInspirationUploadOpen(true);
  }

  async function handleReactTemplate(item, action) {
    try {
      if (action === 'copy' || action === 'share') {
        const resolved = await resolveLibraryCase(item, { updateSelection: false });
        if (action === 'share') {
          await handleOpenCommunityShare(buildCommunityInspirationDraft({
            url: resolved.image || '', title: resolved.title,
            meta: { ...resolved.generation, ...resolved, prompt: resolved.prompt }
          }));
          return;
        }
        if (resolved.prompt) await navigator.clipboard.writeText(resolved.prompt);
      }
      if (!String(item?.id || '').startsWith('share-')) return;
      const historyClient = createHistoryClient({ session });
      if (action === 'withdraw') {
        if (!window.confirm(t('gallery.withdrawConfirmation', '撤回这条公开分享？其他用户将无法继续查看，已下载或复制的内容无法收回。'))) return;
        await historyClient.withdrawCommunityPrompt(item.id);
        setSiteData((current) => current?.cases ? ({
          ...current,
          totalCases: Math.max(0, Number(current.totalCases || 0) - 1),
          cases: current.cases.filter((entry) => String(entry.id) !== String(item.id))
        }) : current);
        setSelectedCase((current) => String(current?.id) === String(item.id) ? null : current);
        return;
      }
      const updated = await historyClient.reactCommunityPrompt(item.id, action);
      if (!updated) return;
      setSiteData((current) => current?.cases ? ({
        ...current,
        cases: current.cases.map((caseItem) => String(caseItem.id) === String(updated.id) ? { ...caseItem, ...updated } : caseItem)
      }) : current);
    } catch (error) {
      window.alert(`${t('gallery.actionFailed', '操作未完成，请重试。')}\n${error?.message || ''}`);
    }
  }

  function handleToggleTemplateFavorite(item) {
    const key = templateKey(item);
    if (!key) return;
    setFavoriteTemplates((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      saveTemplateFavorites(next);
      return next;
    });
  }

  async function resolveLibraryCase(item, options = {}) {
    const updateSelection = options.updateSelection !== false;
    if (!session?.accessToken || item?.prompt || item?.staticLibrary) return item;
    const historyClient = createHistoryClient({ session });
    if (item?.kind === 'video-inspiration') {
      const resolvedInspiration = await historyClient.getVideoInspiration(item.id);
      if (!resolvedInspiration) return item;
      const nextCase = { ...item, ...resolvedInspiration };
      setSiteData((current) => {
        if (!current?.videoInspirations) return current;
        return {
          ...current,
          videoInspirations: current.videoInspirations.map((inspiration) => String(inspiration.id) === String(nextCase.id) ? nextCase : inspiration)
        };
      });
      if (updateSelection) {
        setSelectedCase((current) => (current && String(current.id) === String(nextCase.id) ? nextCase : current));
      }
      return nextCase;
    }
    const resolvedCase = await historyClient.getLibraryCase(item.id);
    if (!resolvedCase) return item;
    const nextCase = { ...item, ...resolvedCase };
    setSiteData((current) => {
      if (!current?.cases) return current;
      return {
        ...current,
        cases: current.cases.map((caseItem) => String(caseItem.id) === String(nextCase.id) ? nextCase : caseItem)
      };
    });
    if (updateSelection) {
      setSelectedCase((current) => (current && String(current.id) === String(nextCase.id) ? nextCase : current));
    }
    return nextCase;
  }

  function handleSelectHistory(item, options = {}) {
    const { openWorkspace = true, adoptSession = openWorkspace } = options;
    const cases = siteData?.cases || [];
    const matchedCase = item.case?.id ? cases.find((caseItem) => caseItem.id === item.case.id) : null;
    setSelectedCase(matchedCase || item.case || null);
    setSelectedHistory(item);
    if (adoptSession && item.sessionId && item.sessionId !== deskSessionId) {
      if (sessionSaveRef.current.timer) {
        window.clearTimeout(sessionSaveRef.current.timer);
        sessionSaveRef.current.timer = null;
      }
      sessionSaveRef.current.lastPayload = '';
      setRemoteSession(null);
      // Seed the snapshot synchronously from localStorage BEFORE flipping
      // deskSessionId, so CreationDesk (keyed by deskSessionId) remounts
      // with the restored canvas already in hand. The Phase-1 effect will
      // still run to merge the remote counterpart, but the desk no longer
      // starts from an empty canvas and flashes the wrong content.
      const seeded = loadCurrentSession(item.sessionId);
      setCurrentSessionSnapshot(seeded ? { ...seeded, sessionId: item.sessionId } : null);
      setDeskSessionId(item.sessionId);
    }
    if (openWorkspace) {
      setActiveWorkspace(!STUDIO_STANDALONE && (item.mode === 'video' || item.kind === 'video') ? 'video' : 'image');
    }
  }

  function handleHistoryAdd(item) {
    setSelectedHistory(null);
    const normalizedItem = { ...item, sessionId: item.sessionId || deskSessionId };
    setHistoryItems((current) => {
      const nextItems = [normalizedItem, ...current.filter((historyItem) => historyItem.id !== normalizedItem.id)].slice(0, LOCAL_HISTORY_LIMIT);
      saveHistory(nextItems, historyScope());
      return nextItems;
    });
    const latestSession = loadSession() || session;
    if (latestSession?.accessToken) setSession(latestSession);
    const historyClient = createHistoryClient({ session: latestSession });
    historyClient.saveRecord(normalizedItem)
      .then((savedRecord) => historyClient.resolveRecordAssets(savedRecord))
      .then((savedRecord) => {
        setHistoryItems((current) => {
          const nextItems = mergeHistoryRecords([savedRecord], current.filter((historyItem) => historyItem.id !== normalizedItem.id && historyItem.id !== savedRecord.id));
          saveHistory(nextItems, historyScopeFromIdentity(latestSession, profile));
          return nextItems;
        });
        setHistoryStatus('synced');
      })
      .catch(() => setHistoryStatus('local'));
  }

  function handleSessionSnapshot(snapshot) {
    setCurrentSessionSnapshot(snapshot);
    if (!remoteSessionReady) return;
    const latestSession = loadSession() || session;
    const payload = prepareCurrentSessionForServer(snapshot);
    if (!payload) return;
    const encoded = sessionSnapshotComparePayload(snapshot);
    if (sessionSaveRef.current.lastPayload === encoded) return;
    sessionSaveRef.current.lastPayload = encoded;
    if (sessionSaveRef.current.timer) window.clearTimeout(sessionSaveRef.current.timer);
    sessionSaveRef.current.timer = window.setTimeout(() => {
      const historyClient = createHistoryClient({ session: latestSession });
      historyClient.saveCurrentSession(payload)
        .then((savedSession) => {
          setRemoteSession((current) => {
            const currentUpdated = Date.parse(current?.updatedAt || '') || 0;
            const savedUpdated = Date.parse(savedSession?.updatedAt || '') || 0;
            return savedUpdated >= currentUpdated ? savedSession : current;
          });
        })
        .catch(() => {
          sessionSaveRef.current.lastPayload = '';
        });
    }, 800);
  }

  function handleDeleteHistory(recordId) {
    if (recordId && typeof recordId === 'object') {
      const recordIds = recordId.recordIds || [recordId.id];
      recordIds.forEach((id) => handleDeleteHistory(id));
      return;
    }
    setHistoryItems((current) => {
      const nextItems = current.filter((item) => item.id !== recordId);
      saveHistory(nextItems, historyScope());
      return nextItems;
    });
    deletePersistedHistory(recordId, historyScope());
    if (selectedHistory?.id === recordId || selectedHistory?.sessionId === recordId || selectedHistory?.recordIds?.includes?.(recordId)) setSelectedHistory(null);
    const latestSession = loadSession() || session;
    const historyClient = createHistoryClient({ session: latestSession });
    historyClient.deleteRecord(recordId).catch(() => setHistoryStatus('local'));
  }

  function handleClearHistory() {
    const scope = historyScope();
    saveHistory([], scope);
    clearPersistedHistory(scope);
    setHistoryItems([]);
    setSelectedHistory(null);
    const latestSession = loadSession() || session;
    const historyClient = createHistoryClient({ session: latestSession });
    historyClient.clearRecords().catch(() => setHistoryStatus('local'));
  }

  if (!STUDIO_GATEWAY_PROXY && bootError && libraryRequested && !siteData) {
    return <main className="studioError">{t('errors.loadFailedPrefix', '加载失败：')}{bootError}</main>;
  }

  if ((STUDIO_STANDALONE || STUDIO_GATEWAY_PROXY) && !session?.accessToken) {
    return <main className="studioError">{t('auth.redirectingToLogin', '正在前往登录...')}</main>;
  }

  return (
    <main>
      {STUDIO_GATEWAY_PROXY && bootError ? (
        <div className="libraryLockNotice" role="alert">
          <span>{bootError.startsWith('GATEWAY_') ? t('auth.gatewayReconnectNotice', '网关连接失效或暂时不可用，请检查凭据后重新连接。') : bootError}</span>
          {session?.gatewaySiteUrl ? <a href={session.gatewaySiteUrl} target="_blank" rel="noopener noreferrer">{t('auth.openGateway', '打开网关')}</a> : null}
          <button type="button" onClick={() => { window.location.href = getLoginUrl(); }}>{t('auth.reconnect', '重新连接')}</button>
        </div>
      ) : null}
      {isLibraryLocked ? (
        <div className="libraryLockNotice">
          <KeyRound size={15} />
          <span>{t('lock.protected', '受保护素材登录后加载，公开模板可继续使用。')}</span>
          <button type="button" onClick={handleRequireLogin}>{t('topbar.login', '登录')}</button>
        </div>
      ) : null}
      <Topbar
        profile={profile}
        apiKey={apiKey}
        providerSettings={providerSettings}
        isAuthenticated={Boolean(session?.accessToken)}
        activeWorkspace={activeWorkspace}
        onWorkspaceChange={handleWorkspaceChange}
        t={t}
        theme={theme}
        onLogin={handleRequireLogin}
        onLogout={handleLogout}
        onOpenSettings={() => setSettingsOpen(true)}
        onThemeToggle={() => setTheme((value) => (value === 'dark' ? 'light' : 'dark'))}
        workspaces={WORKSPACES}
        studioBackUrl={STUDIO_BACK_URL}
        imageGenerationRouteLabel={t('statusMessages.autoRoute', '自动选择')}
      />
      <div className={`studioLayout ${railCollapsed ? 'railCollapsed' : ''}`}>
        <LeftRail
          activeWorkspace={activeWorkspace}
          onWorkspaceChange={handleWorkspaceChange}
          onNewSession={handleNewSession}
          accountLabel={Boolean(session?.accessToken) ? (profile?.email || profile?.username || t('rail.loggedIn', '已登录用户')) : t('rail.notLoggedIn', '未登录')}
          accountDetail={Boolean(session?.accessToken)
            ? (STUDIO_STANDALONE
              ? (providerSettings.apiKeySource === 'manual'
                ? (providerSettings.manualGatewayBaseUrl ? t('rail.customProvider', '自定义接口') : t('rail.providerNotConfigured', '请配置 URL 与 Key'))
                : t('rail.serverManaged', 'Server managed'))
              : (apiKeyDisplay(apiKey) || t('rail.hiddenKey', 'Key 已隐藏')))
            : (providerSettings.apiKeySource === 'manual' && providerSettings.manualGatewayBaseUrl
              ? providerLabel(providerSettings, apiKey, t)
              : t('rail.notLoggedIn', '未登录'))}
          accountCredits={STUDIO_STANDALONE && creditsEnabled && profile?.credits
            ? Number(profile.credits.balance || 0).toLocaleString(language === 'en' ? 'en-US' : 'zh-CN')
            : null}
          isAdmin={STUDIO_STANDALONE && profile?.role === 'admin'}
          onOpenSettings={() => setSettingsOpen(true)}
          onOpenFirstRun={handleOpenFirstRun}
          onOpenBilling={() => setBillingOpen(true)}
          onOpenAdmin={() => { window.location.href = STUDIO_ADMIN_URL; }}
          onLogout={session?.accessToken ? handleLogout : undefined}
          theme={theme}
          onThemeToggle={() => setTheme((value) => (value === 'dark' ? 'light' : 'dark'))}
          currentLanguage={SUPPORTED_LANGUAGES.find((item) => item.value === language) || SUPPORTED_LANGUAGES[0]}
          onLanguageToggle={handleLanguageToggle}
          t={t}
          currentProject={currentProject}
          historyItems={historyItems}
          selectedHistoryId={selectedHistory?.id}
          onSelectHistory={handleSelectHistory}
          onDeleteHistory={handleDeleteHistory}
          onFocusCurrentProject={() => setCanvasFocusSignal((value) => value + 1)}
          collapsed={railCollapsed}
          onToggleCollapse={() => setRailCollapsed((value) => !value)}
          mobileOpen={mobileRailOpen}
          onCloseMobile={() => setMobileRailOpen(false)}
        />
        {workspaceIsDesk ? (
          <StudioErrorBoundary scope="panel" t={t}>
            <CreationDesk
              key={deskSessionId}
              sessionId={deskSessionId}
              activeWorkspace={activeWorkspace}
              selectedCase={selectedCase}
              selectedHistory={selectedHistory}
              onResolveCase={resolveLibraryCase}
              apiKey={apiKey}
              client={client}
              assistantClient={assistantClient}
              assistantProviderSettings={assistantProviderSettings}
              providerSettings={providerSettings}
              onProviderChange={handleProviderChange}
              providerProfiles={workspaceProviderProfiles}
              activeProviderProfileId={workspaceProviderId}
              onSelectProvider={handleSelectProvider}
              modelOptions={modelOptions}
              modelsStatus={modelsStatus}
              usageSummary={usageSummary}
              isAuthenticated={Boolean(session?.accessToken)}
              onRequireLogin={handleRequireLogin}
              onOpenSettings={() => setSettingsOpen(true)}
              onOpenMissingConnection={() => {
                if (!['completed', 'dismissed'].includes(loadFirstRunState())) handleOpenFirstRun();
                else setSettingsOpen(true);
              }}
              onProfileRefresh={refreshProfile}
              onHistoryAdd={handleHistoryAdd}
              remoteSession={remoteSession}
              remoteSessionReady={remoteSessionReady}
              persistenceKey={persistenceKey}
              onSessionSnapshot={handleSessionSnapshot}
              sessionSnapshot={currentSessionSnapshot}
              promptPresets={siteData?.promptPresets || PROMPT_PRESETS}
              appendTemplateRequest={appendTemplateRequest}
              onAppendTemplateConsumed={(requestId) => {
                setAppendTemplateRequest((current) => current?.id === requestId ? null : current);
              }}
              onOpenWorkspace={(workspace) => handleWorkspaceChange(workspace, { preserveHistory: true })}
              firstRunRequest={firstRunRequest}
              onFirstRunRequestConsumed={(requestId) => setFirstRunRequest((current) => current?.id === requestId ? null : current)}
              onShareResult={handleOpenCommunityShare}
              focusSignal={canvasFocusSignal}
              onOpenMobileRail={() => setMobileRailOpen(true)}
              canClientGenerationFallback={canUseClientGenerationFallback()}
              language={language}
              t={t}
            />
          </StudioErrorBoundary>
        ) : activeWorkspace === 'inspiration' ? (
          <StudioErrorBoundary scope="panel" t={t}>
            <React.Suspense fallback={null}>
              <GalleryWorkspacePanel
              type="inspiration"
              cases={visibleCases}
              categoryGroups={categoryGroups}
              selected={selectedCase}
              onSelect={handleSelectCase}
              query={query}
              setQuery={setQuery}
              category={category}
              setCategory={setCategory}
              totalCaseCount={siteData?.cases?.length || 0}
              loading={!siteData}
              videoInspirations={siteData?.videoInspirations || FALLBACK_VIDEO_INSPIRATIONS}
              historyItems={filteredHistoryItems}
              historyStatus={historyStatus}
              historyHasMore={historyNextOffset !== null}
              historyLoadingMore={historyLoadingMore}
              selectedHistoryId={selectedHistory?.id}
              onSelectHistory={handleSelectHistory}
              onDeleteHistory={handleDeleteHistory}
              onClearHistory={handleClearHistory}
              onLoadMoreHistory={handleLoadMoreHistory}
              favoriteTemplates={favoriteTemplates}
              showFavoritesOnly={showFavoritesOnly}
              onToggleFavoritesOnly={() => setShowFavoritesOnly((value) => !value)}
              onToggleTemplateFavorite={handleToggleTemplateFavorite}
              onReactTemplate={handleReactTemplate}
              onAppendTemplate={handleAppendTemplate}
              onOpenUpload={() => { setInspirationUploadDraft(null); setInspirationUploadOpen(true); }}
              onShareResult={handleOpenCommunityShare}
              licenseNotice={siteData?.license}
              onOpenWorkspace={(workspace) => handleWorkspaceChange(workspace, { preserveHistory: true })}
              onOpenMobileRail={() => setMobileRailOpen(true)}
              t={t}
            />
          </React.Suspense>
          </StudioErrorBoundary>
        ) : (
          <StudioErrorBoundary scope="panel" t={t}>
            <React.Suspense fallback={null}>
              <GalleryWorkspacePanel
              type="history"
              cases={visibleCases}
              categoryGroups={categoryGroups}
              selected={selectedCase}
              onSelect={handleSelectCase}
              query={query}
              setQuery={setQuery}
              category={category}
              setCategory={setCategory}
              totalCaseCount={siteData?.cases?.length || 0}
              loading={!siteData}
              videoInspirations={siteData?.videoInspirations || FALLBACK_VIDEO_INSPIRATIONS}
              historyItems={filteredHistoryItems}
              historyStatus={historyStatus}
              historyHasMore={historyNextOffset !== null}
              historyLoadingMore={historyLoadingMore}
              selectedHistoryId={selectedHistory?.id}
              onSelectHistory={(item) => handleSelectHistory(item, { openWorkspace: false })}
              onDeleteHistory={handleDeleteHistory}
              onClearHistory={handleClearHistory}
              onLoadMoreHistory={handleLoadMoreHistory}
              favoriteTemplates={favoriteTemplates}
              showFavoritesOnly={showFavoritesOnly}
              onToggleFavoritesOnly={() => setShowFavoritesOnly((value) => !value)}
              onToggleTemplateFavorite={handleToggleTemplateFavorite}
              onReactTemplate={handleReactTemplate}
              onAppendTemplate={handleAppendTemplate}
              onOpenUpload={() => { setInspirationUploadDraft(null); setInspirationUploadOpen(true); }}
              onShareResult={handleOpenCommunityShare}
              licenseNotice={siteData?.license}
              onOpenWorkspace={(workspace) => handleWorkspaceChange(workspace, { preserveHistory: true })}
              onCloseHistoryDetail={() => setSelectedHistory(null)}
              onOpenMobileRail={() => setMobileRailOpen(true)}
              t={t}
            />
          </React.Suspense>
          </StudioErrorBoundary>
        )}
      </div>
      <StudioAppModals
        firstRunOpen={firstRunOpen}
        handleCloseFirstRun={handleCloseFirstRun}
        handleFirstRunComplete={handleFirstRunComplete}
        handleFirstRunTestConnection={handleFirstRunTestConnection}
        platformCatalog={platformCatalog}
        handleFirstRunPlatformSelection={handleFirstRunPlatformSelection}
        settingsOpen={settingsOpen}
        setSettingsOpen={setSettingsOpen}
        settingsProps={{
          apiKey,
          keys,
          onSelectKey: handleSelectKey,
          providerSettings,
          onProviderChange: handleProviderChange,
          onSelectPlatformProvider: handleSelectPlatformProvider,
          providerProfiles: providerLibrary.profiles,
          activeProviderProfileId: workspaceProviderId,
          assistantProviderProfileId: assistantConfig.providerProfileId,
          assistantModel: assistantConfig.model,
          onAssistantConfigChange: handleAssistantConfigChange,
          onSelectProvider: handleSelectProvider,
          onSaveProvider: handleSaveProvider,
          onDeleteProvider: handleDeleteProvider,
          providerConnections,
          providerConnectionsEnabled: billingConfig.providerConnections?.enabled === true,
          onBindProvider: handleBindProviderConnection,
          onDeleteProviderConnection: handleDeleteProviderConnection,
          onTestProviderConnection: handleTestProviderConnection,
          modelOptions,
          modelsStatus,
          modelSyncError,
          onSyncModels: syncProviderModels,
          onTestActiveConnection: testActiveConnection,
          onOpenOnboarding: handleOpenFirstRun,
          isAuthenticated: Boolean(session?.accessToken),
          onLogin: handleRequireLogin
        }}
        billingOpen={billingOpen}
        setBillingOpen={setBillingOpen}
        setProfile={setProfile}
        client={client}
        profile={profile}
        billingConfig={billingConfig}
        inspirationUploadOpen={inspirationUploadOpen}
        setInspirationUploadOpen={setInspirationUploadOpen}
        inspirationUploadDraft={inspirationUploadDraft}
        setInspirationUploadDraft={setInspirationUploadDraft}
        handleCreateCommunityPrompt={handleCreateCommunityPrompt}
        t={t}
      />
    </main>
  );
}

createRoot(document.getElementById('studio-root')).render(
  <StudioErrorBoundary scope="root" onClearCache={clearCurrentSessionCache}>
    <StudioApp />
  </StudioErrorBoundary>
);

