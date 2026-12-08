import { buildDeskPaletteCommands } from '../components/deskCommands.js';
import { modelBillingLabel, modelBillingUnitLabel } from '../util/billing.js';
import { IMAGE_REFERENCE_LIMIT } from '../util/reference.js';
import { providerLabel } from '../util/providerSettings.js';
import { clampCountForProvider } from '../providers/index.js';
import { normalizeCount } from '../util/imageOptions.js';
import { VIDEO_ASPECT_OPTIONS, VIDEO_DURATIONS } from '../util/videoOptions.js';

/**
 * @typedef {Object} CanvasPlaneGroupedProps
 * @property {Object} viewportState
 * @property {Object} graphState
 * @property {Object} editorState
 * @property {Object} generationState
 * @property {Object} previewState
 * @property {Object} nodeActions
 */

/**
 * @typedef {Object} DeskPanelPropsBundle
 * @property {Array<Object>} paletteCommands
 * @property {CanvasPlaneGroupedProps} canvasPlaneProps
 * @property {Object} storyboardProps
 * @property {Object} rightContextProps
 * @property {Object} parameterDrawerProps
 * @property {Object} composerSectionProps
 * @property {Object} singleWorkspaceProps
 * @property {Object} regenerateProps
 * @property {Object} generationConfirmProps
 */

/**
 * Pure domain-grouped view-model assembler for workstation sub-panels.
 * Keeping this pure allows deterministic contract testing outside React.
 * @returns {DeskPanelPropsBundle}
 */
export function buildDeskPanelProps({
  state,
  props,
  actions,
  derived
}) {
  const {
    activeWorkspace, selectedCase, apiKey, providerSettings, providerProfiles = [],
    activeProviderProfileId = '', assistantRoute = null, onAssistantConfigChange,
    onSelectProvider, onOpenSettings, onSyncModels, onOpenWorkspace,
    skipSingleConfirm, setSkipSingleConfirm, t
  } = props;
  const {
    switchWorkflowMode, composerFolded, toggleComposerFold, foldComposerPanel,
    openComposerPanel, enqueueGeneration, stopGeneration, optimizeCurrentPrompt,
    optimizingPrompt, sendAssistantMessage, replaceSuggestion, useSuggestionForGenerate,
    handleReversePromptFromReference, reversingPrompt, applyCreativeRecipe, applyPromptPreset,
    applyWorkflowAnchorsToPrompt, prepareWorkflowImageBatch, enqueueWorkflowVideoBatch,
    appendReferenceImages, applyDetectedPngMeta, appendVideoReferenceImage, referencePasteFiles,
    videoReferencePasteFiles, removeReferenceImage, clearReferenceImages, handleMaskExportReady,
    moveReferenceImage, updateReferenceRole, removeVideoReferenceImage, copyCanvasNodePrompt,
    setCanvasNodeAsReference, previewCanvasNode, deleteCanvasNode, openCanvasEditor, closeCanvasEditor,
    generateFromCanvasEditor, rerollCanvasNode, generateMaskFromPanel, changeCanvasEditorMode,
    setCanvasZoom, resetCanvasView, startCanvasNodeResize, startCanvasNodeDrag, startCanvasLink,
    finishCanvasLink, handleCanvasNodeMediaClick, clearCompletedQueueTasks, frameCanvasNodes
  } = actions;
  const {
    mode, setMode, prompt, setPrompt, model, setModel, aspect, setAspect,
    customSize, setCustomSize, quality, setQuality, resolutionTier, setResolutionTier,
    outputFormat, setOutputFormat, moderation, setModeration, setCount,
    videoModel, setVideoModel, videoAspect, setVideoAspect, videoDuration, setVideoDuration,
    videoFps, setVideoFps, videoMotion, setVideoMotion, videoStyle, setVideoStyle,
    videoQuality, setVideoQuality, negativePrompt, setNegativePrompt,
    videoReferenceFiles, videoReferencePreviews, status, setStatus, message, setMessage,
    results, videoResults, videoTask, setPreviewImage, setPreviewVideo,
    progress, timing, composerNow, promptSuggestion, setPromptSuggestion, assistantMessages, activeRecipeId, caseResolving,
    referenceItems, setReferenceItems, referencePreviews, referenceDropActive, setReferenceDropActive,
    videoDropActive, setVideoDropActive, maskExportUrl, setMaskExportUrl,
    layoutSections, toggleLayoutSection, updateLayoutSections, workspaceFlowMode,
    singleAdvancedOpen, setSingleAdvancedOpen, generationConfirmTask, detectedPngMeta, setDetectedPngMeta,
    consistencyAnchors, setConsistencyAnchors, composerThreadRef, maskEditorRef,
    canvasView, canvasNodes, canvasLinkPreview, selectedCanvasNodeId, setSelectedCanvasNodeId,
    canvasLinkDraft, childNodeIds, parentNodeIds, linkedNodeIds, selectedCanvasNode,
    canvasEditorNodeId, canvasEditorPrompt, setCanvasEditorPrompt, canvasEditorMode,
    usesPlatformProvider, currentImageProvider, imageAspectOptions, customSizeOptions,
    imageQualityOptions, imageResolutionTierOptions, imageOutputFormatOptions, imageCountRange,
    imageModelOptions, videoModelOptions, activeModelInfo, activeVideoModelInfo,
    hasVideoModels, availableDeskModes, size, countValue, videoSize, currentDownloadMeta,
    visiblePromptPresets, modelsStatus, usageSummary, commandPaletteOpen, autoTune
  } = state;
  const {
    referenceFiles, deskModeLabel, qualityLabel, aspectLabel, customSizeLabel,
    videoMotionLabel, videoStyleLabel, moderationLabel, resolutionTierLabel, imageCountSuffix,
    canvasPerformanceMode, visibleCanvasNodeIds, renderedCanvasEdges, resolveCanvasEdgeLineageClass,
    handleShareResult, primaryVideoResult, hasPrimaryResult, workPreviewImage, workPreviewFallback,
    previewAlt, isGenerating, generationActionDisabled, generationActionClass,
    generationActionLabel, generationActionIcon, compactGenerationActionIcon, openRegenerateDialog,
    openBottomParamShelf, closeGenerationConfirm, confirmGenerationAction, adjustGenerationParams,
    handleGenerateAction, compareBeforeUrl, openCompareForResult, handleExtendResultToCanvas,
    maskSourcePreview, maskSourceFile, selectedLibraryReferenceThumb, selectedLibraryReferenceFull,
    selectedLibraryReferenceFallback, selectedLibraryReferenceTitle, referenceSideCount,
    referenceSideLimit, composerRouteLabel, composerGenerationVisible, composerThreadHasContent,
    activeGenerationQueueItems, confirmTaskModelInfo, confirmTaskOutputLabel, confirmTaskCountLabel,
    confirmTaskReferenceLabel, confirmTaskQueueLabel, confirmTaskRouteLabel, confirmTaskPrimaryLabel,
    sidePromptText, sidePromptSource, copySidePrompt, composerPromptPlaceholder,
    handleComposerReferenceDragEnter, handleComposerReferenceDragOver, handleComposerReferenceDragLeave,
    handleComposerReferenceDrop, handleComposerPromptPaste, handleComposerPromptFocus,
    handleComposerPromptKeyDown, handleSinglePromptKeyDown, isVideoSingleMode, critiqueCanvasNode, openWorkflowComposerForNode,
    categoryLabel
  } = derived;

  const autoTuneWithAssistant = autoTune
    ? { ...autoTune, assistantRoute, onAssistantConfigChange, onOpenSettings }
    : autoTune;

  const paletteCommands = !commandPaletteOpen ? [] : buildDeskPaletteCommands({
    generationActionDisabled, handleGenerateAction, optimizingPrompt, optimizeCurrentPrompt,
    reversingPrompt, referenceFiles, selectedCanvasNode, handleReversePromptFromReference,
    compareBeforeUrl, results, openCompareForResult, workspaceFlowMode, switchWorkflowMode,
    onOpenWorkspace, onOpenSettings, skipSingleConfirm, setSkipSingleConfirm,
    activeGenerationQueueItems, clearCompletedQueueTasks, autoTune: autoTuneWithAssistant, t
  });

  const canvasPlaneProps = {
    viewportState: {
      canvasView, canvasPerformanceMode, visibleCanvasNodeIds, imageAspectOptions,
      setCanvasZoom, resetCanvasView, frameCanvasNodes
    },
    graphState: {
      canvasNodes, selectedCanvasNode, selectedCanvasNodeId, renderedCanvasEdges,
      canvasLinkPreview, canvasLinkDraft, resolveCanvasEdgeLineageClass,
      childNodeIds, parentNodeIds, linkedNodeIds
    },
    editorState: {
      canvasEditorNodeId, canvasEditorPrompt, canvasEditorMode,
      setCanvasEditorPrompt, openCanvasEditor, closeCanvasEditor,
      changeCanvasEditorMode, generateFromCanvasEditor
    },
    generationState: {
      mode, status, outputFormat, currentDownloadMeta,
      generationActionClass, generationActionDisabled, generationActionLabel,
      openBottomParamShelf
    },
    previewState: {
      primaryVideoResult, workPreviewImage, workPreviewFallback,
      previewAlt, hasPrimaryResult, selectedCase
    },
    nodeActions: {
      startCanvasNodeDrag, startCanvasNodeResize, finishCanvasLink, startCanvasLink,
      handleCanvasNodeMediaClick, previewCanvasNode, handleShareResult,
      setCanvasNodeAsReference, copyCanvasNodePrompt, deleteCanvasNode, rerollCanvasNode,
      onCritiqueNode: critiqueCanvasNode
    }
  };

  const storyboardProps = {
    mode,
    nodes: canvasNodes,
    queueItems: activeGenerationQueueItems,
    selectedNodeId: selectedCanvasNodeId,
    videoModel,
    videoAspect,
    videoDuration: `${videoDuration}s`,
    onSelect: (node) => setSelectedCanvasNodeId(node.id),
    onPreview: previewCanvasNode,
    onContinue: (node) => openWorkflowComposerForNode(node),
    onPrepareVideo: (node) => openWorkflowComposerForNode(node, 'video'),
    onStartImageBatch: prepareWorkflowImageBatch,
    onBatchVideo: enqueueWorkflowVideoBatch,
    onCritiqueNode: critiqueCanvasNode,
    consistencyAnchors,
    onConsistencyAnchorsChange: setConsistencyAnchors,
    onApplyAnchorsToPrompt: applyWorkflowAnchorsToPrompt
  };

  const rightContextProps = {
    uiState: { layoutSections, toggleLayoutSection, mode, setStatus, setMessage, status },
    referenceState: {
      referenceFiles, videoReferenceFiles, referenceSideCount, referenceSideLimit,
      maskEditorRef, maskSourceFile, maskSourcePreview, setReferenceItems,
      maskExportUrl, setMaskExportUrl, clearReferenceImages, handleMaskExportReady,
      selectedCanvasNode, generateMaskFromPanel, videoDropActive, setVideoDropActive,
      appendVideoReferenceImage, videoReferencePasteFiles, videoReferencePreviews,
      referencePreviews, selectedLibraryReferenceThumb, selectedLibraryReferenceFull,
      selectedLibraryReferenceFallback, selectedLibraryReferenceTitle, selectedCase,
      referenceDropActive, setReferenceDropActive, appendReferenceImages, referencePasteFiles,
      referenceItems, updateReferenceRole, moveReferenceImage, removeReferenceImage,
      removeVideoReferenceImage
    },
    promptState: { sidePromptText, sidePromptSource, prompt, copySidePrompt, promptSuggestion, replaceSuggestion, useSuggestionForGenerate },
    providerState: { videoModel, model },
    resultState: { setPreviewImage }
  };

  const parameterDrawerProps = {
    uiState: {
      activeWorkspace, availableDeskModes, mode, setMode, deskModeLabel, layoutSections,
      toggleLayoutSection, composerRouteLabel
    },
    promptState: {
      selectedCase, categoryLabel, visiblePromptPresets, applyPromptPreset, caseResolving,
      activeRecipeId, applyCreativeRecipe, negativePrompt, setNegativePrompt,
      optimizeCurrentPrompt, optimizingPrompt
    },
    referenceState: { referenceFiles, videoReferenceFiles },
    providerState: {
      hasVideoModels, videoModel, setVideoModel, videoModelOptions, model, setModel,
      imageModelOptions, currentImageProvider, usesPlatformProvider, modelsStatus,
      activeVideoModelInfo, activeModelInfo
    },
    paramState: {
      videoDuration, setVideoDuration, videoAspect, setVideoAspect, videoFps, setVideoFps,
      videoSize, videoMotion, setVideoMotion, videoMotionLabel, videoStyle, setVideoStyle,
      videoStyleLabel, videoQuality, setVideoQuality, countValue, setCount, imageCountRange,
      aspect, setAspect, imageAspectOptions, aspectLabel, setCustomSize, customSize,
      customSizeOptions, customSizeLabel, quality, setQuality, imageQualityOptions, qualityLabel,
      resolutionTier, setResolutionTier, imageResolutionTierOptions, resolutionTierLabel,
      outputFormat, setOutputFormat, imageOutputFormatOptions, moderation, setModeration,
      moderationLabel, size
    },
    generationState: {
      videoTask, usageSummary, handleGenerateAction, generationActionClass, generationActionDisabled,
      generationActionIcon, generationActionLabel, progress, status, timing, message, isGenerating,
      stopGeneration
    }
  };

  const composerSectionProps = {
    uiState: {
      workspaceFlowMode, activeWorkspace, layoutSections, toggleLayoutSection, updateLayoutSections,
      composerFolded, foldComposerPanel, toggleComposerFold, openComposerPanel, composerRouteLabel,
      composerThreadHasContent, composerGenerationVisible, selectedCanvasNode, composerThreadRef,
      mode, setMode, deskModeLabel, availableDeskModes
    },
    promptState: {
      assistantMessages, setPrompt, prompt, optimizingPrompt, sendAssistantMessage,
      handleComposerPromptFocus, handleComposerPromptKeyDown, handleComposerPromptPaste,
      composerPromptPlaceholder
    },
    referenceState: {
      referenceDropActive, videoDropActive, handleComposerReferenceDragEnter,
      handleComposerReferenceDragLeave, handleComposerReferenceDragOver, handleComposerReferenceDrop
    },
    providerState: {
      model, setModel, videoModel, setVideoModel, providerProfiles, activeProviderProfileId,
      onSelectProvider, onOpenSettings, currentImageProvider, hasVideoModels, imageModelOptions, videoModelOptions
    },
    paramState: {
      outputFormat, countValue, setCount, aspect, setAspect, aspectLabel, imageAspectOptions,
      imageCountRange, imageCountSuffix, imageQualityOptions, imageResolutionTierOptions, quality,
      setQuality, qualityLabel, resolutionTier, setResolutionTier, resolutionTierLabel,
      setCustomSize, videoAspect, setVideoAspect, videoDuration, setVideoDuration
    },
    generationState: {
      isGenerating, progress, status, message, timing, stopGeneration, openRegenerateDialog,
      composerNow, caseResolving, generationActionClass, generationActionDisabled,
      compactGenerationActionIcon, generationActionLabel, handleGenerateAction, autoTune: autoTuneWithAssistant
    },
    resultState: {
      hasPrimaryResult, videoResults, results, currentDownloadMeta, setPreviewVideo,
      setPreviewImage, handleShareResult, compareBeforeUrl, openCompareForResult,
      handleExtendResultToCanvas, onCritiqueResult: autoTune?.critiqueResult
    }
  };

  const singleWorkspaceProps = {
    t,
    promptState: {
      prompt, setPrompt, handleComposerPromptPaste, handleSinglePromptKeyDown,
      handleReversePromptFromReference, reversingPrompt, optimizeCurrentPrompt, optimizingPrompt,
      promptSuggestion, replaceSuggestion, useSuggestionForGenerate,
      dismissSuggestion: setPromptSuggestion ? () => setPromptSuggestion(null) : undefined
    },
    referenceState: {
      isVideoSingleMode,
      singleReferenceCount: isVideoSingleMode ? videoReferenceFiles.length : referenceFiles.length,
      singleReferenceLimit: isVideoSingleMode ? 1 : IMAGE_REFERENCE_LIMIT,
      selectedCanvasNode, detectedPngMeta, applyDetectedPngMeta, setDetectedPngMeta,
      singleReferenceDropActive: isVideoSingleMode ? videoDropActive : referenceDropActive,
      setVideoDropActive, setReferenceDropActive, appendVideoReferenceImage, appendReferenceImages,
      videoReferencePasteFiles, referencePasteFiles,
      singleReferencePreviews: isVideoSingleMode ? videoReferencePreviews : referencePreviews,
      selectedLibraryReferenceThumb, selectedLibraryReferenceFull, selectedLibraryReferenceFallback,
      selectedLibraryReferenceTitle, selectedCase,
      singleReferenceFiles: isVideoSingleMode ? videoReferenceFiles : referenceFiles,
      removeVideoReferenceImage, removeReferenceImage
    },
    providerState: {
      providerProfiles, activeProviderProfileId, assistantRoute, onSelectProvider, onOpenSettings, onSyncModels,
      providerSettings, apiKey, hasVideoModels, videoModel, setVideoModel, videoModelOptions,
      model, setModel, imageModelOptions, currentImageProvider, modelsStatus
    },
    paramState: {
      videoAspect, setVideoAspect, videoDuration, setVideoDuration, videoFps, setVideoFps,
      videoMotion, setVideoMotion, videoMotionLabel, videoStyle, setVideoStyle, videoStyleLabel,
      videoQuality, setVideoQuality, aspect, setAspect, aspectLabel, imageAspectOptions,
      setCustomSize, customSize, customSizeOptions, customSizeLabel, quality, setQuality,
      imageQualityOptions, qualityLabel, resolutionTier, setResolutionTier,
      imageResolutionTierOptions, resolutionTierLabel, imageCountRange, countValue, setCount,
      singleAdvancedOpen, setSingleAdvancedOpen, outputFormat, setOutputFormat,
      imageOutputFormatOptions, moderation, setModeration, moderationLabel
    },
    generationState: {
      handleGenerateAction, generationActionClass, generationActionDisabled,
      generationActionIcon, generationActionLabel, isGenerating, message, timing,
      progress, status, stopGeneration, autoTune: autoTuneWithAssistant
    },
    resultState: {
      hasPrimaryResult,
      singleResultCount: isVideoSingleMode ? videoResults.length : results.length,
      videoResults, currentDownloadMeta, setPreviewVideo, setPreviewImage,
      handleShareResult, results, compareBeforeUrl, openCompareForResult,
      handleExtendResultToCanvas, onCritiqueResult: autoTune?.critiqueResult,
      onOpenInspiration: onOpenWorkspace ? () => onOpenWorkspace('inspiration') : undefined
    }
  };

  const regenerateProps = {
    mode, prompt, progress, status, message, isGenerating, imageAspectOptions, imageCountRange,
    imageModelOptions, imageQualityOptions, imageResolutionTierOptions, aspect, aspectLabel,
    countValue, model, onAspectChange: setAspect,
    onCountChange: (value) => setCount(clampCountForProvider(value, currentImageProvider, normalizeCount)),
    onConfirm: () => enqueueGeneration(),
    onModelChange: setModel, onOpenBottomParams: openBottomParamShelf, onQualityChange: setQuality,
    onResolutionTierChange: setResolutionTier, quality, qualityLabel, resolutionTier,
    resolutionTierLabel, videoAspect, videoAspectOptions: VIDEO_ASPECT_OPTIONS,
    videoDuration, videoDurations: VIDEO_DURATIONS, videoModel, videoModelOptions,
    onVideoAspectChange: setVideoAspect, onVideoDurationChange: setVideoDuration, onVideoModelChange: setVideoModel
  };

  const generationConfirmProps = {
    billingLabel: generationConfirmTask?.mode === 'video'
      ? modelBillingUnitLabel(confirmTaskModelInfo, t('params.videoUnit', '段'), 1, t)
      : modelBillingLabel(confirmTaskModelInfo, generationConfirmTask?.count || 1, t),
    confirmLabel: confirmTaskPrimaryLabel,
    countLabel: confirmTaskCountLabel,
    modeLabel: generationConfirmTask?.mode === 'video' ? t('workspace.video', '视频创作') : deskModeLabel(generationConfirmTask?.mode || mode),
    modelLabel: generationConfirmTask?.mode === 'video' ? generationConfirmTask?.videoModel : generationConfirmTask?.model,
    onAdjustParams: adjustGenerationParams,
    onClose: closeGenerationConfirm,
    onConfirm: confirmGenerationAction,
    outputLabel: confirmTaskOutputLabel,
    providerLabel: providerLabel(providerSettings, apiKey, t),
    queueLabel: confirmTaskQueueLabel,
    referenceLabel: confirmTaskReferenceLabel,
    routeLabel: confirmTaskRouteLabel,
    skipConfirmNextTime: skipSingleConfirm,
    onToggleSkipConfirm: setSkipSingleConfirm
  };

  return {
    paletteCommands,
    canvasPlaneProps,
    storyboardProps,
    rightContextProps,
    parameterDrawerProps,
    composerSectionProps,
    singleWorkspaceProps,
    regenerateProps,
    generationConfirmProps
  };
}
