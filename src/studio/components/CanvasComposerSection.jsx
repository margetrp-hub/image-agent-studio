import '../../styles/studio.canvas-composer-ai.css';
import { BottomComposerPanel } from './bottomComposerPanel.jsx';
import { ComposerPromptRow } from './composerPromptRow.jsx';
import { ComposerParamShelf } from './composerParamShelf.jsx';
import { ComposerThread } from './composerThread.jsx';
import { ComposerLiveStatus } from './generationStatus.jsx';
import { AutoTuneControlBar, AutoTuneCritiqueCard } from './AutoTunePanel.jsx';
import { ResultGrid, VideoResultGrid } from './resultDisplay.jsx';
import { clampCountForProvider } from '../providers/index.js';
import { GENERATION_STALL_NOTICE_MS } from '../util/generationJobs.js';
import { normalizeCount } from '../util/imageOptions.js';
import { RESOLUTION_TIER_LABELS } from '../util/resultFiles.js';
import { VIDEO_ASPECT_OPTIONS, VIDEO_DURATIONS } from '../util/videoOptions.js';

export function CanvasComposerSection({
  uiState,
  promptState,
  referenceState,
  providerState,
  paramState,
  generationState,
  resultState,
  t
}) {
  const {
    workspaceFlowMode, activeWorkspace, layoutSections, toggleLayoutSection, updateLayoutSections,
    composerFolded, foldComposerPanel, toggleComposerFold, openComposerPanel, composerRouteLabel,
    composerThreadHasContent, composerGenerationVisible, selectedCanvasNode, composerThreadRef,
    mode, setMode, deskModeLabel, availableDeskModes
  } = uiState;
  const {
    assistantMessages, setPrompt, prompt, optimizingPrompt, sendAssistantMessage,
    handleComposerPromptFocus, handleComposerPromptKeyDown, handleComposerPromptPaste,
    composerPromptPlaceholder
  } = promptState;
  const {
    referenceDropActive, videoDropActive, handleComposerReferenceDragEnter,
    handleComposerReferenceDragLeave, handleComposerReferenceDragOver, handleComposerReferenceDrop
  } = referenceState;
  const {
    model, setModel, videoModel, setVideoModel, providerProfiles, activeProviderProfileId,
    onSelectProvider, onOpenSettings, currentImageProvider, hasVideoModels, imageModelOptions, videoModelOptions
  } = providerState;
  const {
    outputFormat, countValue, setCount, aspect, setAspect, aspectLabel, imageAspectOptions,
    imageCountRange, imageCountSuffix, imageQualityOptions, imageResolutionTierOptions, quality,
    setQuality, qualityLabel, resolutionTier, setResolutionTier, resolutionTierLabel,
    setCustomSize, videoAspect, setVideoAspect, videoDuration, setVideoDuration
  } = paramState;
  const {
    isGenerating, progress, status, message, timing, stopGeneration, openRegenerateDialog,
    composerNow, caseResolving, generationActionClass, generationActionDisabled,
    compactGenerationActionIcon, generationActionLabel, handleGenerateAction, autoTune
  } = generationState;
  const {
    hasPrimaryResult, videoResults, results, currentDownloadMeta, setPreviewVideo,
    setPreviewImage, handleShareResult, compareBeforeUrl, openCompareForResult,
    handleExtendResultToCanvas, onCritiqueResult
  } = resultState;
  return (
    <>
      <section className={`resultStage ${hasPrimaryResult ? 'hasResult' : ''}`}>
        <div className="resultStageHead">
          <strong>{mode === 'video' ? t('canvas.videoResult', '视频结果') : t('composer.resultTitle', '生成结果')}</strong>
          <span>{hasPrimaryResult ? t('composer.resultCount', '共 {count} 张', { count: mode === 'video' ? videoResults.length : results.length }) : t('composer.pending', '待生成')}</span>
        </div>
        {mode === 'video' ? (
          <VideoResultGrid urls={videoResults} downloadMeta={currentDownloadMeta} onPreview={(url, index) => setPreviewVideo({ url, index })} onShare={handleShareResult} t={t} />
        ) : (
          <ResultGrid
            urls={results}
            outputFormat={outputFormat}
            downloadMeta={currentDownloadMeta}
            generatingCount={isGenerating ? Math.max(1, countValue) : 0}
            compareAvailable={Boolean(compareBeforeUrl)}
            onCompare={openCompareForResult}
            onExtendToCanvas={handleExtendResultToCanvas}
            onCritique={onCritiqueResult}
            critiquing={Boolean(autoTune?.isCritiquing ?? autoTune?.critiquing)}
            onPreview={(url, index) => setPreviewImage({ url, index })}
            onShare={handleShareResult}
            t={t}
          />
        )}
      </section>
      {layoutSections.bottomComposer && !composerFolded && mode !== 'video' && autoTune ? (
        <div className="canvasAutoTuneDock" onPointerDown={(event) => event.stopPropagation()}>
          <AutoTuneControlBar compact autoTune={autoTune} t={t} />
          <AutoTuneCritiqueCard autoTune={autoTune} t={t} />
        </div>
      ) : null}
      <BottomComposerPanel
        composerFolded={composerFolded}
        composerRouteLabel={workspaceFlowMode === 'single' ? composerRouteLabel : ''}
        composerThreadHasContent={composerThreadHasContent}
        hasLiveStatus={workspaceFlowMode === 'single' && composerGenerationVisible}
        hasLineage={Boolean(selectedCanvasNode)}
        hasReferences={layoutSections.references}
        isOpen={layoutSections.bottomComposer}
        onClose={foldComposerPanel}
        onFoldToggle={toggleComposerFold}
        onOpen={openComposerPanel}
        paramsExpanded={layoutSections.composerParameters !== false}
        selectedCanvasNode={selectedCanvasNode}
        t={t}
      >
        {workspaceFlowMode === 'single' && layoutSections.bottomComposer && !composerFolded && composerGenerationVisible ? (
          <ComposerLiveStatus
            progress={progress}
            status={status}
            message={message}
            timing={timing}
            modelLabel={mode === 'video' ? videoModel : model}
            routeLabel={composerRouteLabel}
            isGenerating={isGenerating}
            onStop={stopGeneration}
            onRetry={openRegenerateDialog}
            now={composerNow}
            stallNoticeMs={GENERATION_STALL_NOTICE_MS}
            t={t}
          />
        ) : null}
        {layoutSections.bottomComposer && !composerFolded && composerThreadHasContent ? (
          <ComposerThread
            ref={composerThreadRef}
            messages={assistantMessages}
            onUseFinalPrompt={setPrompt}
            t={t}
          />
        ) : null}
        <ComposerPromptRow
          assistantDisabled={status === 'loading' || optimizingPrompt || caseResolving}
          generationActionClass={generationActionClass}
          generationActionDisabled={generationActionDisabled}
          generationActionIcon={compactGenerationActionIcon}
          generationActionLabel={generationActionLabel}
          isDroppingReference={referenceDropActive || videoDropActive}
          optimizingPrompt={optimizingPrompt}
          onAssistantAction={sendAssistantMessage}
          onChange={(event) => setPrompt(event.target.value)}
          onDragEnter={handleComposerReferenceDragEnter}
          onDragLeave={handleComposerReferenceDragLeave}
          onDragOver={handleComposerReferenceDragOver}
          onDrop={handleComposerReferenceDrop}
          onFocus={handleComposerPromptFocus}
          onGenerateAction={handleGenerateAction}
          onKeyDown={handleComposerPromptKeyDown}
          onPaste={handleComposerPromptPaste}
          placeholder={composerPromptPlaceholder}
          prompt={prompt}
          t={t}
        />
        {layoutSections.bottomComposer && !composerFolded ? (
          <ComposerParamShelf
            activeWorkspace={activeWorkspace}
            aspect={aspect}
            aspectLabel={aspectLabel}
            countValue={countValue}
            deskModeLabel={deskModeLabel}
            deskModes={availableDeskModes}
            hasVideoModels={hasVideoModels}
            imageAspectOptions={imageAspectOptions}
            imageCountRange={imageCountRange}
            imageCountSuffix={imageCountSuffix}
            imageModelOptions={imageModelOptions}
            imageQualityOptions={imageQualityOptions}
            imageResolutionTierOptions={imageResolutionTierOptions}
            layoutSections={layoutSections}
            mode={mode}
            model={model}
            providerProfiles={providerProfiles}
            activeProviderProfileId={activeProviderProfileId}
            onProviderChange={onSelectProvider}
            onOpenSettings={onOpenSettings}
            onAspectChange={setAspect}
            onCountChange={(value) => setCount(clampCountForProvider(value, currentImageProvider, normalizeCount))}
            onModeChange={setMode}
            onModelChange={setModel}
            onQualityChange={setQuality}
            onResolutionTierChange={setResolutionTier}
            onVideoAspectChange={setVideoAspect}
            onVideoDurationChange={setVideoDuration}
            onVideoModelChange={setVideoModel}
            quality={quality}
            qualityLabel={qualityLabel}
            resolutionTier={resolutionTier}
            resolutionTierLabel={resolutionTierLabel}
            resolutionTierLabels={RESOLUTION_TIER_LABELS}
            setCustomSize={setCustomSize}
            t={t}
            toggleLayoutSection={toggleLayoutSection}
            updateLayoutSections={updateLayoutSections}
            videoAspect={videoAspect}
            videoAspectOptions={VIDEO_ASPECT_OPTIONS}
            videoDuration={videoDuration}
            videoDurations={VIDEO_DURATIONS}
            videoModel={videoModel}
            videoModelOptions={videoModelOptions}
          />
        ) : null}
      </BottomComposerPanel>
    </>
  );
}
