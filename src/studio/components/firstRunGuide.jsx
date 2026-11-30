import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, ChevronDown, Eye, EyeOff, Image as ImageIcon, KeyRound, Link2, Sparkles, Wifi, X } from 'lucide-react';
import '../../styles/studio.first-run.css';

import { orderedImageProviders, providerModelSlots, QUICK_PROVIDER_PRESETS, STARTER_PROMPT_PRESETS } from '../providers/index.js';
import { normalizeProviderEndpoint } from '../util/urlNormalize.js';
import { FirstRunPlatformChoice } from './firstRunPlatformChoice.jsx';

function providerDefaults(providerId) {
  const slots = providerModelSlots(providerId);
  return {
    imageGenerationModel: slots.find((slot) => slot.key === 'imageGenerationModel')?.defaultModel || 'gpt-image-2',
    imageEditModel: slots.find((slot) => slot.key === 'imageEditModel')?.defaultModel || ''
  };
}

function validEndpoint(value) {
  try {
    const url = new URL(String(value || '').trim());
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

export function FirstRunGuide({
  open,
  onClose,
  onComplete,
  onTestConnection,
  platformCatalog,
  onSelectPlatform,
  t = (key, fallback) => fallback || key
}) {
  const providers = useMemo(() => orderedImageProviders().filter((provider) => provider.authMode === 'manual'), []);
  const initialProvider = providers.find((provider) => provider.id === 'openai-compatible') || providers[0];
  const initialModels = providerDefaults(initialProvider?.id);
  const [step, setStep] = useState(0);
  const [source, setSource] = useState('manual');
  const [selectedPresetId, setSelectedPresetId] = useState('');
  const [providerId, setProviderId] = useState(initialProvider?.id || 'openai-compatible');
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [imageModel, setImageModel] = useState(initialModels.imageGenerationModel);
  const [testedModels, setTestedModels] = useState([]);
  const [prompt, setPrompt] = useState('');
  const [endpointNotice, setEndpointNotice] = useState('');
  const [feedback, setFeedback] = useState({ type: 'error', text: '' });
  const [testing, setTesting] = useState(false);
  const [busy, setBusy] = useState(false);
  const dialogRef = useRef(null);
  const platformAvailable = Boolean(
    platformCatalog
    && (
      platformCatalog.status === 'loading'
      || platformCatalog.status === 'error'
      || (platformCatalog.status === 'ready' && platformCatalog.catalog?.creditsEnabled && platformCatalog.catalog?.providers?.length)
    )
  );

  useEffect(() => {
    if (!open) return undefined;
    const previousActive = document.activeElement;
    const dialogEl = dialogRef.current;
    const focusableSelector = 'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';
    const focusables = dialogEl ? Array.from(dialogEl.querySelectorAll(focusableSelector)) : [];
    (focusables[0] || dialogEl)?.focus?.();
    return () => {
      if (previousActive && typeof previousActive.focus === 'function') {
        previousActive.focus();
      }
    };
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const focusableSelector = 'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';
    const onKeyDown = (event) => {
      if (event.key === 'Escape' && !busy) {
        event.preventDefault();
        onClose?.();
        return;
      }
      if (event.key === 'Tab') {
        const dialogEl = dialogRef.current;
        if (!dialogEl) return;
        const focusables = Array.from(dialogEl.querySelectorAll(focusableSelector))
          .filter((el) => !el.disabled && el.getAttribute('aria-hidden') !== 'true');
        if (!focusables.length) {
          event.preventDefault();
          dialogEl.focus?.();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (!dialogEl.contains(document.activeElement)) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        } else if (event.shiftKey && (document.activeElement === first || document.activeElement === dialogEl)) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, busy, onClose]);

  if (!open) return null;

  const currentProvider = providers.find((provider) => provider.id === providerId) || initialProvider;
  const endpointPlaceholder = currentProvider?.descriptor?.baseUrlExample || 'https://gateway.example.com/v1';

  const applyNormalizedEndpoint = (rawValue, nextProviderId = providerId) => {
    const { url, corrected } = normalizeProviderEndpoint(rawValue, nextProviderId);
    if (url !== rawValue) setBaseUrl(url);
    if (corrected && url) {
      setEndpointNotice(t('onboarding.urlAutoFixed', '已自动整理接口地址为：{url}', { url }));
    } else {
      setEndpointNotice('');
    }
    return url;
  };

  const handleProviderChange = (nextProviderId) => {
    const defaults = providerDefaults(nextProviderId);
    setProviderId(nextProviderId);
    setImageModel(defaults.imageGenerationModel);
    setTestedModels([]);
    setSelectedPresetId('');
    setEndpointNotice('');
    setFeedback({ type: 'error', text: '' });
  };

  const applyQuickPreset = (preset) => {
    const target = providers.find((item) => item.id === preset.providerId) || initialProvider;
    const defaults = providerDefaults(target?.id || preset.providerId);
    setSelectedPresetId(preset.id);
    setProviderId(target?.id || preset.providerId);
    setBaseUrl(preset.baseUrl || '');
    setImageModel(preset.imageGenerationModel || defaults.imageGenerationModel);
    setTestedModels([]);
    setEndpointNotice('');
    setFeedback({ type: 'error', text: '' });
  };

  const diagnoseConnectionError = (error) => {
    const status = Number(error?.status || 0);
    const msg = String(error?.message || '');
    if (status === 401 || status === 403 || /401|403|unauthorized|invalid.*key/i.test(msg)) {
      return t('onboarding.testHint401', '密钥无效或权限不足（HTTP 401/403），请核对 API Key。');
    }
    if (status === 404 || /404|not found/i.test(msg)) {
      return t('onboarding.testHint404', '未找到模型接口（HTTP 404），请检查是否只填写到域名或 /v1 根路径。');
    }
    if (/failed to fetch|network|cors|econnrefused|timed out/i.test(msg)) {
      return t('onboarding.testHintNetwork', '无法访问接口地址，请检查网络、HTTPS 证书或跨域设置。');
    }
    return t('onboarding.testFailed', '连接测试失败：{reason}', { reason: msg || 'REQUEST_FAILED' });
  };

  const handleTestConnection = async () => {
    const cleanUrl = applyNormalizedEndpoint(baseUrl);
    if (!validEndpoint(cleanUrl)) {
      setFeedback({ type: 'error', text: t('onboarding.urlInvalid', '请输入有效的 HTTP(S) 接口地址。') });
      return;
    }
    if (!apiKey.trim()) {
      setFeedback({ type: 'error', text: t('onboarding.keyRequired', '请输入 API Key。') });
      return;
    }
    setTesting(true);
    setFeedback({ type: 'error', text: '' });
    try {
      const result = await onTestConnection?.({
        providerId,
        baseUrl: cleanUrl,
        apiKey: apiKey.trim()
      });
      const discovered = Array.isArray(result?.models)
        ? [...new Set(result.models.map((item) => String(item?.id || item || '').trim()).filter(Boolean))]
        : [];
      setTestedModels(discovered);
      setFeedback({
        type: 'success',
        text: t('onboarding.testSuccess', '连通正常 · {latency}ms · {count} 个可用模型', {
          latency: Number(result?.latencyMs || 0),
          count: Number(result?.modelCount || discovered.length || 0)
        })
      });
    } catch (error) {
      setFeedback({ type: 'error', text: diagnoseConnectionError(error) });
    } finally {
      setTesting(false);
    }
  };

  const goToPrompt = () => {
    const cleanUrl = applyNormalizedEndpoint(baseUrl);
    if (!validEndpoint(cleanUrl)) {
      setFeedback({ type: 'error', text: t('onboarding.urlInvalid', '请输入有效的 HTTP(S) 接口地址。') });
      return;
    }
    if (!apiKey.trim()) {
      setFeedback({ type: 'error', text: t('onboarding.keyRequired', '请输入 API Key。') });
      return;
    }
    if (!imageModel.trim()) {
      setFeedback({ type: 'error', text: t('onboarding.modelRequired', '请输入图片模型。') });
      return;
    }
    setFeedback({ type: 'error', text: '' });
    setStep(1);
  };

  const startGeneration = async () => {
    if (!prompt.trim()) {
      setFeedback({ type: 'error', text: t('onboarding.promptRequired', '请输入第一张图片的提示词。') });
      return;
    }
    const cleanUrl = applyNormalizedEndpoint(baseUrl);
    setBusy(true);
    setFeedback({ type: 'error', text: '' });
    try {
      const defaults = providerDefaults(providerId);
      await onComplete?.({
        providerId,
        baseUrl: cleanUrl,
        apiKey: apiKey.trim(),
        imageGenerationModel: imageModel.trim(),
        imageEditModel: defaults.imageEditModel || imageModel.trim(),
        prompt: prompt.trim()
      });
    } catch (error) {
      setFeedback({ type: 'error', text: String(error?.message || t('onboarding.startFailed', '保存失败，请检查配置。')) });
      setBusy(false);
    }
  };

  return (
    <div
      className="firstRunBackdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) {
          onClose?.();
        }
      }}
    >
      <section ref={dialogRef} tabIndex={-1} className="firstRunDialog" role="dialog" aria-modal="true" aria-label={t('onboarding.title', '创建第一张图片')}>
        <header className="firstRunHeader">
          <div className="firstRunBrand">
            <span><Sparkles size={17} /></span>
            <div>
              <strong>{t('onboarding.title', '创建第一张图片')}</strong>
              <div className="firstRunProgress" aria-label={t('onboarding.progress', '引导进度')}>
                <i className="isActive" />
                <i className={step === 1 ? 'isActive' : ''} />
              </div>
            </div>
          </div>
          <button type="button" className="firstRunClose" onClick={onClose} disabled={busy} aria-label={t('settings.close', '关闭')} title={t('settings.close', '关闭')}><X size={17} /></button>
        </header>

        {step === 0 ? (
          <div className="firstRunSource" role="group" aria-label={t('onboarding.sourceAria', '供应商来源')}>
            <button type="button" aria-pressed={source === 'manual'} onClick={() => { setSource('manual'); setFeedback({ type: 'error', text: '' }); }}>
              {t('onboarding.useOwnKey', '使用自己的 Key')}
            </button>
            <button
              type="button"
              disabled={!platformAvailable}
              aria-pressed={Boolean(platformAvailable && source === 'platform')}
              title={!platformAvailable ? t('onboarding.standaloneOnlyHint', '需连接独立服务端并启用平台目录') : undefined}
              onClick={() => { setSource('platform'); setFeedback({ type: 'error', text: '' }); }}
            >
              {platformAvailable
                ? t('onboarding.usePlatformModel', '使用平台模型')
                : `${t('onboarding.usePlatformModel', '使用平台模型')} (${t('onboarding.standaloneOnly', '仅独立服务')})`}
            </button>
          </div>
        ) : null}

        {source === 'platform' && platformAvailable ? (
          <FirstRunPlatformChoice catalogState={platformCatalog} onSelect={onSelectPlatform} onSkip={onClose} t={t} />
        ) : step === 0 ? (
          <div className="firstRunBody">
            <div className="firstRunStepTitle">
              <span><Link2 size={16} /></span>
              <strong>{t('onboarding.connectTitle', '连接图片供应商')}</strong>
            </div>
            <div className="firstRunPresetSection">
              <span className="firstRunPresetLabel">{t('onboarding.quickPresets', '一键选择常用服务商（自动填地址和默认模型）')}</span>
              <div className="firstRunPresets" role="group" aria-label={t('onboarding.quickPresets', '一键选择常用服务商（自动填地址和默认模型）')}>
                {QUICK_PROVIDER_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className={`firstRunPresetChip ${selectedPresetId === preset.id ? 'isSelected' : ''}`}
                    aria-pressed={selectedPresetId === preset.id}
                    onClick={() => applyQuickPreset(preset)}
                  >
                    {t(preset.labelKey, preset.fallbackLabel)}
                  </button>
                ))}
              </div>
            </div>
            <div className="firstRunFields">
              <label className="firstRunWideField">
                <span>{t('settings.providerFamily', '接口类型')}</span>
                <select value={providerId} onChange={(event) => handleProviderChange(event.target.value)}>
                  {providers.map((provider) => <option key={provider.id} value={provider.id}>{t(`providers.${provider.id}`, provider.label)}</option>)}
                </select>
              </label>
              <label>
                <span>{t('settings.gateway', '接口地址')}</span>
                <input
                  value={baseUrl}
                  onChange={(event) => { setBaseUrl(event.target.value); setSelectedPresetId(''); setEndpointNotice(''); }}
                  onBlur={(event) => applyNormalizedEndpoint(event.target.value)}
                  placeholder={endpointPlaceholder}
                  autoComplete="url"
                  title={t('onboarding.endpointHint', '支持官方或兼容网关根地址')}
                />
              </label>
              <label>
                <span>{t('settings.key', '密钥')}</span>
                <div className="firstRunSecretField">
                  <KeyRound size={15} />
                  <input
                    type={showKey ? 'text' : 'password'}
                    value={apiKey}
                    onChange={(event) => setApiKey(event.target.value)}
                    placeholder="sk-..."
                    autoComplete="off"
                  />
                  <button
                    type="button"
                    className="firstRunSecretToggle"
                    onClick={() => setShowKey((current) => !current)}
                    aria-label={showKey ? t('onboarding.hideKey', '隐藏密钥') : t('onboarding.showKey', '显示密钥')}
                    title={showKey ? t('onboarding.hideKey', '隐藏密钥') : t('onboarding.showKey', '显示密钥')}
                  >
                    {showKey ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              </label>
              <label className="firstRunWideField">
                <span>{t('settings.imageGenerationModel', '生图模型')}</span>
                <div className={testedModels.length ? 'firstRunModelField hasSuggestions' : 'firstRunModelField'}>
                  <input
                    list={testedModels.length ? 'first-run-model-options' : undefined}
                    value={imageModel}
                    onChange={(event) => { setImageModel(event.target.value); setSelectedPresetId(''); }}
                    placeholder="gpt-image-2"
                  />
                  {testedModels.length ? <ChevronDown size={15} className="firstRunModelChevron" aria-hidden="true" /> : null}
                </div>
                {testedModels.length ? (
                  <>
                    <datalist id="first-run-model-options">
                      {testedModels.slice(0, 80).map((modelId) => (
                        <option key={modelId} value={modelId} />
                      ))}
                    </datalist>
                    <small className="firstRunModelHint">
                      {t('onboarding.modelSuggestions', '已获取 {count} 个可用模型，可从输入框下拉候选直接选择。', { count: testedModels.length })}
                    </small>
                  </>
                ) : null}
              </label>
            </div>
            {endpointNotice ? <div className="firstRunEndpointHint">{endpointNotice}</div> : null}
            <div className="firstRunFooterRow">
              <div className="firstRunSecurity"><Check size={13} />{t('onboarding.sessionKey', 'Key 仅保留在本次浏览器会话')}</div>
              {onTestConnection ? (
                <button type="button" className="firstRunTestButton" onClick={handleTestConnection} disabled={testing}>
                  <Wifi size={14} />{testing ? t('onboarding.testingConnection', '正在测试...') : t('onboarding.testConnection', '测试连接')}
                </button>
              ) : null}
            </div>
          </div>
        ) : (
          <div className="firstRunBody">
            <div className="firstRunStepTitle">
              <span><ImageIcon size={16} /></span>
              <strong>{t('onboarding.promptTitle', '描述第一张图片')}</strong>
            </div>
            <div className="firstRunConnectionSummary">
              <span>{currentProvider ? t(`providers.${currentProvider.id}`, currentProvider.label) : ''}</span>
              <strong>{imageModel}</strong>
            </div>
            <label className="firstRunPromptField">
              <span>{t('single.promptLabel', '描述')}</span>
              <textarea value={prompt} onChange={(event) => setPrompt(event.target.value)} placeholder={t('onboarding.promptPlaceholder', '例如：雨后的东京街道，电影感，柔和霓虹，16:9')} autoFocus />
            </label>
            <div className="firstRunPresetSection">
              <span className="firstRunPresetLabel">{t('onboarding.starterPrompts', '不知道写什么？点选一个新手示例直接试试：')}</span>
              <div className="firstRunStarterPrompts">
                {STARTER_PROMPT_PRESETS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className="firstRunStarterChip"
                    onClick={() => {
                      setPrompt(t(item.promptKey, item.fallbackPrompt));
                      setFeedback({ type: 'error', text: '' });
                    }}
                  >
                    {t(item.titleKey, item.fallbackTitle)}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {feedback.text ? <div className={`firstRunFeedback ${feedback.type === 'success' ? 'isSuccess' : ''}`} role="alert">{feedback.text}</div> : null}

        {source === 'manual' ? (
          <footer className="firstRunActions">
            {step === 1 ? (
              <button type="button" className="firstRunBack" onClick={() => { setStep(0); setFeedback({ type: 'error', text: '' }); }} disabled={busy}>
                <ArrowLeft size={15} />{t('onboarding.back', '返回')}
              </button>
            ) : (
              <button type="button" className="firstRunSkip" onClick={onClose} disabled={busy}>
                {t('onboarding.skipForNow', '先跳过，随便看看')}
              </button>
            )}
            {step === 0 ? (
              <button type="button" className="firstRunPrimary" onClick={goToPrompt}>
                {t('onboarding.next', '下一步')}<ArrowRight size={15} />
              </button>
            ) : (
              <button type="button" className="firstRunPrimary" onClick={startGeneration} disabled={busy}>
                <Sparkles size={15} />{busy ? t('onboarding.starting', '正在开始') : t('onboarding.generateFirst', '生成第一张')}
              </button>
            )}
          </footer>
        ) : null}
      </section>
    </div>
  );
}
