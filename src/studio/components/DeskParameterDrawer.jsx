import { memo } from 'react';
import { LoaderCircle, SlidersHorizontal, Upload, Video, WandSparkles, X } from 'lucide-react';
import { Select } from '../../ui/index.js';
import { CreativeRecipeBar } from './promptTools.jsx';
import { GenerationTimingPanel, ProgressBar } from './generationStatus.jsx';
import { clampCountForProvider } from '../providers/index.js';
import { modelBillingLabel, modelBillingUnitLabel } from '../util/billing.js';
import { CREATIVE_RECIPES } from '../util/recipes.js';
import { OUTPUT_FORMAT_LABELS, RESOLUTION_TIER_LABELS } from '../util/resultFiles.js';
import { MODERATION, normalizeCount, normalizeSize } from '../util/imageOptions.js';
import { VIDEO_ASPECT_OPTIONS, VIDEO_DURATIONS, VIDEO_FPS_OPTIONS, VIDEO_MOTIONS, VIDEO_QUALITY, VIDEO_STYLES } from '../util/videoOptions.js';
import { caseCardMeta, riskLabel } from '../util/templates.js';

export const DeskParameterDrawer = memo(function DeskParameterDrawer({
  uiState,
  promptState,
  referenceState,
  providerState,
  paramState,
  generationState,
  t
}) {
  const {
    activeWorkspace, availableDeskModes, mode, setMode, deskModeLabel, layoutSections,
    toggleLayoutSection, composerRouteLabel
  } = uiState;
  const {
    selectedCase, categoryLabel, visiblePromptPresets, applyPromptPreset, caseResolving,
    activeRecipeId, applyCreativeRecipe, negativePrompt, setNegativePrompt,
    optimizeCurrentPrompt, optimizingPrompt
  } = promptState;
  const { referenceFiles, videoReferenceFiles } = referenceState;
  const {
    hasVideoModels, videoModel, setVideoModel, videoModelOptions, model, setModel,
    imageModelOptions, currentImageProvider, usesPlatformProvider, modelsStatus,
    activeVideoModelInfo, activeModelInfo
  } = providerState;
  const {
    videoDuration, setVideoDuration, videoAspect, setVideoAspect, videoFps, setVideoFps,
    videoSize, videoMotion, setVideoMotion, videoMotionLabel, videoStyle, setVideoStyle,
    videoStyleLabel, videoQuality, setVideoQuality, countValue, setCount, imageCountRange,
    aspect, setAspect, imageAspectOptions, aspectLabel, setCustomSize, customSize,
    customSizeOptions, customSizeLabel, quality, setQuality, imageQualityOptions, qualityLabel,
    resolutionTier, setResolutionTier, imageResolutionTierOptions, resolutionTierLabel,
    outputFormat, setOutputFormat, imageOutputFormatOptions, moderation, setModeration,
    moderationLabel, size
  } = paramState;
  const {
    videoTask, usageSummary, handleGenerateAction, generationActionClass, generationActionDisabled,
    generationActionIcon, generationActionLabel, progress, status, timing, message, isGenerating,
    stopGeneration
  } = generationState;
  return (
    <div className="deskPanel">
      {activeWorkspace === 'image' ? (
        <div className="modeTabs imageModeTabs">
          {availableDeskModes.map((item) => {
            const Icon = item.icon;
            return (
              <button type="button" className={mode === item.value ? 'active' : ''} key={item.value} onClick={() => setMode(item.value)}>
                <Icon size={17} /> {deskModeLabel(item.value)}
              </button>
            );
          })}
        </div>
      ) : (
        <div className="workspaceTitleStrip">
          <Video size={17} />
          <span>{t('workspace.video', '视频创作')}</span>
        </div>
      )}
      {selectedCase && mode === 'image' ? (
        <div className="caseMeta">
          <span>{typeof selectedCase.id === 'number' ? `#${selectedCase.id}` : t('gallery.external', '外部')}</span>
          <h2>{selectedCase.title}</h2>
          <p>{[categoryLabel(selectedCase.category || selectedCase.section || t('templates.defaultCategory', '模板'), t), caseCardMeta(selectedCase)].filter(Boolean).join(' · ')}</p>
          {Array.isArray(selectedCase.riskTags) && selectedCase.riskTags.length ? (
            <div className="riskStrip">
              {selectedCase.riskTags.map((item) => <span key={item}>{riskLabel(item, t)}</span>)}
            </div>
          ) : null}
        </div>
      ) : null}
      <div className="presetChips">
        {visiblePromptPresets.map((item) => (
          <button type="button" key={item.id || item.title} onClick={() => applyPromptPreset(item)} disabled={caseResolving}>
            {item.title}
          </button>
        ))}
      </div>
      {mode !== 'video' ? (
        <CreativeRecipeBar
          recipes={CREATIVE_RECIPES}
          activeId={activeRecipeId}
          onApply={applyCreativeRecipe}
          t={t}
        />
      ) : null}
      {mode !== 'video' && mode !== 'mask' ? (
        <button type="button" className="collapsedWorkbenchBlock referenceCollapsedBlock" onClick={() => toggleLayoutSection('references')}>
          <Upload size={16} />
          <span>{referenceFiles.length ? t('references.collapsedSelected', '参考图已收起，共 {count} 张', { count: referenceFiles.length }) : t('references.collapsedEmpty', '参考图已收起，点击展开拖拽、粘贴或上传。')}</span>
        </button>
      ) : mode === 'mask' ? (
        <button type="button" className="collapsedWorkbenchBlock referenceCollapsedBlock" onClick={() => toggleLayoutSection('references')}>
          <Upload size={16} />
          <span>{t('references.maskCollapsed', '参考图与蒙版已收起，点击展开继续编辑。')}</span>
        </button>
      ) : mode === 'video' ? (
        <button type="button" className="collapsedWorkbenchBlock referenceCollapsedBlock" onClick={() => toggleLayoutSection('references')}>
          <Upload size={16} />
          <span>{videoReferenceFiles.length ? t('references.collapsedVideoSelected', '参考图已收起，共 1 张') : t('references.collapsedSimple', '参考图已收起，点击展开。')}</span>
        </button>
      ) : null}
      {layoutSections.parameters && mode !== 'video' ? (
        <div className="routeStrip autoRouteStrip">
          <span><SlidersHorizontal size={15} /> {t('composer.routeLabel', '接口')}</span>
          <p>{composerRouteLabel}</p>
        </div>
      ) : layoutSections.parameters ? (
        <div className="routeStrip">
          <span><Video size={15} /> {t('composer.videoRouteLabel', '视频接口')}</span>
          <div><button type="button" className="active">{t('composer.videoTask', '任务')}</button></div>
        </div>
      ) : null}
      {layoutSections.parameters ? <div className="controlGrid">
        {mode === 'video' ? (
          <>
            <label className="controlField modelField">
              <span>{t('params.videoModel', '视频模型')}</span>
              <Select value={hasVideoModels ? videoModel : ''} onChange={(event) => setVideoModel(event.target.value)} disabled={!hasVideoModels}>
                {hasVideoModels ? videoModelOptions.map((item) => <option key={item.id} value={item.id}>{item.label || item.id}</option>) : (
                  <option value="">{t('params.currentKeyNoVideo', '当前 Key 未开放视频模型')}</option>
                )}
              </Select>
            </label>
            <div className="controlField">
              <span>{t('params.duration', '时长')}</span>
              <div className="optionSegment durationSegment">
                {VIDEO_DURATIONS.map((item) => (
                  <button type="button" className={videoDuration === item ? 'active' : ''} key={item} onClick={() => setVideoDuration(item)}>
                    {item}s
                  </button>
                ))}
              </div>
            </div>
            <div className="controlField wideControl">
              <span>{t('params.videoAspect', '视频比例')}</span>
              <div className="optionSegment videoSizeSegment">
                {VIDEO_ASPECT_OPTIONS.map((item) => (
                  <button type="button" className={videoAspect === item.value ? 'active' : ''} key={item.value} onClick={() => setVideoAspect(item.value)}>
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="controlField">
              <span>{t('params.fps', '帧率')}</span>
              <div className="optionSegment fpsSegment">
                {VIDEO_FPS_OPTIONS.map((item) => (
                  <button type="button" className={videoFps === item ? 'active' : ''} key={item} onClick={() => setVideoFps(item)}>
                    {item} fps
                  </button>
                ))}
              </div>
            </div>
            <div className="controlField videoSpecField">
              <span>{t('params.output', '输出')}</span>
              <strong>{videoSize.width} x {videoSize.height}</strong>
            </div>
            <div className="controlField wideControl">
              <span>{t('params.motion', '镜头运动')}</span>
              <div className="optionSegment motionSegment">
                {VIDEO_MOTIONS.map((item) => (
                  <button type="button" className={videoMotion === item.value ? 'active' : ''} key={item.value} onClick={() => setVideoMotion(item.value)}>
                    {videoMotionLabel(item)}
                  </button>
                ))}
              </div>
            </div>
            <div className="controlField">
              <span>{t('params.style', '风格')}</span>
              <div className="optionSegment videoStyleSegment">
                {VIDEO_STYLES.map((item) => (
                  <button type="button" className={videoStyle === item.value ? 'active' : ''} key={item.value} onClick={() => setVideoStyle(item.value)}>
                    {videoStyleLabel(item)}
                  </button>
                ))}
              </div>
            </div>
            <div className="controlField">
              <span>{t('params.videoQuality', '视频画质')}</span>
              <div className="optionSegment videoQualitySegment">
                {VIDEO_QUALITY.map((item) => (
                  <button type="button" className={videoQuality === item ? 'active' : ''} key={item} onClick={() => setVideoQuality(item)}>
                    {item === 'auto' ? t('params.auto', '自动') : item === 'high' ? t('params.high', '高') : t('params.standard', '标准')}
                  </button>
                ))}
              </div>
            </div>
            <label className="controlField wideControl negativePromptField">
              <span>{t('params.negativePrompt', '负面提示词')}</span>
              <input
                value={negativePrompt}
                onChange={(event) => setNegativePrompt(event.target.value)}
                placeholder={t('params.negativePromptPlaceholder', '例如：不要字幕、水印、畸变、闪烁、手部变形')}
              />
            </label>
          </>
        ) : (
          <>
            <label className="controlField modelField">
              <span>{t('params.imageModel', '图片模型')}</span>
              <Select value={model} onChange={(event) => setModel(event.target.value)}>
                {imageModelOptions.map((item) => <option key={item.id} value={item.id}>{item.label || item.id}</option>)}
              </Select>
            </label>
            <div className="controlField countField">
              <div className="fieldHead">
                <span>{t('params.imageCount', '生成数量')}</span>
                <strong>{countValue}</strong>
              </div>
              <input
                type="range"
                min={imageCountRange.min}
                max={imageCountRange.max}
                value={countValue}
                onChange={(event) => setCount(clampCountForProvider(event.target.value, currentImageProvider, normalizeCount))}
              />
            </div>
            <div className="controlField wideControl">
              <span>{t('params.aspect', '尺寸比例')}</span>
              <div className="optionSegment sizeSegment">
                {imageAspectOptions.map((item) => (
                  <button
                    type="button"
                    className={aspect === item.value ? 'active' : ''}
                    key={item.value}
                    onClick={() => {
                      setAspect(item.value);
                      if (item.value !== 'custom') setCustomSize(item.size);
                    }}
                  >
                    {aspectLabel(item)}
                  </button>
                ))}
              </div>
              {aspect === 'custom' ? (
                <Select className="compactSelect" aria-label={t('params.apiSize', '接口尺寸')} value={customSize} onChange={(event) => setCustomSize(normalizeSize(event.target.value))}>
                  {customSizeOptions.map((item) => <option key={item.value} value={item.value}>{customSizeLabel(item)}</option>)}
                </Select>
              ) : null}
            </div>
            <div className="controlField">
              <span>{t('params.quality', '质量')}</span>
              <div className="optionSegment qualitySegment">
                {imageQualityOptions.map((item) => (
                  <button type="button" className={quality === item ? 'active' : ''} key={item} onClick={() => setQuality(item)}>
                    {qualityLabel(item)}
                  </button>
                ))}
              </div>
            </div>
            <div className="controlField">
              <span>{t('params.resolution', '分辨率')}</span>
              <div className="optionSegment resolutionSegment">
                {imageResolutionTierOptions.map((item) => (
                  <button type="button" className={resolutionTier === item.value ? 'active' : ''} key={item.value} onClick={() => setResolutionTier(item.value)}>
                    {resolutionTierLabel(item)}
                  </button>
                ))}
              </div>
            </div>
            <div className="controlField">
              <span>{t('params.format', '格式')}</span>
              <div className="optionSegment formatSegment">
                {imageOutputFormatOptions.map((item) => (
                  <button type="button" className={outputFormat === item ? 'active' : ''} key={item} onClick={() => setOutputFormat(item)}>
                    {OUTPUT_FORMAT_LABELS[item] || item}
                  </button>
                ))}
              </div>
            </div>
            <div className="controlField">
              <span>{t('params.moderation', '审核')}</span>
              <div className="optionSegment moderationSegment">
                {MODERATION.map((item) => (
                  <button type="button" className={moderation === item ? 'active' : ''} key={item} onClick={() => setModeration(item)}>
                    {moderationLabel(item)}
                  </button>
                ))}
              </div>
            </div>
          </>
        )}
      </div> : (
        <button type="button" className="collapsedWorkbenchBlock" onClick={() => toggleLayoutSection('parameters')}>
          <SlidersHorizontal size={16} />
          <span>{mode === 'video' ? `${videoAspect} · ${videoDuration}s · ${videoFps}fps` : `${size} · ${RESOLUTION_TIER_LABELS[resolutionTier]} · ${qualityLabel(quality)}`}</span>
        </button>
      )}
      {layoutSections.parameters ? <div className="billingStrip">
        <span>{t('params.billingModelSource', '模型来源：{value}', {
          value: usesPlatformProvider ? t('platform.providerLabel', '平台供应商') : mode === 'video'
            ? (modelsStatus === 'loading' ? t('params.loadingVideoModels', '正在读取视频模型') : hasVideoModels ? t('params.availableVideoModels', '当前 Key 可用视频模型') : t('params.unavailableVideoModels', '当前 Key 未开放视频模型'))
            : modelsStatus === 'ready'
              ? t('params.availableModels', '当前 Key 可用模型')
              : modelsStatus === 'loading'
                ? t('params.loadingModels', '正在读取模型')
                : t('params.defaultModels', '默认模型')
        })}</span>
        <span>{t('params.billingUnit', '计费口径：{value}', { value: mode === 'video' ? modelBillingUnitLabel(activeVideoModelInfo, t('params.videoUnit', '段'), 1, t) : modelBillingLabel(activeModelInfo, countValue, t) })}</span>
        {mode === 'video' && videoTask?.task_id ? <span>{t('params.videoTask', '任务：{value}', { value: videoTask.task_id })}</span> : null}
        <span>{t('params.usage', '账户用量：{value}', { value: usageSummary || t('params.usageFallback', '生成后以后台记录为准') })}</span>
      </div> : null}
      <div className="deskActions">
        <button type="button" onClick={optimizeCurrentPrompt} disabled={optimizingPrompt}>
          {optimizingPrompt ? <LoaderCircle className="spin" size={18} /> : <WandSparkles size={18} />}
          {optimizingPrompt ? t('composer.optimizing', '优化中') : `AI ${t('composer.optimize', '优化')}`}
        </button>
        <button type="button" className={`primaryAction ${generationActionClass}`} onClick={handleGenerateAction} disabled={generationActionDisabled}>
          {generationActionIcon}
          {generationActionLabel}
        </button>
      </div>
      {!layoutSections.bottomComposer ? (
        <>
          <ProgressBar progress={progress} active={status === 'loading' || status === 'success' || progress.stage === 'failed' || progress.stage === 'pending_review'} t={t} />
          <GenerationTimingPanel timing={timing} t={t} />
          {message ? <p className={`statusLine ${status}`}>{message}</p> : null}
          {isGenerating ? (
            <button type="button" className="composerStopAction" onClick={stopGeneration}>
              <X size={14} />
              {t('composer.stopWaiting', '停止当前等待')}
            </button>
          ) : null}
        </>
      ) : null}
    </div>
  );
});
