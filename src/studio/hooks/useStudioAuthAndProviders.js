import { useEffect, useMemo, useRef, useState } from 'react';
import {
  bootstrapEmbeddedSession,
  clearSession,
  ensureDesktopWorkspaceToken,
  getLoginUrl,
  loadProviderSettings,
  loadSession,
  saveProviderSettings,
  saveSelectedKeyId,
  STUDIO_GATEWAY_PROXY,
  STUDIO_STANDALONE
} from '../../aiGatewayClient';
import { syncGatewayModels } from '../generation/modelSync.js';
import { providerModelSlots as providerModelSlotDefinitions } from '../providers/index.js';
import { platformModelOptions, platformModelSupports, platformProviderSettings } from '../providers/platformCatalog.js';
import { usePlatformCatalog } from '../providers/usePlatformCatalog.js';
import { createGatewayClient } from '../runtime/clients.js';
import { hasExistingWorkspaceStorage, saveFirstRunState, shouldOpenFirstRun } from '../util/firstRun.js';
import {
  assistantConfigForLibrary,
  createProviderProfileId,
  deleteProviderProfile,
  loadProviderLibrary,
  modelOptionsForProfile,
  providerSettingsFromProfile,
  saveProviderLibrary,
  upsertProviderProfile
} from '../util/providerLibrary.js';
import { connectionReady } from '../util/studioHelpers.js';
import { pushStudioToast } from '../util/toastBus.js';

function loadProviderWorkspaceState() {
  const legacySettings = loadProviderSettings();
  const library = loadProviderLibrary(legacySettings);
  const activeProfile = library.profiles.find((profile) => profile.id === library.activeProfileId) || library.profiles[0];
  const settings = legacySettings.apiKeySource === 'platform'
    ? legacySettings
    : activeProfile
      ? saveProviderSettings(providerSettingsFromProfile(activeProfile))
      : legacySettings;
  return {
    library: activeProfile ? { ...library, activeProfileId: activeProfile.id } : library,
    settings,
    modelOptions: settings.apiKeySource === 'platform'
      ? { image: [], video: [], responses: [] }
      : modelOptionsForProfile(activeProfile)
  };
}

/**
 * Owns workstation authentication state, provider profiles/connections,
 * gateway client instantiation, model synchronization, and first-run wizard state.
 */
export function useStudioAuthAndProviders({
  authorizingOnEntry,
  initialSession,
  localRuntimeDetected,
  settingsOpen,
  setSettingsOpen,
  setActiveWorkspace,
  onResetLibraryForLogout,
  t
}) {
  const [session, setSession] = useState(() => initialSession);
  const [profile, setProfile] = useState(() => initialSession?.user || null);
  const [creditsEnabled, setCreditsEnabled] = useState(false);
  const [billingConfig, setBillingConfig] = useState({
    credits: { enabled: false },
    recharge: { enabled: false, creditCodeEnabled: false, shopUrl: '' }
  });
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
  const [client, setClient] = useState(() => createGatewayClient({
    session: initialSession,
    providerSettings: initialProviderWorkspace.settings
  }));
  const [apiKey, setApiKey] = useState(null);
  const [keys, setKeys] = useState([]);
  const [firstRunOpen, setFirstRunOpen] = useState(false);
  const [firstRunRequest, setFirstRunRequest] = useState(null);
  const [authDialogOpen, setAuthDialogOpen] = useState(false);
  const [authDialogMode, setAuthDialogMode] = useState('login');
  const [authDialogReason, setAuthDialogReason] = useState('');
  const authDialogOnSuccessRef = useRef(null);
  const [bootError, setBootError] = useState('');
  const [modelOptions, setModelOptions] = useState(() => initialProviderWorkspace.modelOptions);
  const [modelsStatus, setModelsStatus] = useState('idle');
  const [modelSyncError, setModelSyncError] = useState(null);
  const [usageSummary, setUsageSummary] = useState('');
  const [embeddedAuthStatus, setEmbeddedAuthStatus] = useState(() => (authorizingOnEntry ? 'pending' : 'idle'));
  const embeddedAuthStatusRef = useRef(embeddedAuthStatus);
  embeddedAuthStatusRef.current = embeddedAuthStatus;
  const lastModelSyncAtRef = useRef(0);
  const modelsStatusRef = useRef(modelsStatus);
  modelsStatusRef.current = modelsStatus;
  const syncProviderModelsRef = useRef(null);

  const platformCatalog = usePlatformCatalog(client, STUDIO_STANDALONE && Boolean(session?.accessToken), settingsOpen);
  const workspaceProviderProfiles = [
    ...providerLibrary.profiles,
    ...platformCatalog.catalog.providers.map((provider) => ({
      id: `platform:${provider.id}`,
      name: `${provider.name} · ${t('platform.creditsTag', '平台积分')}`
    }))
  ];
  const workspaceProviderId = providerSettings.apiKeySource === 'platform'
    ? `platform:${providerSettings.platformProviderId}`
    : providerLibrary.activeProfileId;
  if (providerSettings.apiKeySource === 'platform' && !workspaceProviderProfiles.some((item) => item.id === workspaceProviderId)) {
    workspaceProviderProfiles.push({
      id: workspaceProviderId,
      name: `${providerSettings.providerName || t('platform.providerLabel', '平台供应商')} · ${t('platform.unavailableTag', '当前不可用')}`,
      disabled: true
    });
  }

  useEffect(() => {
    ensureDesktopWorkspaceToken();
  }, []);

  const assistantConfig = useMemo(() => assistantConfigForLibrary(providerLibrary), [providerLibrary]);
  const assistantProviderSettings = useMemo(() => {
    const selected = providerLibrary.profiles.find((item) => item.id === assistantConfig.providerProfileId);
    if (!selected) return providerSettings;
    const resolved = { ...providerSettingsFromProfile(selected), responsesModel: assistantConfig.model };
    const selectedManualIncomplete = resolved.apiKeySource === 'manual'
      && (!String(resolved.manualGatewayBaseUrl || '').trim() || !String(resolved.manualApiKey || '').trim());
    const activeManualReady = providerSettings.apiKeySource === 'manual'
      && Boolean(String(providerSettings.manualGatewayBaseUrl || '').trim() && String(providerSettings.manualApiKey || '').trim());
    if (selectedManualIncomplete && activeManualReady) {
      return { ...providerSettings, responsesModel: assistantConfig.model || providerSettings.responsesModel };
    }
    return resolved;
  }, [providerLibrary, assistantConfig.providerProfileId, assistantConfig.model, providerSettings]);
  const assistantClient = useMemo(() => createGatewayClient({
    session,
    providerSettings: assistantProviderSettings
  }), [session, assistantProviderSettings]);
  const assistantRoute = useMemo(() => {
    const profiles = providerLibrary.profiles || [];
    const selected = profiles.find((profile) => profile.id === assistantConfig.providerProfileId) || profiles[0] || null;
    const models = selected
      ? (selected.id === providerLibrary.activeProfileId
        ? (modelOptions.responses || [])
        : (modelOptionsForProfile(selected).responses || []))
      : [];
    const defaultModel = models[0]?.id
      || providerModelSlotDefinitions(selected?.providerId).find((slot) => slot.key === 'responsesModel')?.defaultModel
      || 'gpt-5.5';
    return {
      profiles: profiles.map((profile) => ({ id: profile.id, name: profile.name, providerId: profile.providerId })),
      providerProfileId: selected?.id || '',
      providerName: selected?.name || '',
      model: assistantConfig.model || defaultModel,
      defaultModel,
      models: models.map((item) => ({ id: item.id, label: item.label || item.id })),
      configured: Boolean(selected && (selected.apiKeySource !== 'manual' || (String(selected.manualGatewayBaseUrl || '').trim() && String(selected.manualApiKey || '').trim())))
    };
  }, [providerLibrary, assistantConfig.providerProfileId, assistantConfig.model, modelOptions.responses]);

  function applySettingsAndClient(nextSettings) {
    setProviderSettings(nextSettings);
    setClient((current) => {
      current.setProviderSettings(nextSettings);
      return current;
    });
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
    applySettingsAndClient(savedSettings);
    if (savedSettings.apiKeySource === 'platform') return;
    setProviderLibrary((current) => {
      const profileId = savedSettings.providerProfileId || current.activeProfileId;
      const currentProfile = current.profiles.find((item) => item.id === profileId);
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
      assistant: { ...current.assistant, ...nextConfig }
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
    if (connection) setProviderConnections((current) => current.map((item) => (item.id === connection.id ? connection : item)));
    return connection;
  }

  function handleSelectPlatformProvider(provider) {
    const nextSettings = saveProviderSettings(platformProviderSettings(provider));
    applySettingsAndClient(nextSettings);
    setModelOptions(platformModelOptions(provider));
    setModelsStatus('ready');
    setModelSyncError(null);
  }

  function handleSelectProvider(profileId) {
    if (profileId.startsWith('platform:')) {
      const provider = platformCatalog.catalog.providers.find((item) => `platform:${item.id}` === profileId);
      if (provider) handleSelectPlatformProvider(provider);
      return;
    }
    const targetProfile = providerLibrary.profiles.find((item) => item.id === profileId);
    if (!targetProfile) return;
    const nextSettings = saveProviderSettings(providerSettingsFromProfile(targetProfile));
    const nextLibrary = saveProviderLibrary({ ...providerLibrary, activeProfileId: targetProfile.id });
    setProviderLibrary(nextLibrary);
    applySettingsAndClient(nextSettings);
    setModelOptions(modelOptionsForProfile(targetProfile));
  }

  function handleSaveProvider({ id, name, settings, modelOptions: cachedModelOptions, activate = true } = {}) {
    const profileId = id || createProviderProfileId();
    const currentAssistant = assistantConfigForLibrary(providerLibrary);
    const currentAssistantProfile = providerLibrary.profiles.find((item) => item.id === currentAssistant.providerProfileId);
    const shouldAdoptAssistant = activate
      && settings?.apiKeySource === 'manual'
      && Boolean(String(settings?.manualGatewayBaseUrl || '').trim())
      && (!currentAssistantProfile || (currentAssistantProfile.apiKeySource === 'manual' && !String(currentAssistantProfile.manualGatewayBaseUrl || '').trim()));
    const nextLibrary = upsertProviderProfile({
      ...providerLibrary,
      activeProfileId: activate ? profileId : providerLibrary.activeProfileId,
      ...(shouldAdoptAssistant ? { assistant: { ...currentAssistant, providerProfileId: profileId } } : {})
    }, {
      id: profileId,
      name,
      settings: { ...settings, providerProfileId: profileId },
      modelOptions: cachedModelOptions
    });
    setProviderLibrary(nextLibrary);
    if (!activate) return;
    const targetProfile = nextLibrary.profiles.find((item) => item.id === profileId);
    const nextSettings = saveProviderSettings(providerSettingsFromProfile(targetProfile));
    applySettingsAndClient(nextSettings);
    setModelOptions(modelOptionsForProfile(targetProfile));
  }

  async function handleFirstRunComplete(input) {
    const reusableProfile = providerLibrary.profiles.length === 1 && !providerLibrary.profiles[0].manualGatewayBaseUrl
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
    setFirstRunRequest({ id: `first-run-${Date.now()}`, prompt: input.prompt, model: input.imageGenerationModel });
  }

  function handleCloseFirstRun() {
    saveFirstRunState('dismissed');
    setFirstRunOpen(false);
  }

  function handleFirstRunPlatformSelection({ providerId, model, mode }) {
    const provider = platformCatalog.catalog.providers.find((item) => item.id === providerId);
    const selected = provider?.models.find((item) => item.id === model);
    if (platformCatalog.status !== 'ready' || !platformCatalog.catalog.creditsEnabled || !platformModelSupports(selected, mode)) {
      throw new Error('PLATFORM_MODEL_UNAVAILABLE');
    }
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
    applySettingsAndClient(nextSettings);
    setModelOptions(modelOptionsForProfile(nextProfile));
  }

  function syncProviderModels(options = {}) {
    if (!options.silent || (!modelOptions?.image?.length && !modelOptions?.video?.length)) {
      setModelsStatus('loading');
    }
    return syncGatewayModels({
      session,
      providerSettings,
      apiKey,
      signal: options.signal,
      t
    })
      .then((result) => {
        lastModelSyncAtRef.current = Date.now();
        setModelOptions(result.modelOptions);
        setModelsStatus(result.modelsStatus);
        setModelSyncError(result.modelSyncError || null);
        setUsageSummary(result.usageSummary);
        if (providerSettings.apiKeySource === 'platform') return;
        setProviderLibrary((current) => {
          const profileId = current.activeProfileId || providerSettings.providerProfileId;
          const currentProfile = current.profiles.find((item) => item.id === profileId);
          if (!currentProfile) return current;
          return upsertProviderProfile(current, {
            id: currentProfile.id,
            name: currentProfile.name,
            settings: providerSettings,
            modelOptions: result.modelOptions
          });
        });
      })
      .catch((error) => {
        if (error?.name === 'AbortError') return;
        lastModelSyncAtRef.current = Date.now();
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

  async function refreshProfile() {
    if (!client || !session?.accessToken) return;
    const nextProfile = await client.profile().catch(() => profile);
    setProfile(nextProfile);
  }

  async function handleRequireLogin(options = {}) {
    const normalized = options && typeof options === 'object' && !('nativeEvent' in options) && !('preventDefault' in options)
      ? options
      : {};
    const ready = await hydrateSession();
    if (ready) {
      normalized.onSuccess?.();
      return true;
    }
    if (STUDIO_STANDALONE) {
      setAuthDialogMode(normalized.mode === 'register' || normalized.mode === 'reset' ? normalized.mode : 'login');
      setAuthDialogReason(String(normalized.reason || '').trim());
      authDialogOnSuccessRef.current = typeof normalized.onSuccess === 'function' ? normalized.onSuccess : null;
      setAuthDialogOpen(true);
      return false;
    }
    window.location.href = getLoginUrl();
    return false;
  }

  function handleCloseAuthDialog() {
    setAuthDialogOpen(false);
    setAuthDialogReason('');
    authDialogOnSuccessRef.current = null;
  }

  async function handleAuthDialogSuccess(nextSession) {
    const resolved = nextSession?.accessToken ? nextSession : loadSession();
    if (resolved?.accessToken) {
      setSession(resolved);
      setProfile(resolved.user || null);
      setClient(createGatewayClient({ session: resolved, providerSettings }));
    }
    const callback = authDialogOnSuccessRef.current;
    authDialogOnSuccessRef.current = null;
    setAuthDialogOpen(false);
    setAuthDialogReason('');
    pushStudioToast({
      title: t('toast.loginSuccess', '登录成功'),
      description: resolved?.user?.username || resolved?.user?.email || '',
      variant: 'success',
      durationMs: 2600
    });
    callback?.();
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
    setCreditsEnabled(false);
    setProviderConnections([]);
    if (STUDIO_STANDALONE && ['platform', 'linked'].includes(providerSettings.apiKeySource)) {
      const manualProfile = providerLibrary.profiles.find((item) => item.apiKeySource === 'manual');
      const fallbackSettings = saveProviderSettings(manualProfile
        ? providerSettingsFromProfile(manualProfile)
        : { ...providerSettings, apiKeySource: 'manual', platformProviderId: '', providerProfileId: '' });
      setProviderSettings(fallbackSettings);
      setClient(createGatewayClient({ session: null, providerSettings: fallbackSettings }));
    } else {
      setClient(createGatewayClient({ session: null, providerSettings }));
    }
    onResetLibraryForLogout?.();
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
      setModelSyncError({
        code: error.message,
        message: t('statusMessages.selectKeyFailed', '读取 API Key 失败，请重试或在网关检查权限。'),
        retryable: true
      });
      setModelsStatus('error');
    }
  }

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
    return () => { active = false; };
  }, [embeddedAuthStatus, providerSettings]);

  useEffect(() => {
    if (STUDIO_GATEWAY_PROXY && !session?.accessToken) {
      if (embeddedAuthStatus === 'pending') return;
      if (typeof window !== 'undefined' && window.self !== window.top) {
        setBootError('GATEWAY_AUTH_REQUIRED');
        try {
          window.parent.postMessage({ type: 'ohlao:studio:auth-required' }, window.location.origin);
        } catch {
          // Ignore cross-origin postMessage restrictions.
        }
        return;
      }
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

  syncProviderModelsRef.current = syncProviderModels;

  useEffect(() => {
    if (embeddedAuthStatusRef.current !== 'pending') {
      hydrateSession({ keepExisting: true });
    }
    const sync = (event) => {
      if (embeddedAuthStatusRef.current === 'pending') return;
      hydrateSession({ keepExisting: true });
      if (event?.type === 'visibilitychange' && document.visibilityState !== 'visible') return;
      const stale = Date.now() - lastModelSyncAtRef.current >= 15000;
      if (stale || ['fallback', 'error', 'empty'].includes(modelsStatusRef.current)) {
        syncProviderModelsRef.current?.({ silent: true });
      }
    };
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
      if (active) setBootError(error.message);
    });
    return () => { active = false; };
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

  return {
    session,
    profile,
    setProfile,
    creditsEnabled,
    setCreditsEnabled,
    billingConfig,
    providerConnections,
    providerLibrary,
    providerSettings,
    client,
    apiKey,
    keys,
    platformCatalog,
    workspaceProviderProfiles,
    workspaceProviderId,
    assistantConfig,
    assistantProviderSettings,
    assistantClient,
    assistantRoute,
    firstRunOpen,
    firstRunRequest,
    setFirstRunRequest,
    authDialogOpen,
    authDialogMode,
    authDialogReason,
    embeddedAuthStatus,
    handleCloseAuthDialog,
    handleAuthDialogSuccess,
    bootError,
    setBootError,
    modelOptions,
    modelsStatus,
    modelSyncError,
    usageSummary,
    refreshProfile,
    handleRequireLogin,
    handleLogout,
    handleSelectKey,
    handleProviderChange,
    handleAssistantConfigChange,
    handleBindProviderConnection,
    handleDeleteProviderConnection,
    handleTestProviderConnection,
    handleSelectProvider,
    handleSelectPlatformProvider,
    handleSaveProvider,
    handleDeleteProvider,
    handleFirstRunComplete,
    handleCloseFirstRun,
    handleFirstRunPlatformSelection,
    handleOpenFirstRun,
    syncProviderModels,
    testActiveConnection,
    handleFirstRunTestConnection
  };
}
