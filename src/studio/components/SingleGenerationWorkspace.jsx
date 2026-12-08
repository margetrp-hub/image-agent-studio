import React from 'react';
import {
  ChevronDown,
  KeyRound,
  LoaderCircle,
  Pencil,
  RefreshCw,
  ScanSearch,
  Server,
  Upload,
  WandSparkles,
  X
} from 'lucide-react';
import { STUDIO_STANDALONE } from '../../aiGatewayClient.js';
import { Select, Tooltip } from '../../ui/index.js';
import '../../styles/studio.motion-polish.css';
import { clampCountForProvider, STARTER_PROMPT_PRESETS, VIDEO_STARTER_PRESETS } from '../providers/index.js';
import { providerLabel } from '../util/providerSettings.js';
import { compact } from '../util/formatters.js';
import { MODERATION, normalizeCount, normalizeSize } from '../util/imageOptions.js';
import { OUTPUT_FORMAT_LABELS } from '../util/resultFiles.js';
import { VIDEO_ASPECT_OPTIONS, VIDEO_DURATIONS, VIDEO_FPS_OPTIONS, VIDEO_MOTIONS, VIDEO_QUALITY, VIDEO_STYLES } from '../util/videoOptions.js';
import { GenerationTimingPanel, ProgressBar } from './generationStatus.jsx';
import { AutoTuneControlBar, AutoTuneCritiqueCard } from './AutoTunePanel.jsx';
import { LazyImage } from './media.jsx';
import { ResultGrid, VideoResultGrid } from './resultDisplay.jsx';

const PROVIDER_EDIT_ACTIVE_ACTION = '__edit_active__';
const PROVIDER_ADD_ACTION = '__add_provider__';

export function SingleGenerationWorkspace({
  t,
  promptState,
  referenceState,
  providerState,
  paramState,
  generationState,
  resultState
}) {
  const {
    prompt, setPrompt, handleComposerPromptPaste, handleSinglePromptKeyDown,
    handleReversePromptFromReference, reversingPrompt, optimizeCurrentPrompt, optimizingPrompt,
    promptSuggestion, replaceSuggestion, useSuggestionForGenerate, dismissSuggestion
  } = promptState;
  const {
    isVideoSingleMode, singleReferenceCount, singleReferenceLimit, selectedCanvasNode,
    detectedPngMeta, applyDetectedPngMeta, setDetectedPngMeta, singleReferenceDropActive,
    setVideoDropActive, setReferenceDropActive, appendVideoReferenceImage, appendReferenceImages,
    videoReferencePasteFiles, referencePasteFiles, singleReferencePreviews,
    selectedLibraryReferenceThumb, selectedLibraryReferenceFull, selectedLibraryReferenceFallback,
    selectedLibraryReferenceTitle, selectedCase, singleReferenceFiles,
    removeVideoReferenceImage, removeReferenceImage
  } = referenceState;
  const {
    providerProfiles, activeProviderProfileId, assistantRoute = null, onSelectProvider, onOpenSettings, onSyncModels,
    providerSettings, apiKey, hasVideoModels, videoModel, setVideoModel, videoModelOptions,
    model, setModel, imageModelOptions, currentImageProvider, modelsStatus = 'idle'
  } = providerState;
  const {
    videoAspect, setVideoAspect, videoDuration, setVideoDuration, videoFps, setVideoFps,
    videoMotion, setVideoMotion, videoMotionLabel, videoStyle, setVideoStyle, videoStyleLabel,
    videoQuality, setVideoQuality, aspect, setAspect, aspectLabel, imageAspectOptions,
    setCustomSize, customSize, customSizeOptions, customSizeLabel, quality, setQuality,
    imageQualityOptions, qualityLabel, resolutionTier, setResolutionTier,
    imageResolutionTierOptions, resolutionTierLabel, imageCountRange, countValue, setCount,
    singleAdvancedOpen, setSingleAdvancedOpen, outputFormat, setOutputFormat,
    imageOutputFormatOptions, moderation, setModeration, moderationLabel
  } = paramState;
  const {
    handleGenerateAction, generationActionClass, generationActionDisabled,
    generationActionIcon, generationActionLabel, isGenerating, message, timing,
    progress, status, stopGeneration, autoTune
  } = generationState;
  const {
    hasPrimaryResult, singleResultCount, videoResults, currentDownloadMeta,
    setPreviewVideo, setPreviewImage, handleShareResult, results, compareBeforeUrl,
    openCompareForResult, handleExtendResultToCanvas, onCritiqueResult, onOpenInspiration
  } = resultState;
  const activeProviderNeedsConfig = providerSettings.apiKeySource === 'manual'
    && !String(providerSettings.manualGatewayBaseUrl || '').trim();
  const showStatusPanel = Boolean(
    isGenerating
    || message
    || (timing && (timing.startedAt || timing.completedAt || timing.firstByteAt))
  );
  const currentAspectItem = imageAspectOptions.find((item) => item.value === aspect);
  const currentResolutionItem = imageResolutionTierOptions.find((item) => item.value === resolutionTier);
  const stageContext = isVideoSingleMode
    ? {
      title: t('single.videoStageTitle', '准备生成视频'),
      subtitle: t('single.videoStageHint', '描述画面主体与镜头运动，或点下方起手式快速体验'),
      metaItems: [
        hasVideoModels ? videoModel : t('params.noVideoModelShort', '未配置视频模型'),
        videoAspect,
        `${videoDuration}s · ${videoFps} fps`
      ],
      starters: VIDEO_STARTER_PRESETS.map((item) => {
        const fullPrompt = t(item.promptKey, item.fallbackPrompt);
        return { id: item.id, title: t(item.titleKey, item.fallbackTitle), preview: compact(fullPrompt, 42), prompt: fullPrompt };
      }),
      onApplyStarter: (nextPrompt) => setPrompt(nextPrompt),
      onOpenInspiration
    }
    : {
      title: t('single.imageStageTitle', '创作画布已就绪'),
      subtitle: t('single.imageStageHint', '在左侧输入画面描述或选择起手式，按 Ctrl/⌘ + Enter 立即生成'),
      metaItems: [
        model || t('params.defaultModels', '默认模型'),
        currentAspectItem ? (aspectLabel ? aspectLabel(currentAspectItem) : currentAspectItem.label) : aspect,
        qualityLabel ? qualityLabel(quality) : quality,
        currentResolutionItem ? resolutionTierLabel(currentResolutionItem) : resolutionTier
      ],
      starters: STARTER_PROMPT_PRESETS.slice(0, 3).map((item) => {
        const fullPrompt = t(item.promptKey, item.fallbackPrompt);
        return { id: item.id, title: t(item.titleKey, item.fallbackTitle), preview: compact(fullPrompt, 42), prompt: fullPrompt };
      }),
      onApplyStarter: (nextPrompt) => setPrompt(nextPrompt),
      onOpenInspiration
    };

  return (
    <div className="singleGenerationWorkspace">
      <div className="singleGenerationShell">
        <div className="singleGenerationControlColumn">
          <section className="singleGenerationPanel singleGenerationFormPanel">
            <div className="singleFormScrollBody">
            <label className="singlePromptBox">
              <span>{t('single.promptLabel', '描述')}</span>
              <textarea
                value={prompt}
                onChange={(event) => setPrompt(event.target.value)}
                onPaste={handleComposerPromptPaste}
                onKeyDown={handleSinglePromptKeyDown}
                placeholder={isVideoSingleMode ? t('single.videoPromptPlaceholder', '描述你要生成的视频画面、镜头运动、节奏和风格...') : t('single.promptPlaceholder', '描述你想生成的图片，包含主体、场景、风格、光线和构图...')}
              />
            </label>
            {promptSuggestion?.finalPrompt ? (
              <div className="singlePngMetaBanner" role="region" aria-label={t('composer.suggestionTitle', '优化建议')}>
                <span>{compact(promptSuggestion.finalPrompt, 160)}</span>
                <div className="singlePngMetaActions">
                  <button type="button" className="singleHeadGhostBtn" onClick={() => replaceSuggestion?.()}>{t('composer.replacePrompt', '替换提示词')}</button>
                  <button type="button" className="singleHeadGhostBtn" onClick={() => useSuggestionForGenerate?.()}>{t('composer.useAndGenerate', '采用并生成')}</button>
                  {dismissSuggestion ? <button type="button" className="singleHeadGhostBtn" onClick={dismissSuggestion}>{t('references.pngMetaDismiss', '忽略')}</button> : null}
                </div>
              </div>
            ) : null}
            {!String(prompt || '').trim() && !isVideoSingleMode ? (
              <div className="singleStarterBar">
                <span className="singleStarterLabel">
                  {t('single.tryStarter', '试试示例：')}
                </span>
                {STARTER_PROMPT_PRESETS.slice(0, 3).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className="singleHeadGhostBtn singleStarterPresetBtn"
                    onClick={() => setPrompt(t(item.promptKey, item.fallbackPrompt))}
                  >
                    {t(item.titleKey, item.fallbackTitle)}
                  </button>
                ))}
              </div>
            ) : null}
            <div className="singleReferenceBlock">
              <div className="singleBlockTitle">
                <span>{t('references.title', '参考图')}</span>
                <div className="singleRefTitleActions">
                  {singleReferenceCount > 0 ? (
                    <button
                      type="button"
                      className="singleHeadGhostBtn"
                      onClick={handleReversePromptFromReference}
                      disabled={reversingPrompt}
                      title={t('references.reversePromptTitle', '用多模态模型从参考图反推提示词')}
                    >
                      <ScanSearch size={13} />
                      {reversingPrompt ? t('composer.optimizing', '分析中') : t('references.reversePrompt', '反推提示词')}
                    </button>
                  ) : null}
                  <em>{singleReferenceCount}/{singleReferenceLimit}</em>
                </div>
              </div>
              {detectedPngMeta ? (
                <div className="singlePngMetaBanner">
                  <span>{t('references.pngMetaTitle', '检测到 PNG 内嵌创作参数')}{detectedPngMeta.prompt ? ` · ${compact(detectedPngMeta.prompt, 44)}` : ''}</span>
                  <div className="singlePngMetaActions">
                    <button type="button" className="singleHeadGhostBtn" onClick={applyDetectedPngMeta}>{t('references.pngMetaApply', '一键套用参数')}</button>
                    <button type="button" className="singleHeadGhostBtn" onClick={() => setDetectedPngMeta(null)}>{t('references.pngMetaDismiss', '忽略')}</button>
                  </div>
                </div>
              ) : null}
              <label
                className={`singleUploadDrop ${singleReferenceDropActive ? 'isDragging' : ''}`}
                tabIndex={0}
                onDragEnter={(event) => {
                  event.preventDefault();
                  if (isVideoSingleMode) setVideoDropActive(true);
                  else setReferenceDropActive(true);
                }}
                onDragOver={(event) => {
                  event.preventDefault();
                  if (isVideoSingleMode) setVideoDropActive(true);
                  else setReferenceDropActive(true);
                }}
                onDragLeave={() => {
                  setReferenceDropActive(false);
                  setVideoDropActive(false);
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  setReferenceDropActive(false);
                  setVideoDropActive(false);
                  if (isVideoSingleMode) appendVideoReferenceImage(event.dataTransfer?.files);
                  else appendReferenceImages(event.dataTransfer?.files);
                }}
                onPaste={isVideoSingleMode ? videoReferencePasteFiles : referencePasteFiles}
              >
                <Upload size={16} />
                <span>{singleReferenceCount ? t('references.addMore', '继续添加 / 拖入更多') : t('references.upload', '拖拽 / 粘贴 / 上传参考图')}</span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  multiple={!isVideoSingleMode}
                  onChange={(event) => {
                    if (isVideoSingleMode) appendVideoReferenceImage(event.target.files);
                    else appendReferenceImages(event.target.files);
                    event.target.value = '';
                  }}
                />
              </label>
              {singleReferencePreviews.length || selectedLibraryReferenceThumb ? (
                <div className="singleReferenceThumbs">
                  {selectedLibraryReferenceThumb && !isVideoSingleMode ? (
                    <figure>
                      <button
                        type="button"
                        onClick={() => setPreviewImage({
                          url: selectedLibraryReferenceFull || selectedLibraryReferenceThumb,
                          fallbackSrc: selectedLibraryReferenceFallback,
                          index: 0,
                          downloadMeta: {
                            mode: 'library-reference',
                            providerId: model,
                            prompt: selectedCase?.prompt || selectedCase?.promptPreview || prompt.trim(),
                            createdAt: new Date().toISOString()
                          }
                        })}
                      >
                        <LazyImage src={selectedLibraryReferenceThumb} alt={selectedCase?.imageAlt || selectedLibraryReferenceTitle} />
                      </button>
                      <figcaption>{t('references.libraryPreview', '灵感图')}</figcaption>
                    </figure>
                  ) : null}
                  {singleReferencePreviews.map((url, index) => (
                    <figure key={url}>
                      <button
                        type="button"
                        onClick={() => setPreviewImage({
                          url,
                          index,
                          downloadMeta: {
                            mode: 'reference',
                            providerId: isVideoSingleMode ? videoModel : model,
                            prompt: prompt.trim(),
                            createdAt: new Date().toISOString()
                          }
                        })}
                      >
                        <LazyImage src={url} alt={singleReferenceFiles[index]?.name || t('references.referenceIndex', '参考 {index}', { index: index + 1 })} />
                      </button>
                      <button
                        type="button"
                        className="singleReferenceRemove"
                        onClick={() => isVideoSingleMode ? removeVideoReferenceImage() : removeReferenceImage(index)}
                        aria-label={t('references.remove', '移除参考图')}
                      >
                        <X size={13} />
                      </button>
                      <figcaption>{singleReferenceFiles[index]?.name || t('references.referenceIndex', '参考 {index}', { index: index + 1 })}</figcaption>
                    </figure>
                  ))}
                </div>
              ) : null}
            </div>
            <div className="singleFieldGrid">
              <div className="singleField">
                <div className="singleFieldHead">
                  <label htmlFor="singleProviderSelect">{t('settings.provider', '供应商')}</label>
                  {onOpenSettings ? (
                    <button
                      type="button"
                      className={`singleFieldLinkBtn ${activeProviderNeedsConfig ? 'isAttention' : ''}`}
                      onClick={() => onOpenSettings('edit-active')}
                    >
                      <Pencil size={11} />
                      <span>{activeProviderNeedsConfig ? t('settings.configureNow', '去配置') : t('settings.configure', '配置')}</span>
                    </button>
                  ) : null}
                </div>
                {providerProfiles.length ? (
                  <Select
                    id="singleProviderSelect"
                    value={activeProviderProfileId}
                    onChange={(event) => {
                      const val = event.target.value;
                      if (val === PROVIDER_EDIT_ACTIVE_ACTION) {
                        onOpenSettings?.('edit-active');
                        return;
                      }
                      if (val === PROVIDER_ADD_ACTION) {
                        onOpenSettings?.('create');
                        return;
                      }
                      onSelectProvider?.(val);
                    }}
                  >
                    {providerProfiles.map((profile) => <option key={profile.id} value={profile.id} disabled={profile.disabled}>{profile.name}</option>)}
                    {onOpenSettings ? (
                      <optgroup label={t('settings.quickActions', '快捷操作')}>
                        <option value={PROVIDER_EDIT_ACTIVE_ACTION}>{t('settings.editCurrentProviderOption', '编辑当前供应商…')}</option>
                        <option value={PROVIDER_ADD_ACTION}>{t('settings.addProviderOption', '新增供应商…')}</option>
                      </optgroup>
                    ) : null}
                  </Select>
                ) : (
                  <button type="button" className="singleKeyButton" onClick={() => onOpenSettings?.('edit-active')}>
                    {STUDIO_STANDALONE ? <Server size={14} /> : <KeyRound size={14} />}
                    <strong>{STUDIO_STANDALONE && !['manual', 'platform'].includes(providerSettings.apiKeySource)
                      ? t('settings.studioManagedProvider', '服务端托管')
                      : providerLabel(providerSettings, apiKey, t)}</strong>
                  </button>
                )}
              </div>
              {isVideoSingleMode ? (
                <div className="singleField">
                  <div className="singleFieldHead">
                    <label htmlFor="singleVideoModelSelect">{t('params.videoModel', '视频模型')}</label>
                    {activeProviderNeedsConfig && onOpenSettings ? (
                      <button type="button" className="singleFieldLinkBtn isAttention" onClick={() => onOpenSettings('edit-active')}>
                        <Pencil size={11} />
                        <span>{t('settings.configureEndpoint', '配置接口')}</span>
                      </button>
                    ) : onSyncModels ? (
                      <button
                        type="button"
                        className={`singleFieldLinkBtn ${modelsStatus === 'loading' ? 'isSpinning' : ''}`}
                        onClick={() => onSyncModels()}
                        disabled={modelsStatus === 'loading'}
                      >
                        <RefreshCw size={11} />
                        <span>{modelsStatus === 'loading' ? t('settings.syncingShort', '同步中') : t('settings.syncShort', '同步')}</span>
                      </button>
                    ) : null}
                  </div>
                  <Select id="singleVideoModelSelect" value={hasVideoModels ? videoModel : ''} onChange={(event) => setVideoModel(event.target.value)} disabled={!hasVideoModels}>
                    {hasVideoModels ? videoModelOptions.map((item) => <option key={item.id} value={item.id}>{item.label || item.id}</option>) : (
                      <option value="">{t('params.noVideoModelShort', '暂无视频模型')}</option>
                    )}
                  </Select>
                  {!hasVideoModels ? (
                    <div className="singleFieldInlineHint">
                      <span>{t('params.currentKeyNoVideo', '当前供应商未开放视频模型')}</span>
                      {onOpenSettings ? (
                        <button type="button" onClick={() => onOpenSettings('edit-active')}>{t('settings.switchOrSync', '切换 / 同步')}</button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="singleField">
                  <div className="singleFieldHead">
                    <label htmlFor="singleImageModelSelect">{t('params.imageModel', '图片模型')}</label>
                    {activeProviderNeedsConfig && onOpenSettings ? (
                      <button type="button" className="singleFieldLinkBtn isAttention" onClick={() => onOpenSettings('edit-active')}>
                        <Pencil size={11} />
                        <span>{t('settings.configureEndpoint', '配置接口')}</span>
                      </button>
                    ) : onSyncModels ? (
                      <button
                        type="button"
                        className={`singleFieldLinkBtn ${modelsStatus === 'loading' ? 'isSpinning' : ''}`}
                        onClick={() => onSyncModels()}
                        disabled={modelsStatus === 'loading'}
                      >
                        <RefreshCw size={11} />
                        <span>{modelsStatus === 'loading' ? t('settings.syncingShort', '同步中') : t('settings.syncShort', '同步')}</span>
                      </button>
                    ) : null}
                  </div>
                  <Select id="singleImageModelSelect" value={model} onChange={(event) => setModel(event.target.value)} disabled={!imageModelOptions.length}>
                    {!imageModelOptions.length ? <option value="">{providerSettings.apiKeySource === 'platform' ? t('params.noAvailableModels', '暂无可用模型') : t('params.defaultModels', '默认模型')}</option> : null}
                    {imageModelOptions.map((item) => <option key={item.id} value={item.id}>{item.label || item.id}</option>)}
                  </Select>
                </div>
              )}
            </div>
            <div className="singleParamsGrid">
              {isVideoSingleMode ? (
                <>
                  <label className="singleField">
                    <span>{t('params.videoAspect', '视频比例')}</span>
                    <Select value={videoAspect} onChange={(event) => setVideoAspect(event.target.value)}>
                      {VIDEO_ASPECT_OPTIONS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                    </Select>
                  </label>
                  <label className="singleField">
                    <span>{t('params.duration', '时长')}</span>
                    <Select value={videoDuration} onChange={(event) => setVideoDuration(Number(event.target.value))}>
                      {VIDEO_DURATIONS.map((item) => <option key={item} value={item}>{item}s</option>)}
                    </Select>
                  </label>
                  <label className="singleField">
                    <span>{t('params.fps', '帧率')}</span>
                    <Select value={videoFps} onChange={(event) => setVideoFps(Number(event.target.value))}>
                      {VIDEO_FPS_OPTIONS.map((item) => <option key={item} value={item}>{item} fps</option>)}
                    </Select>
                  </label>
                  <label className="singleField">
                    <span>{t('params.motion', '镜头运动')}</span>
                    <Select value={videoMotion} onChange={(event) => setVideoMotion(event.target.value)}>
                      {VIDEO_MOTIONS.map((item) => <option key={item.value} value={item.value}>{videoMotionLabel(item)}</option>)}
                    </Select>
                  </label>
                  <label className="singleField">
                    <span>{t('params.style', '风格')}</span>
                    <Select value={videoStyle} onChange={(event) => setVideoStyle(event.target.value)}>
                      {VIDEO_STYLES.map((item) => <option key={item.value} value={item.value}>{videoStyleLabel(item)}</option>)}
                    </Select>
                  </label>
                  <label className="singleField">
                    <span>{t('params.videoQuality', '视频画质')}</span>
                    <Select value={videoQuality} onChange={(event) => setVideoQuality(event.target.value)}>
                      {VIDEO_QUALITY.map((item) => <option key={item} value={item}>{item === 'auto' ? t('params.auto', '自动') : item === 'high' ? t('params.high', '高') : t('params.standard', '标准')}</option>)}
                    </Select>
                  </label>
                </>
              ) : (
                <>
                  <label className="singleField">
                    <span>{t('params.aspect', '尺寸比例')}</span>
                    <Select
                      value={aspect}
                      onChange={(event) => {
                        const nextAspect = event.target.value;
                        setAspect(nextAspect);
                        const matched = imageAspectOptions.find((item) => item.value === nextAspect);
                        if (matched?.size) setCustomSize(matched.size);
                      }}
                    >
                      {imageAspectOptions.map((item) => <option key={item.value} value={item.value}>{aspectLabel ? aspectLabel(item) : item.label}</option>)}
                    </Select>
                  </label>
                  {aspect === 'custom' ? (
                    <label className="singleField">
                      <span>{t('params.apiSize', '接口尺寸')}</span>
                      <Select value={customSize} onChange={(event) => setCustomSize(normalizeSize(event.target.value))}>
                        {customSizeOptions.map((item) => <option key={item.value} value={item.value}>{customSizeLabel(item)}</option>)}
                      </Select>
                    </label>
                  ) : null}
                  <label className="singleField">
                    <span>{t('params.quality', '质量')}</span>
                    <Select value={quality} onChange={(event) => setQuality(event.target.value)}>
                      {imageQualityOptions.map((item) => <option key={item} value={item}>{qualityLabel(item)}</option>)}
                    </Select>
                  </label>
                  <label className="singleField">
                    <span>{t('params.resolution', '分辨率')}</span>
                    <Select value={resolutionTier} onChange={(event) => setResolutionTier(event.target.value)}>
                      {imageResolutionTierOptions.map((item) => <option key={item.value} value={item.value}>{resolutionTierLabel(item)}</option>)}
                    </Select>
                  </label>
                  <div className="singleField">
                    <span>{t('params.imageCount', '图片数量')}</span>
                    <div className="singleCountStepper">
                      <button
                        type="button"
                        className="singleCountBtn"
                        disabled={countValue <= imageCountRange.min}
                        onClick={() => setCount(clampCountForProvider(countValue - 1, currentImageProvider, normalizeCount))}
                        aria-label={`${t('params.imageCount', '图片数量')} -`}
                      >-</button>
                      <input
                        type="number"
                        className="iasEmbeddedInput"
                        aria-label={t('params.imageCount', '图片数量')}
                        min={imageCountRange.min}
                        max={imageCountRange.max}
                        value={countValue}
                        onChange={(event) => setCount(clampCountForProvider(event.target.value, currentImageProvider, normalizeCount))}
                      />
                      <button
                        type="button"
                        className="singleCountBtn"
                        disabled={countValue >= imageCountRange.max}
                        onClick={() => setCount(clampCountForProvider(countValue + 1, currentImageProvider, normalizeCount))}
                        aria-label={`${t('params.imageCount', '图片数量')} +`}
                      >+</button>
                    </div>
                  </div>
                </>
              )}
            </div>
            {!isVideoSingleMode ? (
              <div className={`singleAdvancedParams ${singleAdvancedOpen ? 'isOpen' : ''}`}>
                <button
                  type="button"
                  className="singleAdvancedToggle"
                  aria-expanded={singleAdvancedOpen}
                  onClick={() => setSingleAdvancedOpen((open) => !open)}
                >
                  <span>{t('params.moreOptions', '更多选项')}</span>
                  <em>{`${OUTPUT_FORMAT_LABELS[outputFormat] || outputFormat} · ${moderationLabel(moderation)}`}</em>
                  <ChevronDown size={14} className={singleAdvancedOpen ? 'isRotated' : ''} />
                </button>
                <div
                  className={`singleAdvancedCollapse ${singleAdvancedOpen ? 'isOpen' : ''}`}
                  inert={!singleAdvancedOpen}
                  aria-hidden={!singleAdvancedOpen}
                >
                  <div className="singleAdvancedCollapseInner">
                    <div className="singleAdvancedGrid">
                      <label className="singleField">
                        <span>{t('params.format', '格式')}</span>
                        <Select value={outputFormat} onChange={(event) => setOutputFormat(event.target.value)}>
                          {imageOutputFormatOptions.map((item) => <option key={item} value={item}>{OUTPUT_FORMAT_LABELS[item] || item}</option>)}
                        </Select>
                      </label>
                      <label className="singleField">
                        <span>{t('params.moderation', '审核')}</span>
                        <Select value={moderation} onChange={(event) => setModeration(event.target.value)}>
                          {MODERATION.map((item) => <option key={item} value={item}>{moderationLabel(item)}</option>)}
                        </Select>
                      </label>
                    </div>
                  </div>
                </div>
              </div>
            ) : null}
            {!isVideoSingleMode ? (
              <AutoTuneControlBar compact autoTune={autoTune} t={t} />
            ) : null}
            {showStatusPanel ? (
              <section className="singleGenerationPanel singleStatusPanel">
                <div className="singleGenerationHead">
                  <div>
                    <strong>{t('single.statusTitle', '生成状态')}</strong>
                  </div>
                  {isGenerating ? (
                    <button type="button" onClick={stopGeneration}>
                      <X size={14} />
                      {t('composer.stopWaiting', '停止')}
                    </button>
                  ) : null}
                </div>
                <ProgressBar progress={progress} active={status === 'loading' || status === 'success' || progress.stage === 'failed' || progress.stage === 'pending_review'} t={t} />
                <GenerationTimingPanel timing={timing} t={t} />
                {message ? <p className={`singleStatusLine ${status}`}>{message}</p> : null}
              </section>
            ) : null}
            </div>
            <div className="singleActionBar">
              <Tooltip side="top" content={t('composer.optimizeTooltip', 'AI 提示词优化 · 当前模型：{model}', { model: assistantRoute?.model || 'gpt-5.5' })}>
                <button type="button" onClick={optimizeCurrentPrompt} disabled={optimizingPrompt}>
                  {optimizingPrompt ? <LoaderCircle className="spin" size={18} /> : <WandSparkles size={18} />}
                  {optimizingPrompt ? t('composer.optimizing', '优化中') : t('composer.optimize', '优化')}
                </button>
              </Tooltip>
              <button
                type="button"
                className={`singleGenerateButton ${generationActionClass}`}
                onClick={handleGenerateAction}
                disabled={generationActionDisabled}
                title={typeof navigator !== 'undefined' && /mac/i.test(navigator.platform || '') ? '⌘ + Enter' : 'Ctrl + Enter'}
              >
                {generationActionIcon}
                {generationActionLabel}
              </button>
            </div>
          </section>
        </div>
        <div className="singleGenerationSide">
          <section className={`singleGenerationPanel singleLatestResult ${hasPrimaryResult ? 'hasResult' : ''}`}>
            {hasPrimaryResult && (isVideoSingleMode || singleResultCount > 1) ? (
              <div className="singleGenerationHead singleStageCompactHead">
                <div>
                  <span>{t('composer.resultCount', '共 {count} 张', { count: singleResultCount })}</span>
                </div>
              </div>
            ) : null}
            {isVideoSingleMode ? (
              <VideoResultGrid urls={videoResults} downloadMeta={currentDownloadMeta} onPreview={(url, index) => setPreviewVideo({ url, index })} onShare={handleShareResult} stageContext={stageContext} t={t} />
            ) : (
              <ResultGrid
                urls={results}
                featured
                carousel
                outputFormat={outputFormat}
                downloadMeta={currentDownloadMeta}
                generatingCount={isGenerating ? Math.max(1, countValue) : 0}
                compareAvailable={Boolean(compareBeforeUrl)}
                onCompare={openCompareForResult}
                onExtendToCanvas={handleExtendResultToCanvas}
                onCritique={!isVideoSingleMode ? onCritiqueResult : undefined}
                critiquing={Boolean(autoTune?.isCritiquing ?? autoTune?.critiquing)}
                onPreview={(url, index) => setPreviewImage({ url, index })}
                onShare={handleShareResult}
                stageContext={stageContext}
                t={t}
              />
            )}
          </section>
          {!isVideoSingleMode ? (
            <AutoTuneCritiqueCard autoTune={autoTune} t={t} />
          ) : null}
        </div>
      </div>
    </div>
  );
}
