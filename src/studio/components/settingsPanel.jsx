import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Bot, Check, Eye, EyeOff, KeyRound, Link2, Palette, Pencil, Plus, RefreshCw, Rocket, Save, Search, Server, Trash2, UserRound, X } from 'lucide-react';
import { bindDialogFocusTrap } from '../util/focusTrap.js';
import { Select } from '../../ui/index.js';
import '../../styles/studio.provider-settings.css';
import '../../styles/studio.provider-settings-responsive.css';
import '../../styles/studio.provider-settings-sync.css';
import '../../styles/studio.provider-library.css';
import '../../styles/studio.provider-connections.css';

import { getConfiguredBaseUrls, STUDIO_STANDALONE } from '../../aiGatewayClient';
import {
  DEFAULT_MANUAL_IMAGE_PROVIDER_ID,
  DEFAULT_PROVIDER_CONNECTION_TYPE,
  getImageProvider,
  orderedImageProviders,
  providerAccountBindingTypes,
  providerConnectionTypeLabel,
  providerForConnectionType,
  providerModelSlots as providerModelSlotDefinitions,
  QUICK_PROVIDER_PRESETS
} from '../providers/index.js';
import {
  apiKeyDisplay,
  apiKeyMeta,
  defaultProviderGatewayBaseUrl,
  usesGatewayAccount
} from '../util/providerSettings.js';
import { modelOptionsForProfile, providerSettingsFromProfile } from '../util/providerLibrary.js';
import { normalizeProviderEndpoint } from '../util/urlNormalize.js';
import { normalizeForgivingInput } from '../util/uxPrimitives.js';
import { PlatformProviderPicker } from './platformProviderPicker.jsx';
import { SettingsAccountTab, SettingsAppearanceTab } from './SettingsExtraSections.jsx';

const MANUAL_MODEL_OPTION = '__manual_model__';

function normalizedModelOptions(items) {
  return (Array.isArray(items) ? items : [])
    .map((item) => {
      if (typeof item === 'string') return { id: item, label: item };
      const id = String(item?.id || item?.name || item?.model || '').trim();
      return id ? { id, label: String(item?.label || id).trim() || id } : null;
    })
    .filter(Boolean)
    .filter((item, index, list) => list.findIndex((candidate) => candidate.id === item.id) === index);
}

function ModelSettingControl({ value, options, placeholder, onChange, t }) {
  const current = String(value || '');
  const choices = normalizedModelOptions(options);
  const hasChoices = choices.length > 0;
  const currentIsSynced = choices.some((item) => item.id === current);

  if (!hasChoices) {
    return <input value={current} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} />;
  }

  return (
    <>
      <Select
        value={currentIsSynced ? current : MANUAL_MODEL_OPTION}
        onChange={(event) => onChange(event.target.value === MANUAL_MODEL_OPTION ? '' : event.target.value)}
        aria-label={t('settings.modelSelection', '模型选择')}
      >
        {current && !currentIsSynced ? <option value={MANUAL_MODEL_OPTION}>{current}</option> : null}
        {choices.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
        <option value={MANUAL_MODEL_OPTION}>{t('settings.modelManualChoice', '手动填写模型名')}</option>
      </Select>
      {!currentIsSynced ? (
        <input
          value={current}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder}
          aria-label={t('settings.customModelId', '自定义模型 ID')}
        />
      ) : null}
    </>
  );
}

function providerModelDefaults(provider) {
  const defaults = {
    imageGenerationModel: '',
    imageEditModel: '',
    videoModel: '',
    videoGatewayBaseUrl: '',
    responsesModel: ''
  };
  for (const slot of provider?.descriptor?.modelSlots || []) {
    if (slot.key in defaults) defaults[slot.key] = slot.defaultModel || '';
  }
  return defaults;
}

function blankProviderSettings(providerId = DEFAULT_MANUAL_IMAGE_PROVIDER_ID) {
  const provider = getImageProvider(providerId, 'manual');
  return {
    providerProfileId: '',
    providerId: provider?.id || providerId,
    apiKeySource: 'manual',
    manualApiKey: '',
    manualGatewayBaseUrl: '',
    ...providerModelDefaults(provider),
    partialImages: 2
  };
}

function fallbackProviderName({ activePreset, providerLabel, gatewayUrl }) {
  if (activePreset?.defaultName) return activePreset.defaultName;
  try {
    const host = new URL(String(gatewayUrl || '').trim()).hostname.replace(/^www\./, '');
    if (host) return host;
  } catch {
    // Fall back to provider label when URL is omitted or malformed.
  }
  return String(providerLabel || '').trim() || 'Provider';
}

function profileEndpoint(profile, t) {
  return profile.manualGatewayBaseUrl || profile.providerId || t('settings.endpointNotSet', '未配置地址');
}

export function SettingsPanel({
  dialogState,
  gatewayAuthState,
  profileLibraryState,
  assistantState,
  connectionSyncState,
  workspacePrefsState = {},
  t
}) {
  const { open, initialView = 'library', onClose, onOpenOnboarding } = dialogState;
  const {
    isAuthenticated, onLogin, apiKey, keys, onSelectKey, providerSettings, onProviderChange,
    platformCatalog, onSelectPlatformProvider, providerConnections = [],
    providerConnectionsEnabled = false, onBindProvider, onDeleteProviderConnection,
    onTestProviderConnection
  } = gatewayAuthState;
  const {
    providerProfiles = [], activeProviderProfileId, onSelectProvider, onSaveProvider, onDeleteProvider
  } = profileLibraryState;
  const {
    assistantProviderProfileId = '', assistantModel = '', onAssistantConfigChange
  } = assistantState;
  const {
    modelOptions = { image: [], responses: [], video: [] },
    modelsStatus = 'idle', modelSyncError = null, onSyncModels, onTestActiveConnection
  } = connectionSyncState;
  const [selectedProfileId, setSelectedProfileId] = useState('');
  const [draft, setDraft] = useState(providerSettings);
  const [draftName, setDraftName] = useState('');
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [bindingProviderType, setBindingProviderType] = useState(DEFAULT_PROVIDER_CONNECTION_TYPE);
  const [bindingBaseUrl, setBindingBaseUrl] = useState('');
  const [bindingIdentifier, setBindingIdentifier] = useState('');
  const [bindingPassword, setBindingPassword] = useState('');
  const [bindingBusy, setBindingBusy] = useState(false);
  const [bindingFeedback, setBindingFeedback] = useState('');
  const [activePresetId, setActivePresetId] = useState('');
  const [showSecret, setShowSecret] = useState(false);
  const [activeSection, setActiveSection] = useState('providers');
  const [connectionTestState, setConnectionTestState] = useState({ status: 'idle', latencyMs: 0, modelCount: 0, error: '' });
  const directModeRef = useRef(false);
  const openMode = typeof initialView === 'string' ? initialView : 'library';

  const activeId = activeProviderProfileId || providerSettings.providerProfileId || providerProfiles[0]?.id || '';
  const selectedProfile = providerProfiles.find((profile) => profile.id === selectedProfileId) || null;
  const currentProvider = getImageProvider(draft.providerId, draft.apiKeySource);
  const providerDescriptor = currentProvider?.descriptor || {};
  const providerChoices = orderedImageProviders()
    .filter((provider) => !STUDIO_STANDALONE || provider.authMode === 'manual')
    .map((provider) => ({ ...provider, nextApiKeySource: provider.authMode }));
  const selectedModels = selectedProfileId
    ? selectedProfileId !== activeId
      ? modelOptionsForProfile(selectedProfile)
      : modelOptions
    : { image: [], responses: [], video: [] };
  const baseUrlPlaceholder = providerDescriptor.baseUrlExample || defaultProviderGatewayBaseUrl(draft);
  const generationModelSlots = new Set((providerDescriptor.modelSlots || [])
    .map((slot) => slot.key)
    .filter((key) => key !== 'responsesModel'));
  const accountBindingTypes = STUDIO_STANDALONE ? providerAccountBindingTypes(currentProvider) : [];
  const supportsAccountBinding = accountBindingTypes.length > 0;
  const usesLinkedProvider = draft.apiKeySource === 'linked';
  const compatibleProviderConnections = providerConnections.filter((connection) => accountBindingTypes.includes(connection.providerType));
  const filteredProfiles = useMemo(() => {
    const query = String(search || '').trim().toLowerCase();
    if (!query) return providerProfiles;
    return providerProfiles.filter((profile) => `${profile.name} ${profile.manualGatewayBaseUrl} ${profile.providerId}`.toLowerCase().includes(query));
  }, [providerProfiles, search]);
  // Assistant routing is a library-level choice. Every saved provider can be
  // selected here; the selected provider's synced response models remain the
  // source for the model control, with manual entry as the fallback.
  const assistantProfiles = providerProfiles;
  const assistantProfile = assistantProfiles.find((profile) => profile.id === assistantProviderProfileId)
    || assistantProfiles[0]
    || null;
  const assistantModels = assistantProfile?.id === activeId
    ? modelOptions.responses
    : modelOptionsForProfile(assistantProfile).responses;
  const assistantModelDefault = assistantModels[0]?.id
    || providerModelSlotDefinitions(assistantProfile?.providerId).find((slot) => slot.key === 'responsesModel')?.defaultModel
    || '';
  const isActiveDraft = Boolean(editing && selectedProfileId && selectedProfileId === activeId);
  const gatewayAccountDisabled = draft.apiKeySource === 'manual';
  const dialogRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    return bindDialogFocusTrap(dialogRef.current, {
      onEscape: (event) => {
        event.preventDefault();
        onClose();
      }
    });
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    setFeedback('');
    setShowSecret(false);
    setBindingProviderType(DEFAULT_PROVIDER_CONNECTION_TYPE);
    setBindingBaseUrl('');
    setBindingIdentifier('');
    setBindingPassword('');
    setBindingBusy(false);
    setBindingFeedback('');
    setActivePresetId('');
    setActiveSection('providers');
    setConnectionTestState({ status: 'idle', latencyMs: 0, modelCount: 0, error: '' });
    if (openMode === 'edit-active') {
      const targetProfile = providerProfiles.find((profile) => profile.id === activeId) || providerProfiles[0] || null;
      directModeRef.current = true;
      if (targetProfile) {
        setSelectedProfileId(targetProfile.id);
        setDraft(providerSettingsFromProfile(targetProfile));
        setDraftName(targetProfile.name);
        setEditing(true);
      } else {
        setSelectedProfileId('');
        setDraft(blankProviderSettings());
        setDraftName('');
        setEditing(true);
      }
      return;
    }
    if (openMode === 'create') {
      directModeRef.current = true;
      setSelectedProfileId('');
      setDraft(blankProviderSettings());
      setDraftName('');
      setEditing(true);
      return;
    }
    directModeRef.current = false;
    setSelectedProfileId('');
    setDraft(blankProviderSettings());
    setDraftName('');
    setEditing(false);
  }, [open, openMode]);

  if (!open) return null;

  const modelSyncLabel = modelsStatus === 'loading'
    ? t('settings.modelsSyncing', '正在从上游同步模型')
    : modelsStatus === 'ready'
      ? t('settings.modelsSynced', '上游模型已同步')
      : modelsStatus === 'fallback'
        ? t('settings.modelsFallback', '未读取到上游模型，暂用默认列表')
        : modelsStatus === 'empty'
          ? t('settings.modelsEmpty', '上游返回了空模型列表')
          : t('settings.modelsIdle', '填写接口和密钥后自动同步模型');
  const modelSyncMeta = STUDIO_STANDALONE
    ? t('settings.studioModelsSyncMeta', '图片 {image} · 提示词 {responses}', {
      image: selectedModels.image?.length || 0,
      responses: selectedModels.responses?.length || 0
    })
    : t('settings.modelsSyncMeta', '图片 {image} · 对话 {responses} · 视频 {video}', {
      image: selectedModels.image?.length || 0,
      responses: selectedModels.responses?.length || 0,
      video: selectedModels.video?.length || 0
    });
  const modelSyncErrorLabel = modelSyncError
    ? t(`settings.modelSyncErrors.${modelSyncError.code || 'unknown'}`, t('settings.modelSyncErrors.unknown', '模型同步失败'))
    : '';
  const modelSyncErrorDetails = modelSyncError
    ? [
      modelSyncError.status ? `HTTP ${modelSyncError.status}` : '',
      modelSyncError.endpoint || '',
      modelSyncError.message || ''
    ].filter(Boolean).join(' · ')
    : '';

  const updateDraft = (patch) => {
    setDraft((current) => ({ ...current, ...patch }));
    setFeedback('');
    setEditing(true);
  };

  const handleProviderTypeChange = (providerId) => {
    const nextProvider = providerChoices.find((provider) => provider.id === providerId) || providerChoices[0];
    setBindingProviderType(providerAccountBindingTypes(nextProvider)[0] || DEFAULT_PROVIDER_CONNECTION_TYPE);
    setActivePresetId('');
    setConnectionTestState({ status: 'idle', latencyMs: 0, modelCount: 0, error: '' });
    updateDraft({
      providerProfileId: selectedProfileId ? draft.providerProfileId : '',
      providerId: nextProvider.id,
      apiKeySource: nextProvider.nextApiKeySource,
      ...providerModelDefaults(nextProvider)
    });
  };

  const applyQuickPreset = (preset) => {
    const nextProvider = providerChoices.find((provider) => provider.id === preset.providerId) || providerChoices[0];
    if (!nextProvider) return;
    setBindingProviderType(providerAccountBindingTypes(nextProvider)[0] || DEFAULT_PROVIDER_CONNECTION_TYPE);
    setActivePresetId(preset.id);
    setConnectionTestState({ status: 'idle', latencyMs: 0, modelCount: 0, error: '' });
    const defaults = providerModelDefaults(nextProvider);
    updateDraft({
      providerProfileId: '',
      providerId: nextProvider.id,
      apiKeySource: nextProvider.nextApiKeySource,
      manualGatewayBaseUrl: preset.baseUrl || '',
      ...defaults,
      imageGenerationModel: preset.imageGenerationModel || defaults.imageGenerationModel,
      imageEditModel: preset.imageEditModel || defaults.imageEditModel
    });
  };

  const selectProfileForEditing = (profile) => {
    setSelectedProfileId(profile.id);
    setDraft(providerSettingsFromProfile(profile));
    setDraftName(profile.name);
    setFeedback('');
    setActivePresetId('');
    setConnectionTestState({ status: 'idle', latencyMs: 0, modelCount: 0, error: '' });
    setEditing(true);
  };

  const handleNewProvider = () => {
    setSelectedProfileId('');
    setDraft(blankProviderSettings());
    setDraftName('');
    setFeedback('');
    setBindingFeedback('');
    setActivePresetId('');
    setConnectionTestState({ status: 'idle', latencyMs: 0, modelCount: 0, error: '' });
    setEditing(true);
  };

  const selectBoundConnection = (connection) => {
    updateDraft({
      providerProfileId: connection.id,
      providerId: providerForConnectionType(connection.providerType)?.id || currentProvider?.id || DEFAULT_MANUAL_IMAGE_PROVIDER_ID,
      apiKeySource: 'linked',
      providerName: connection.externalUsername || connection.baseUrl,
      manualApiKey: '',
      manualGatewayBaseUrl: ''
    });
    if (!draftName.trim()) setDraftName(connection.externalUsername || connection.baseUrl || t('settings.boundProvider', '绑定供应商'));
    setBindingFeedback('');
  };

  const handleBindProvider = async () => {
    if (!bindingBaseUrl.trim() || !bindingIdentifier.trim() || !bindingPassword) {
      setBindingFeedback(t('settings.providerBindingRequired', '请填写地址、账号和密码。'));
      return;
    }
    setBindingBusy(true);
    setBindingFeedback('');
    try {
      const connection = await onBindProvider?.({
        providerType: bindingProviderType,
        baseUrl: bindingBaseUrl.trim(),
        identifier: bindingIdentifier.trim(),
        password: bindingPassword
      });
      if (!connection) throw new Error('PROVIDER_CONNECTION_EMPTY');
      selectBoundConnection(connection);
      setBindingPassword('');
      setBindingFeedback(t('settings.providerBindingSuccess', '账号已绑定，请保存供应商配置。'));
    } catch (error) {
      setBindingFeedback(String(error?.message || 'PROVIDER_BIND_FAILED'));
    } finally {
      setBindingBusy(false);
    }
  };

  const handleRemoveBoundConnection = async (connection) => {
    if (!window.confirm(t('settings.deleteProviderConnectionConfirm', '解除这个账号绑定？'))) return;
    try {
      await onDeleteProviderConnection?.(connection.id);
      if (draft.providerProfileId === connection.id) {
        updateDraft({ providerProfileId: '', apiKeySource: 'manual', providerId: DEFAULT_MANUAL_IMAGE_PROVIDER_ID });
      }
    } catch (error) {
      setBindingFeedback(String(error?.message || 'PROVIDER_UNBIND_FAILED'));
    }
  };

  const handleTestBoundConnection = async (connection) => {
    setBindingFeedback('');
    try {
      await onTestProviderConnection?.(connection.id);
      setBindingFeedback(t('settings.providerConnectionTested', '连接测试成功。'));
    } catch (error) {
      setBindingFeedback(String(error?.message || 'PROVIDER_CONNECTION_TEST_FAILED'));
    }
  };

  const handleSave = () => {
    const normalizedGatewayUrl = draft.apiKeySource === 'manual'
      ? normalizeProviderEndpoint(draft.manualGatewayBaseUrl, draft.providerId).url
      : draft.manualGatewayBaseUrl;
    if (draft.apiKeySource === 'manual' && !String(normalizedGatewayUrl || '').trim()) {
      setFeedback(t('settings.providerUrlRequired', '请先填写接口地址。'));
      return;
    }
    if (draft.apiKeySource === 'linked' && !String(draft.providerProfileId || '').trim()) {
      setFeedback(t('settings.providerConnectionRequired', '请先绑定供应商账号。'));
      return;
    }
    const activePreset = QUICK_PROVIDER_PRESETS.find((item) => item.id === activePresetId) || null;
    const providerLabel = t(`providers.${draft.providerId}`, currentProvider?.label || draft.providerId);
    const name = String(draftName || '').trim() || fallbackProviderName({
      activePreset,
      providerLabel,
      gatewayUrl: normalizedGatewayUrl
    });
    const nextDraft = { ...draft, manualGatewayBaseUrl: normalizedGatewayUrl };
    if (normalizedGatewayUrl !== draft.manualGatewayBaseUrl) {
      setDraft(nextDraft);
    }
    const profileId = selectedProfileId || nextDraft.providerProfileId || '';
    const sameEndpointConfig = profileId === providerSettings.providerProfileId
      && nextDraft.providerId === providerSettings.providerId
      && nextDraft.apiKeySource === providerSettings.apiKeySource
      && nextDraft.manualGatewayBaseUrl === providerSettings.manualGatewayBaseUrl
      && nextDraft.manualApiKey === providerSettings.manualApiKey;
    onSaveProvider?.({
      id: profileId,
      name,
      settings: { ...nextDraft, providerProfileId: profileId },
      activate: true
    });
    if (sameEndpointConfig && nextDraft.manualGatewayBaseUrl && modelsStatus !== 'ready') {
      onSyncModels?.();
    }
    setFeedback(t('settings.providerSaved', '供应商已保存并启用。'));
    setActivePresetId('');
    setShowSecret(false);
    setConnectionTestState({ status: 'idle', latencyMs: 0, modelCount: 0, error: '' });
    if (directModeRef.current) {
      directModeRef.current = false;
      onClose();
      return;
    }
    setEditing(false);
  };

  const handleActivate = (profile) => {
    onSelectProvider?.(profile.id);
    setSelectedProfileId('');
    setDraft(blankProviderSettings());
    setDraftName('');
    setActivePresetId('');
    setConnectionTestState({ status: 'idle', latencyMs: 0, modelCount: 0, error: '' });
    setFeedback(t('settings.providerActivated', '已切换到该供应商。'));
    setEditing(false);
  };

  const handleDelete = (profile) => {
    if (providerProfiles.length <= 1) {
      setFeedback(t('settings.providerKeepOne', '至少保留一个供应商。'));
      return;
    }
    if (!window.confirm(t('settings.deleteProviderConfirm', '确定删除“{name}”？', { name: profile.name }))) return;
    onDeleteProvider?.(profile.id);
    setSelectedProfileId('');
    setDraft(blankProviderSettings());
    setDraftName('');
    setActivePresetId('');
    setConnectionTestState({ status: 'idle', latencyMs: 0, modelCount: 0, error: '' });
    setEditing(false);
  };

  const handleCancelEditing = (closeIfDirect = true) => {
    setSelectedProfileId('');
    setDraft(blankProviderSettings());
    setDraftName('');
    setFeedback('');
    setActivePresetId('');
    setShowSecret(false);
    setConnectionTestState({ status: 'idle', latencyMs: 0, modelCount: 0, error: '' });
    if (closeIfDirect && directModeRef.current) {
      directModeRef.current = false;
      onClose();
      return;
    }
    directModeRef.current = false;
    setEditing(false);
  };

  const handleAssistantProviderChange = (providerProfileId) => {
    const profile = assistantProfiles.find((item) => item.id === providerProfileId);
    const options = profile?.id === activeId ? modelOptions.responses : modelOptionsForProfile(profile).responses;
    const model = options[0]?.id
      || providerModelSlotDefinitions(profile?.providerId).find((slot) => slot.key === 'responsesModel')?.defaultModel
      || '';
    setFeedback('');
    onAssistantConfigChange?.({ providerProfileId, model });
  };

  return (
    <div className="settingsOverlay" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section
        ref={dialogRef}
        tabIndex={-1}
        className={`settingsDialog ${editing ? 'isEditingView' : 'isCenterView'}`}
        role="dialog"
        aria-modal="true"
        aria-label={STUDIO_STANDALONE ? t('settings.serviceTitle', '生成服务') : t('settings.title', '连接')}
      >
        <div className={`settingsTitle ${editing ? 'isEditing' : ''}`}>
          {editing ? (
            <button type="button" className="providerEditorBack" onClick={() => handleCancelEditing(false)} aria-label={t('settings.backToLibrary', '返回供应商库')} title={t('settings.backToLibrary', '返回供应商库')}>
              <ArrowLeft size={17} />
            </button>
          ) : null}
          <div className="settingsTitleText">
            <h2>{editing
              ? selectedProfile
                ? t('settings.providerEditor', '编辑供应商')
                : t('settings.providerEditorNew', '新增供应商')
              : STUDIO_STANDALONE
                ? t('settings.centerTitle', '设置中心')
                : t('settings.title', '连接')}</h2>
          </div>
          <button type="button" className="iconButton" onClick={onClose} aria-label={t('settings.close', '关闭')} title={t('settings.close', '关闭')}><X size={17} /></button>
        </div>

        {!editing ? (
          <div className="settingsCenterLayout">
            <nav className="settingsNavRail" role="tablist" aria-label={t('settings.centerSections', '设置分类')}>
              {[
                { id: 'providers', label: t('settings.tabProviders', '模型与供应商'), icon: Server },
                { id: 'appearance', label: t('settings.tabAppearance', '外观与语言'), icon: Palette },
                { id: 'account', label: t('settings.tabAccount', '账号与指引'), icon: UserRound }
              ].map((tab) => {
                const Icon = tab.icon;
                const active = activeSection === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    className={`settingsNavItem ${active ? 'isActive' : ''}`}
                    onClick={() => setActiveSection(tab.id)}
                  >
                    <Icon size={15} aria-hidden="true" />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="settingsCenterBody" role="tabpanel">
              {activeSection === 'providers' ? (
                <>
                  {STUDIO_STANDALONE && !isAuthenticated ? (
                    <div className="settingsGuestBanner">
                      <div className="settingsGuestBannerCopy">
                        <strong>{t('settings.guestByokTitle', '访客模式 · 自有 API Key 免注册')}</strong>
                        <span>{t('settings.guestByokHint', '填入接口地址与密钥即可直接生图与同步模型；如需云端历史同步或平台积分，可随时登录。')}</span>
                      </div>
                      {onLogin ? (
                        <button
                          type="button"
                          className="settingsGuestLoginButton"
                          onClick={() => {
                            onClose();
                            onLogin();
                          }}
                        >
                          <KeyRound size={14} />
                          {t('settings.guestLoginAction', '登录 / 注册')}
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                  {STUDIO_STANDALONE && platformCatalog ? <PlatformProviderPicker {...platformCatalog} selectedId={providerSettings.apiKeySource === 'platform' ? providerSettings.platformProviderId : ''} onSelect={onSelectPlatformProvider} onRefresh={platformCatalog.refresh} t={t} /> : null}
                  <section className="providerLibrary" aria-label={t('settings.libraryTitle', '供应商库')}>
                    <div className="providerLibraryHead">
                      <div>
                        <strong>{t('settings.libraryTitle', '供应商库')}</strong>
                        <span>{t('settings.libraryCount', '{count} 个已保存供应商', { count: providerProfiles.length })}</span>
                      </div>
                      <div className="providerLibraryHeadActions">
                        {onOpenOnboarding ? <button type="button" className="providerLibraryStartButton" onClick={onOpenOnboarding}>
                          <Rocket size={14} />
                          {t('settings.quickStart', '快速开始')}
                        </button> : null}
                        <button type="button" className="providerLibraryNewButton" onClick={handleNewProvider}>
                          <Plus size={14} />
                          {t('settings.newProvider', '新增供应商')}
                        </button>
                      </div>
                    </div>
                    <label className="providerLibrarySearch">
                      <Search size={15} />
                      <input className="iasEmbeddedInput" value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t('settings.providerSearch', '搜索名称、地址或类型')} aria-label={t('settings.providerSearch', '搜索供应商')} />
                    </label>
                    <div className="providerLibraryList">
                      {filteredProfiles.length ? filteredProfiles.map((profile) => {
                        const active = profile.id === activeId;
                        const selected = profile.id === selectedProfileId;
                        return (
                          <article className={`providerLibraryItem ${active ? 'isActive' : ''} ${selected ? 'isSelected' : ''}`} key={profile.id}>
                            <button type="button" className="providerLibraryItemMain" onClick={() => selectProfileForEditing(profile)}>
                              <span className="providerLibraryItemIcon"><Server size={15} /></span>
                              <span className="providerLibraryItemText">
                                <strong>{profile.name}</strong>
                                <small>{t(`providers.${profile.providerId}`, getImageProvider(profile.providerId, profile.apiKeySource)?.label || profile.providerId)} · {profileEndpoint(profile, t)}</small>
                              </span>
                              {active ? <span className="providerLibraryActive"><Check size={13} />{t('settings.activeProvider', '使用中')}</span> : null}
                            </button>
                            <div className="providerLibraryItemActions">
                              {!active ? <button type="button" onClick={() => handleActivate(profile)} aria-label={t('settings.useProvider', '使用供应商')} title={t('settings.useProvider', '使用供应商')}><Check size={14} /></button> : null}
                              <button type="button" onClick={() => selectProfileForEditing(profile)} aria-label={t('settings.editProvider', '编辑供应商')} title={t('settings.editProvider', '编辑供应商')}><Pencil size={14} /></button>
                              <button type="button" className="danger" onClick={() => handleDelete(profile)} aria-label={t('settings.deleteProvider', '删除供应商')} title={t('settings.deleteProvider', '删除供应商')}><Trash2 size={14} /></button>
                            </div>
                          </article>
                        );
                      }) : (
                        <div className="providerLibraryEmpty">{t('settings.noProviders', '还没有保存的供应商。')}</div>
                      )}
                    </div>
                    <section className="providerAssistantRoute" aria-label={t('settings.assistantRoute', 'AI 优化与审片模型（独立）')}>
                      <div className="providerAssistantRouteHead">
                        <span><Bot size={15} /></span>
                        <div className="providerAssistantRouteHeadText">
                          <strong>{t('settings.assistantRoute', 'AI 优化与审片模型（独立）')}</strong>
                          <small>{t('settings.assistantRouteHint', '用于提示词优化、参考图反推与 AI 达标调优审片，与生图模型独立')}</small>
                        </div>
                      </div>
                      {assistantProfile ? <div className="providerAssistantRouteFields">
                        <label className="providerAssistantProviderField">
                          <span>{t('settings.assistantProvider', '优化供应商')}</span>
                          <Select value={assistantProfile.id} onChange={(event) => handleAssistantProviderChange(event.target.value)}>
                            {assistantProfiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.name}</option>)}
                          </Select>
                        </label>
                        <label className="providerAssistantModelField">
                          <span>{t('settings.assistantModel', '优化 / 审片模型')}</span>
                          <ModelSettingControl
                            value={assistantModel || assistantModelDefault}
                            options={assistantModels}
                            onChange={(model) => {
                              setFeedback('');
                              onAssistantConfigChange?.({ providerProfileId: assistantProfile.id, model });
                            }}
                            placeholder={assistantModelDefault || 'gpt-5.5'}
                            t={t}
                          />
                        </label>
                      </div> : <div className="providerAssistantRouteEmpty">{t('settings.assistantRouteEmpty', '请先保存一个供应商')}</div>}
                    </section>
                  </section>
                  {feedback ? <div className="providerLibraryFeedback" role="status">{feedback}</div> : null}
                </>
              ) : activeSection === 'appearance' ? (
                <SettingsAppearanceTab
                  theme={workspacePrefsState.theme}
                  appearance={workspacePrefsState.appearance}
                  currentLanguage={workspacePrefsState.currentLanguage}
                  onThemeToggle={workspacePrefsState.onThemeToggle}
                  onAppearanceChange={workspacePrefsState.onAppearanceChange}
                  onAppearanceReset={workspacePrefsState.onAppearanceReset}
                  onLanguageToggle={workspacePrefsState.onLanguageToggle}
                  t={t}
                />
              ) : (
                <SettingsAccountTab
                  isAuthenticated={isAuthenticated}
                  accountLabel={workspacePrefsState.accountLabel}
                  accountCredits={workspacePrefsState.accountCredits}
                  isAdmin={workspacePrefsState.isAdmin}
                  onLogin={onLogin}
                  onLogout={workspacePrefsState.onLogout}
                  onOpenBilling={workspacePrefsState.onOpenBilling}
                  onOpenAdmin={workspacePrefsState.onOpenAdmin}
                  onOpenOnboarding={onOpenOnboarding}
                  onClose={onClose}
                  t={t}
                />
              )}
            </div>
          </div>
        ) : null}

        {editing ? <>
        {feedback ? <div className="providerEditorFeedback" role="status">{feedback}</div> : null}
        {!selectedProfile ? (
          <div className="providerQuickPresets" role="group" aria-label={t('settings.quickPresets', '一键预设')}>
            <span>{t('settings.quickPresets', '一键预设')}</span>
            <div>
              {QUICK_PROVIDER_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className={`providerQuickPresetBtn ${activePresetId === preset.id ? 'isActive' : ''}`}
                  onClick={() => applyQuickPreset(preset)}
                >
                  {t(preset.labelKey, preset.fallbackLabel)}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {supportsAccountBinding ? (
          <div className="providerAuthMode">
            <span>{t('settings.providerAuthMode', '认证方式')}</span>
            <div role="group" aria-label={t('settings.providerAuthMode', '认证方式')}>
              <button type="button" className={!usesLinkedProvider ? 'isActive' : ''} onClick={() => updateDraft({ apiKeySource: 'manual', providerProfileId: '' })}>
                <KeyRound size={14} />{t('settings.providerManual', '手动密钥')}
              </button>
              <button type="button" className={usesLinkedProvider ? 'isActive' : ''} onClick={() => updateDraft({ apiKeySource: 'linked', manualApiKey: '', manualGatewayBaseUrl: '' })} disabled={!providerConnectionsEnabled}>
                <Link2 size={14} />{t('settings.providerConnections', '账号绑定')}
              </button>
            </div>
          </div>
        ) : null}

        {supportsAccountBinding && usesLinkedProvider ? (
          <section className="providerConnectionBox">
            <div className="providerConnectionBoxHead">
              <div>
                <strong><Link2 size={15} />{t('settings.providerConnections', '账号绑定')}</strong>
              </div>
              <em className={providerConnectionsEnabled ? 'isReady' : ''}>{providerConnectionsEnabled ? t('settings.providerConnectionsReady', '已启用') : t('settings.providerConnectionsUnavailable', '未配置')}</em>
            </div>
            {compatibleProviderConnections.length ? (
              <div className="providerConnectionList">
                {compatibleProviderConnections.map((connection) => (
                  <div className={`providerConnectionRow ${draft.providerProfileId === connection.id ? 'isSelected' : ''}`} key={connection.id}>
                    <button type="button" className="providerConnectionPick" onClick={() => selectBoundConnection(connection)}>
                      <strong>{connection.externalUsername || connection.baseUrl}</strong>
                      <small>{providerConnectionTypeLabel(connection.providerType)} · {connection.baseUrl}</small>
                    </button>
                    <div className="providerConnectionActions">
                      <button type="button" onClick={() => handleTestBoundConnection(connection)} aria-label={t('settings.testProviderConnection', '测试连接')} title={t('settings.testProviderConnection', '测试连接')}><RefreshCw size={13} /></button>
                      <button type="button" className="danger" onClick={() => handleRemoveBoundConnection(connection)} aria-label={t('settings.deleteProviderConnection', '解除绑定')} title={t('settings.deleteProviderConnection', '解除绑定')}><Trash2 size={13} /></button>
                    </div>
                  </div>
                ))}
              </div>
            ) : null}
            <div className="providerBindingFields">
              <label>
                <span>{t('settings.bindingProviderType', '平台')}</span>
                <Select value={bindingProviderType} onChange={(event) => setBindingProviderType(event.target.value)} disabled={!providerConnectionsEnabled || bindingBusy}>
                  {accountBindingTypes.map((providerType) => <option key={providerType} value={providerType}>{providerConnectionTypeLabel(providerType)}</option>)}
                </Select>
              </label>
              <label>
                <span>{t('settings.bindingBaseUrl', '地址')}</span>
                <input value={bindingBaseUrl} onChange={(event) => setBindingBaseUrl(event.target.value)} placeholder="https://example.com" disabled={!providerConnectionsEnabled || bindingBusy} />
              </label>
              <label>
                <span>{t('settings.bindingAccount', '账号')}</span>
                <input value={bindingIdentifier} onChange={(event) => setBindingIdentifier(event.target.value)} placeholder="email / username" disabled={!providerConnectionsEnabled || bindingBusy} />
              </label>
              <label>
                <span>{t('settings.bindingPassword', '密码')}</span>
                <input type="password" value={bindingPassword} onChange={(event) => setBindingPassword(event.target.value)} placeholder={t('settings.bindingPasswordPlaceholder', '输入平台密码')} disabled={!providerConnectionsEnabled || bindingBusy} />
              </label>
            </div>
            <div className="providerConnectionBoxFoot">
              {bindingFeedback ? <small>{bindingFeedback}</small> : <span />}
              <button type="button" className="secondaryAction" onClick={handleBindProvider} disabled={!providerConnectionsEnabled || bindingBusy}><Link2 size={14} />{bindingBusy ? t('settings.binding', '绑定中') : t('settings.bindProvider', '绑定账号')}</button>
            </div>
          </section>
        ) : null}

        <div className="manualFields providerIdentityRow">
          <label className="settingsSelectField">
            <small>{t('settings.providerFamily', '接口类型')}</small>
            <Select
              className="providerTypeSelect"
              value={currentProvider?.id || draft.providerId}
              onChange={(event) => handleProviderTypeChange(event.target.value)}
            >
              {providerChoices.map((provider) => <option key={provider.id} value={provider.id}>{t(`providers.${provider.id}`, provider.label)}</option>)}
            </Select>
          </label>
          <label className="providerNameField">
            <span>{t('settings.providerNameOptional', '名称（选填）')}</span>
            <input value={draftName} onChange={(event) => { setDraftName(event.target.value); setEditing(true); }} placeholder={t('settings.providerNamePlaceholder', '留空自动命名')} />
          </label>
        </div>

        {usesLinkedProvider && STUDIO_STANDALONE ? (
          <div className="settingsEmpty providerLinkedState">{t('settings.providerLinked', '账号已绑定')}</div>
        ) : draft.apiKeySource !== 'manual' && STUDIO_STANDALONE ? (
          <div className="settingsEmpty">{t('settings.noBrowserSecrets', '浏览器不保存服务密钥或调用地址。')}</div>
        ) : usesGatewayAccount(draft) ? (
          <div className="keyList">
            {isAuthenticated ? keys.map((item) => (
              <button type="button" className={item.id === apiKey?.id ? 'active' : ''} key={item.id} onClick={() => onSelectKey(item)}>
                <KeyRound size={16} />
                <span>{item.name}</span>
                <em>{apiKeyDisplay(item)} · {apiKeyMeta(item)}</em>
              </button>
            )) : (
              <button type="button" className="loginInlineButton" onClick={onLogin}>
                <KeyRound size={16} />
                {t('settings.login', '登录')}
              </button>
            )}
            {isAuthenticated && !keys.length ? <div className="settingsEmpty">{t('settings.noKey', '暂无可用 Key')}</div> : null}
          </div>
        ) : (
          <div className="manualFields providerCredentialFields">
            <label>
              <span>{t('settings.gateway', '接口地址')}</span>
              <input
                className="providerGatewayInput"
                value={draft.manualGatewayBaseUrl}
                onChange={(event) => updateDraft({ manualGatewayBaseUrl: event.target.value })}
                onBlur={(event) => {
                  const { url } = normalizeProviderEndpoint(event.target.value, draft.providerId);
                  if (url !== draft.manualGatewayBaseUrl) updateDraft({ manualGatewayBaseUrl: url });
                }}
                placeholder={baseUrlPlaceholder}
              />
            </label>
            <label>
              <span>{t('settings.key', '密钥')}</span>
              <div className="providerSecretInputWrap">
                <input
                  type={showSecret ? 'text' : 'password'}
                  value={draft.manualApiKey}
                  onChange={(event) => updateDraft({ manualApiKey: event.target.value })}
                  onBlur={(event) => {
                    const cleaned = normalizeForgivingInput(event.target.value, 'apiKey');
                    if (cleaned !== draft.manualApiKey) updateDraft({ manualApiKey: cleaned });
                  }}
                  placeholder="sk-..."
                />
                <button
                  type="button"
                  className="providerSecretToggle"
                  onClick={() => setShowSecret((prev) => !prev)}
                  aria-label={showSecret ? t('settings.hideSecret', '隐藏密钥') : t('settings.showSecret', '显示密钥')}
                  title={showSecret ? t('settings.hideSecret', '隐藏密钥') : t('settings.showSecret', '显示密钥')}
                >
                  {showSecret ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
            </label>
          </div>
        )}

        <div className="manualFields">
          {(!STUDIO_STANDALONE || draft.apiKeySource !== 'gateway') && generationModelSlots.size ? (
            <details className="settingsCallConfig settingsAdvancedModels">
              <summary>{t('settings.advancedModelsCompact', '高级模型覆盖（默认自动 · 可选填）')}</summary>
              <div className="settingsCallGrid settingsAdvancedCallGrid">
                {generationModelSlots.has('imageGenerationModel') ? <label className="providerImageGenerationModelField">
                  <span>{t('settings.imageGenerationModel', '生图模型')}</span>
                  <ModelSettingControl value={draft.imageGenerationModel} options={selectedModels.image} onChange={(value) => updateDraft({ imageGenerationModel: value })} placeholder="gpt-image-2 / nano-banana" t={t} />
                </label> : null}
                {generationModelSlots.has('imageEditModel') ? <label className="providerImageEditModelField">
                  <span>{t('settings.imageEditModel', '编辑 / Mask 模型')}</span>
                  <ModelSettingControl value={draft.imageEditModel} options={selectedModels.image} onChange={(value) => updateDraft({ imageEditModel: value })} placeholder={draft.imageGenerationModel || 'gpt-image-2'} t={t} />
                </label> : null}
                {generationModelSlots.has('videoModel') ? <label className="providerVideoModelField">
                  <span>{t('settings.videoModel', '视频模型')}</span>
                  <ModelSettingControl value={draft.videoModel} options={selectedModels.video} onChange={(value) => updateDraft({ videoModel: value })} placeholder="veo3 / grok-imagine-video / runway" t={t} />
                </label> : null}
                {generationModelSlots.has('videoModel') ? <label className="providerVideoGatewayField">
                  <span>{t('settings.videoGateway', '视频接口 URL')}</span>
                  <input value={draft.videoGatewayBaseUrl || ''} onChange={(event) => updateDraft({ videoGatewayBaseUrl: event.target.value })} placeholder={draft.manualGatewayBaseUrl || getConfiguredBaseUrls().gatewayBaseUrl} />
                </label> : null}
                {generationModelSlots.has('imageGenerationModel') ? <label className="providerPreviewFramesField">
                  <span>{t('settings.previewFrames', '预览帧')}</span>
                  <input type="number" min="0" max="3" value={draft.partialImages} onChange={(event) => updateDraft({ partialImages: event.target.value })} />
                </label> : null}
              </div>
            </details>
          ) : null}
          {Boolean(selectedProfile) && providerDescriptor.modelSync?.supported ? <div className={`settingsModelSync ${modelsStatus}`}>
            <div className="settingsModelSyncText">
              <span>{modelSyncLabel}</span>
              <em>{modelSyncMeta}</em>
              {modelSyncError ? <small className="settingsModelSyncError" title={modelSyncErrorDetails}>{modelSyncErrorLabel} · {modelSyncErrorDetails}</small> : null}
              {connectionTestState.status === 'ok' ? (
                <small className="settingsConnectionTestOk">
                  {t('settings.testConnectionSuccess', '连通正常 · {latency}ms · {count} 个可用模型', {
                    latency: connectionTestState.latencyMs,
                    count: connectionTestState.modelCount
                  })}
                </small>
              ) : connectionTestState.status === 'error' ? (
                <small className="settingsModelSyncError">
                  {t('settings.testConnectionFailed', '连接测试失败: {reason}', { reason: connectionTestState.error })}
                </small>
              ) : null}
            </div>
            <div className="settingsModelSyncActions">
              {onTestActiveConnection ? (
                <button
                  type="button"
                  className="settingsModelSyncButton"
                  disabled={!isActiveDraft || connectionTestState.status === 'testing'}
                  onClick={async () => {
                    setConnectionTestState({ status: 'testing', latencyMs: 0, modelCount: 0, error: '' });
                    try {
                      const result = await onTestActiveConnection();
                      setConnectionTestState({
                        status: 'ok',
                        latencyMs: Number(result?.latencyMs || 0),
                        modelCount: Number(result?.modelCount || 0),
                        error: ''
                      });
                    } catch (error) {
                      setConnectionTestState({
                        status: 'error',
                        latencyMs: 0,
                        modelCount: 0,
                        error: error?.message || 'REQUEST_FAILED'
                      });
                    }
                  }}
                >
                  <Check size={14} />
                  <span>{connectionTestState.status === 'testing' ? t('settings.testingConnection', '测试中') : t('settings.testConnection', '测试连接')}</span>
                </button>
              ) : null}
              {onSyncModels ? (
                <button type="button" className="settingsModelSyncButton" onClick={() => onSyncModels()} disabled={!isActiveDraft || modelsStatus === 'loading'} aria-label={t('settings.modelsSyncNowAria', '同步模型')}>
                  <RefreshCw size={14} />
                  <span>{t('settings.modelsSyncNow', '同步')}</span>
                </button>
              ) : null}
            </div>
          </div> : (!selectedProfile && draft.apiKeySource === 'manual' && String(draft.manualGatewayBaseUrl || '').trim()) ? (
            <div className="settingsAutoSyncHint">{t('settings.autoSyncOnSaveHint', '保存后将自动连接并同步可用模型。')}</div>
          ) : null}
        </div>

        <div className="settingsActions">
          <button type="button" className="secondaryAction" onClick={() => handleCancelEditing(true)}>{t('settings.cancel', '取消')}</button>
          <button type="button" className="primaryAction" onClick={handleSave}><Save size={14} />{t('settings.saveProvider', '保存供应商')}</button>
        </div>
        </> : null}
      </section>
    </div>
  );
}
