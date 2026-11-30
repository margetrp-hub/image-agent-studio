import React, { useEffect, useMemo } from 'react';
import { Redo2, Sparkles } from 'lucide-react';
import { buildDeskPaletteCommands } from '../components/deskCommands.js';
import {
  categoryLabel,
  connectionReady,
  imageUrlToFile,
  providerSetupMessage
} from '../util/studioHelpers.js';
import { assetPath, displayResultUrl } from '../util/assets.js';
import { providerLabel } from '../util/providerSettings.js';
import { templatePreviewImage, templateReferenceFullImage, templateReferenceThumb, templateThumbnail } from '../util/templates.js';
import { resolveProviderRequest } from '../generation/modelSync.js';
import { modelBillingLabel, modelBillingUnitLabel } from '../util/billing.js';
import { endpointForGenerationTask } from '../generation/executor.js';
import { canvasEdgeLineageClass, nodeHeight, nodeWidth } from '../util/canvasGeometry.js';
import {
  CANVAS_PERFORMANCE_EDGE_THRESHOLD,
  CANVAS_PERFORMANCE_NODE_THRESHOLD,
  CANVAS_VIRTUALIZATION_MARGIN
} from '../util/canvasConstants.js';
import { RESOLUTION_TIER_LABELS } from '../util/resultFiles.js';
import { prepareCommunityInspirationDraft } from '../util/share.js';
import { CURRENT_PROJECT_QUEUE_STATUSES, activeGenerationQueueCount } from '../util/generationJobs.js';
import { VIDEO_ASPECT_OPTIONS, VIDEO_DURATIONS } from '../util/videoOptions.js';
import { IMAGE_REFERENCE_LIMIT, createReferenceItem, supportedReferenceFiles } from '../util/reference.js';
import { clampCountForProvider } from '../providers/index.js';
import { normalizeCount } from '../util/imageOptions.js';

/**
 * Builds memoized canvas/composer/overlay view-models and interaction handlers
 * for CreationDesk so the root component remains a slim presentation shell.
 */
export function useDeskViewModels({
  state,
  props,
  actions
}) {
  const {
    activeWorkspace, selectedCase, apiKey, providerSettings, providerProfiles = [],
    activeProviderProfileId = '', onSelectProvider, modelOptions, modelsStatus, usageSummary,
    isAuthenticated, onOpenSettings, onOpenMissingConnection, onOpenWorkspace, onShareResult, language, t
  } = props;
  const {
    switchWorkflowMode, switchWorkflowView, composerFolded, toggleComposerFold, foldComposerPanel,
    openComposerPanel, focusCanvasOnNodes, draftParameters, videoDraftParameters,
    buildGenerationTask, validateGenerationTask, enqueueGeneration, enqueueIndependentImageBatch,
    stopGeneration, optimizeCurrentPrompt, optimizingPrompt, sendAssistantMessage, replaceSuggestion,
    useSuggestionForGenerate, handleReversePromptFromReference, reversingPrompt, applyCreativeRecipe,
    applyPromptPreset, applyWorkflowAnchorsToPrompt, prepareWorkflowImageBatch, enqueueWorkflowVideoBatch,
    appendReferenceImages, applyDetectedPngMeta, appendVideoReferenceImage, referencePasteFiles,
    videoReferencePasteFiles, removeReferenceImage, clearReferenceImages, handleMaskExportReady,
    moveReferenceImage, updateReferenceRole, removeVideoReferenceImage, copyCanvasNodePrompt,
    setCanvasNodeAsReference, previewCanvasNode, deleteCanvasNode, openCanvasEditor, closeCanvasEditor,
    generateFromCanvasEditor, rerollCanvasNode, generateMaskFromPanel, changeCanvasEditorMode,
    setCanvasZoom, resetCanvasView, startCanvasNodeResize, startCanvasNodeDrag, startCanvasLink,
    finishCanvasLink, handleCanvasNodeMediaClick
  } = actions;

  const {
    mode, setMode, prompt, setPrompt, model, setModel, aspect, setAspect,
    customSize, setCustomSize, quality, setQuality, resolutionTier, setResolutionTier,
    outputFormat, setOutputFormat, moderation, setModeration, setCount,
    videoModel, setVideoModel, videoAspect, setVideoAspect, videoDuration, setVideoDuration,
    videoFps, setVideoFps, videoMotion, setVideoMotion, videoStyle, setVideoStyle,
    videoQuality, setVideoQuality, negativePrompt, setNegativePrompt,
    videoReferenceFiles, videoReferencePreviews, status, setStatus, message, setMessage,
    results, videoResults, videoTask, previewImage, setPreviewImage, previewVideo, setPreviewVideo,
    progress, timing, composerNow, promptSuggestion, assistantMessages, activeRecipeId, caseResolving,
    referenceItems, setReferenceItems, referencePreviews, referenceDropActive, setReferenceDropActive,
    videoDropActive, setVideoDropActive, maskExportUrl, setMaskExportUrl,
    layoutSections, toggleLayoutSection, updateLayoutSections, showComposerForGeneration,
    workspaceFlowMode, workflowView, workflowCanvasActive, singleAdvancedOpen, setSingleAdvancedOpen,
    regenerateDialogOpen, setRegenerateDialogOpen, generationConfirmOpen, setGenerationConfirmOpen,
    generationConfirmTask, setGenerationConfirmTask, skipSingleConfirm, setSkipSingleConfirm,
    commandPaletteOpen, setCommandPaletteOpen, compareState, setCompareState,
    detectedPngMeta, setDetectedPngMeta, consistencyAnchors, setConsistencyAnchors,
    composerThreadRef, maskEditorRef, canvasNodesRef, generationRef, generationQueue,
    canvasView, canvasViewport, canvasNodes, canvasEdges, canvasLinkPreview,
    selectedCanvasNodeId, setSelectedCanvasNodeId, canvasLinkDraft, childNodeIds, parentNodeIds,
    linkedNodeIds, selectedCanvasNode, canvasEditorNodeId, canvasEditorPrompt,
    setCanvasEditorPrompt, canvasEditorMode, usesPlatformProvider, currentImageProvider,
    currentGenerationPlan, currentEditPlan, currentVideoPlan, imageAspectOptions,
    customSizeOptions, imageQualityOptions, imageResolutionTierOptions, imageOutputFormatOptions,
    imageCountRange, imageModelOptions, videoModelOptions, activeModelInfo, activeVideoModelInfo,
    hasVideoModels, availableDeskModes, size, countValue, videoSize, currentDownloadMeta,
    visiblePromptPresets, maxConcurrency
  } = state;

  const referenceFiles = referenceItems.map((item) => item.file);
  const isImageEditMode = mode === 'edit' || mode === 'mask';
  const deskModeLabel = (value) => {
    if (value === 'image') return t('mode.textToImage', '文生图');
    if (value === 'edit') return t('mode.referenceEdit', '参考图');
    if (value === 'mask') return t('mode.mask', 'Mask');
    return value;
  };
  const qualityLabel = (value) => {
    if (value === 'auto') return t('quality.auto', '自动');
    if (value === 'low') return t('quality.low', '低');
    if (value === 'medium') return t('quality.medium', '中');
    if (value === 'high') return t('quality.high', '高');
    return value;
  };
  const aspectLabel = (item) => (item.value === 'custom' ? t('params.manual', '手动') : item.label);
  const customSizeLabel = (item) => (item.value === 'auto' ? t('params.auto', '自动') : item.label);
  const videoMotionLabel = (item) => t(`params.motionOptions.${item.value}`, item.label);
  const videoStyleLabel = (item) => t(`params.styleOptions.${item.value}`, item.label);
  const moderationLabel = (value) => (value === 'auto' ? t('params.auto', '自动') : qualityLabel(value));
  const resolutionTierLabel = (item) => RESOLUTION_TIER_LABELS[item.value] || item.label;
  const imageCountSuffix = t('params.imageCountSuffix', '张');

  const canvasPerformanceMode = canvasNodes.length >= CANVAS_PERFORMANCE_NODE_THRESHOLD || canvasEdges.length >= CANVAS_PERFORMANCE_EDGE_THRESHOLD;
  const visibleCanvasNodeIds = useMemo(() => {
    const zoom = canvasView.zoom || 1;
    const margin = CANVAS_VIRTUALIZATION_MARGIN;
    const viewportWidth = Math.max(1, canvasViewport.width || 1);
    const viewportHeight = Math.max(1, canvasViewport.height || 1);
    const ids = new Set();
    for (const node of canvasNodes) {
      if (!node?.id) continue;
      const screenLeft = viewportWidth / 2 + canvasView.x + Number(node.x || 0) * zoom;
      const screenTop = viewportHeight / 2 + canvasView.y + Number(node.y || 0) * zoom;
      const screenRight = screenLeft + nodeWidth(node) * zoom;
      const screenBottom = screenTop + nodeHeight(node) * zoom;
      const nearViewport = screenRight >= -margin
        && screenLeft <= viewportWidth + margin
        && screenBottom >= -margin
        && screenTop <= viewportHeight + margin;
      if (nearViewport || node.id === selectedCanvasNodeId || node.id === canvasEditorNodeId || linkedNodeIds.has(node.id)) {
        ids.add(node.id);
      }
    }
    return ids;
  }, [
    canvasNodes, canvasView.x, canvasView.y, canvasView.zoom,
    canvasViewport.width, canvasViewport.height, selectedCanvasNodeId, canvasEditorNodeId, linkedNodeIds
  ]);

  const renderedCanvasEdges = useMemo(() => {
    if (!canvasPerformanceMode) return canvasEdges;
    return canvasEdges.filter((edge) => {
      const directlySelected = Boolean(selectedCanvasNodeId)
        && (edge.from.id === selectedCanvasNodeId || edge.to.id === selectedCanvasNodeId);
      return directlySelected || visibleCanvasNodeIds.has(edge.from.id) || visibleCanvasNodeIds.has(edge.to.id);
    });
  }, [canvasEdges, canvasPerformanceMode, visibleCanvasNodeIds, selectedCanvasNodeId, childNodeIds, parentNodeIds]);

  const resolveCanvasEdgeLineageClass = (edge) => canvasEdgeLineageClass(edge, selectedCanvasNodeId, childNodeIds, parentNodeIds);

  async function handleShareResult(url, index = 0, shareMeta = currentDownloadMeta) {
    if (!url && !shareMeta?.prompt) return;
    try {
      const matchingNode = [...canvasNodesRef.current].reverse().find((node) => node?.url === url || node?.persistedUrl === url);
      const draft = await prepareCommunityInspirationDraft({
        url: matchingNode?.persistedUrl || url,
        index,
        meta: {
          ...currentDownloadMeta,
          ...(shareMeta || {}),
          model: shareMeta?.model || shareMeta?.providerId || model,
          aspectRatio: shareMeta?.aspectRatio || shareMeta?.aspect || aspect,
          size: shareMeta?.size || size,
          quality: shareMeta?.quality || quality,
          resolutionTier: shareMeta?.resolutionTier || resolutionTier,
          outputFormat: shareMeta?.outputFormat || outputFormat,
          count: shareMeta?.count ?? countValue,
          referenceCount: shareMeta?.referenceCount ?? referenceItems.length
        }
      });
      await onShareResult?.(draft);
    } catch {
      setStatus('error');
      setMessage(t('statusMessages.resultShareFailed', '无法准备灵感投稿，请重试。'));
    }
  }

  const primaryImageResult = mode !== 'video' ? results[0] || '' : '';
  const primaryVideoResult = mode === 'video' ? videoResults[0] || '' : '';
  const hasPrimaryResult = Boolean(primaryImageResult || primaryVideoResult);
  const workPreviewImage = primaryImageResult
    ? primaryImageResult
    : mode === 'edit' && referencePreviews[0]
    ? referencePreviews[0]
    : mode === 'mask' && referencePreviews[0]
      ? referencePreviews[0]
    : mode === 'video' && videoReferencePreviews[0]
      ? videoReferencePreviews[0]
    : templatePreviewImage(selectedCase)
      ? assetPath(templatePreviewImage(selectedCase))
      : '';
  const workPreviewFallback = templateThumbnail(selectedCase);
  const previewAlt = primaryImageResult
    ? t('statusMessages.resultPreviewAlt', '生成结果 1')
    : mode === 'video' && videoReferenceFiles[0]
    ? videoReferenceFiles[0].name
    : isImageEditMode && referenceFiles[0]
    ? referenceFiles[0].name
    : selectedCase?.imageAlt || selectedCase?.title || 'Preview';

  const activeGenerationCount = generationQueue.filter((item) => item?.status === 'running').length;
  const activeQueuedGenerationCount = activeGenerationQueueCount(generationQueue);
  const availableGenerationSlots = maxConcurrency > 0 ? Math.max(0, maxConcurrency - activeQueuedGenerationCount) : Number.POSITIVE_INFINITY;
  const isGenerating = activeGenerationCount > 0 || (status === 'loading' && Boolean(generationRef.current.controller));
  const generationActionDisabled = usesPlatformProvider && (mode === 'video' ? !activeVideoModelInfo : !activeModelInfo);
  const generationActionClass = status === 'error' ? 'isRetryAction' : '';
  const needsReviewBeforeRetry = status === 'error' && progress.stage === 'pending_review';
  const generationActionLabel = isGenerating
    ? availableGenerationSlots > 0
      ? t('composer.parallelGenerate', '并行生成')
      : t('composer.queueMore', '加入队列')
    : needsReviewBeforeRetry
      ? t('composer.confirmRegenerate', '确认重新生成')
      : status === 'error'
        ? t('composer.regenerate', '重新生成')
        : t('composer.generate', '生成');
  const generationActionIcon = React.createElement(status === 'error' ? Redo2 : Sparkles, { size: 18 });
  const compactGenerationActionIcon = React.createElement(status === 'error' ? Redo2 : Sparkles, { size: 16 });

  const openRegenerateDialog = () => {
    showComposerForGeneration();
    updateLayoutSections({ bottomComposer: true, composerFolded: false, composerParameters: true });
    setRegenerateDialogOpen(true);
  };
  const openBottomParamShelf = () => {
    showComposerForGeneration();
    updateLayoutSections({ bottomComposer: true, composerFolded: false, composerParameters: true });
  };
  const openGenerationConfirm = (overrides = {}) => {
    const task = buildGenerationTask(overrides);
    if (!validateGenerationTask(task)) return;
    setGenerationConfirmTask(task);
    setGenerationConfirmOpen(true);
  };
  const closeGenerationConfirm = () => {
    setGenerationConfirmOpen(false);
    setGenerationConfirmTask(null);
  };
  const dispatchTaskIfConnected = (task) => {
    if (!connectionReady(providerSettings, apiKey, isAuthenticated)) {
      const providerRequest = resolveProviderRequest(providerSettings, apiKey);
      setStatus('error');
      setMessage(providerSetupMessage(providerSettings, providerRequest, t));
      if (onOpenMissingConnection) onOpenMissingConnection();
      else onOpenSettings();
      return;
    }
    enqueueIndependentImageBatch(task);
  };
  const confirmGenerationAction = () => {
    const task = generationConfirmTask;
    closeGenerationConfirm();
    if (task) dispatchTaskIfConnected(task);
  };
  const adjustGenerationParams = () => {
    closeGenerationConfirm();
    if (workspaceFlowMode === 'single') {
      setSingleAdvancedOpen(true);
      window.requestAnimationFrame(() => {
        document.querySelector('.singleParamsGrid, .singleGenerationFormPanel')?.scrollIntoView?.({
          behavior: 'smooth',
          block: 'nearest'
        });
      });
      return;
    }
    openBottomParamShelf();
  };
  const handleGenerateAction = () => {
    if (skipSingleConfirm && !needsReviewBeforeRetry && mode !== 'video' && countValue === 1) {
      const task = buildGenerationTask();
      if (!validateGenerationTask(task)) return;
      dispatchTaskIfConnected(task);
      return;
    }
    openGenerationConfirm();
  };

  const compareBeforeUrl = referencePreviews[0] || selectedCanvasNode?.url || (results.length > 1 ? results[0] : '');
  const openCompareForResult = (afterUrl, index = 0, meta = currentDownloadMeta) => {
    if (!compareBeforeUrl || !afterUrl) return;
    setCompareState({
      beforeUrl: compareBeforeUrl,
      afterUrl,
      beforeLabel: selectedCanvasNode ? `#${selectedCanvasNode.canvasIndex || 1}` : t('compare.beforeLabel', '原图 / 参考图'),
      afterLabel: `${t('compare.afterLabel', '生成结果')} #${index + 1}`,
      downloadMeta: meta
    });
  };
  const handleExtendResultToCanvas = async (url, index = 0) => {
    try {
      const file = await imageUrlToFile(displayResultUrl(url), `extend-${index + 1}.png`);
      setReferenceItems([createReferenceItem(file, 'identity')]);
      setMode('edit');
      updateLayoutSections({ flowMode: 'canvas', references: true, bottomComposer: true, composerFolded: false });
      setStatus('success');
      setMessage(t('canvas.extendedToCanvas', '已将生成结果推回画布并设为参考图，可直接继续修改。'));
    } catch {
      updateLayoutSections({ flowMode: 'canvas', bottomComposer: true, composerFolded: false });
    }
  };
  const switchWorkbenchMode = (nextWorkspace) => {
    if (nextWorkspace === activeWorkspace) return;
    if (nextWorkspace === 'image') setMode((current) => (current === 'video' ? 'image' : current));
    if (nextWorkspace === 'video') {
      setMode('video');
      updateLayoutSections({ bottomComposer: true, composerFolded: false, composerParameters: false });
    }
    window.queueMicrotask(() => onOpenWorkspace?.(nextWorkspace));
  };

  const maskSourcePreview = referencePreviews[0] || (mode === 'mask' && selectedCanvasNode && selectedCanvasNode.kind !== 'video' ? selectedCanvasNode.url : '');
  const maskSourceFile = referenceFiles[0] || (maskSourcePreview ? { name: selectedCanvasNode ? `#${selectedCanvasNode.canvasIndex || 1}.png` : 'reference.png' } : null);
  const selectedLibraryReferenceThumb = mode === 'image' && selectedCase ? assetPath(templateReferenceThumb(selectedCase)) : '';
  const selectedLibraryReferenceFull = mode === 'image' && selectedCase ? assetPath(templateReferenceFullImage(selectedCase)) : '';
  const selectedLibraryReferenceFallback = selectedLibraryReferenceThumb && selectedLibraryReferenceThumb !== selectedLibraryReferenceFull ? selectedLibraryReferenceThumb : '';
  const selectedLibraryReferenceTitle = selectedCase?.title || t('references.libraryPreview', '灵感图');
  const referenceSideCount = mode === 'mask' ? (maskSourcePreview ? 1 : 0) : mode === 'video' ? videoReferenceFiles.length : referenceFiles.length;
  const referenceSideLimit = mode === 'mask' || mode === 'video' ? 1 : IMAGE_REFERENCE_LIMIT;

  const routeEndpoints = { video: currentVideoPlan.endpoint, edits: currentEditPlan.endpoint, generations: currentGenerationPlan.endpoint };
  const composerRouteLabel = endpointForGenerationTask({
    mode,
    referenceCount: referenceFiles.length,
    hasCanvasReference: Boolean(selectedCanvasNode?.url),
    endpoints: routeEndpoints
  });
  const composerGenerationVisible = status === 'loading' || status === 'success' || progress.stage === 'failed' || progress.stage === 'pending_review' || (status === 'error' && Boolean(message));
  const composerThreadHasContent = Boolean(assistantMessages.length);
  const activeGenerationQueueItems = generationQueue.filter((item) => CURRENT_PROJECT_QUEUE_STATUSES.has(item.status));

  const confirmTaskModelInfo = generationConfirmTask?.mode === 'video'
    ? videoModelOptions.find((item) => item.id === generationConfirmTask.videoModel)
    : imageModelOptions.find((item) => item.id === generationConfirmTask?.model);
  const confirmTaskReferenceCount = generationConfirmTask
    ? generationConfirmTask.mode === 'video'
      ? (generationConfirmTask.videoReferenceFiles || []).length
      : Math.min(IMAGE_REFERENCE_LIMIT, (generationConfirmTask.referenceItems || []).filter((item) => item?.file).length
        + (generationConfirmTask.selectedCanvasNodeSnapshot?.url && generationConfirmTask.selectedCanvasNodeSnapshot?.kind !== 'video' && (generationConfirmTask.mode === 'edit' || generationConfirmTask.mode === 'mask') ? 1 : 0))
    : 0;
  const confirmTaskReferenceLimit = generationConfirmTask?.mode === 'video' || generationConfirmTask?.mode === 'mask' ? 1 : IMAGE_REFERENCE_LIMIT;
  const confirmTaskRouteLabel = generationConfirmTask
    ? endpointForGenerationTask({
      mode: generationConfirmTask.mode,
      referenceCount: confirmTaskReferenceCount,
      hasMask: Boolean(generationConfirmTask.maskFile),
      endpoints: routeEndpoints
    })
    : '';
  const confirmTaskOutputLabel = generationConfirmTask?.mode === 'video'
    ? `${generationConfirmTask.videoAspect} · ${generationConfirmTask.videoDuration}s · ${generationConfirmTask.videoFps}fps`
    : generationConfirmTask
      ? `${generationConfirmTask.size} · ${RESOLUTION_TIER_LABELS[generationConfirmTask.resolutionTier] || generationConfirmTask.resolutionTier} · ${qualityLabel(generationConfirmTask.quality)}`
      : '';
  const confirmTaskCountLabel = generationConfirmTask?.mode === 'video'
    ? `1 ${t('params.videoUnit', '段')}`
    : generationConfirmTask ? `${generationConfirmTask.count}${imageCountSuffix}` : '';
  const confirmTaskReferenceLabel = generationConfirmTask
    ? `${confirmTaskReferenceCount}/${confirmTaskReferenceLimit}${generationConfirmTask.mode === 'mask' && generationConfirmTask.maskFile ? ' · Mask' : ''}`
    : '';
  const confirmTaskQueueLabel = activeQueuedGenerationCount && availableGenerationSlots > 0
    ? t('composer.confirmQueueParallel', '确认后并行执行，还可使用 {count} 个并发位', { count: availableGenerationSlots })
    : activeQueuedGenerationCount
      ? t('composer.confirmQueueBehind', '当前并发已满，确认后进入等待队列')
      : t('composer.confirmQueueNow', '确认后立即开始');
  const confirmTaskPrimaryLabel = needsReviewBeforeRetry
    ? t('composer.confirmRegenerate', '确认重新生成')
    : status === 'error'
      ? t('composer.regenerate', '重新生成')
      : isGenerating || activeQueuedGenerationCount
        ? availableGenerationSlots > 0 ? t('composer.parallelGenerate', '并行生成') : t('composer.queueMore', '加入队列')
        : t('composer.confirmGeneratePrimary', '确认生成');

  const composerReferenceLimit = mode === 'video' ? 1 : IMAGE_REFERENCE_LIMIT;
  const sidePromptText = (promptSuggestion?.finalPrompt || promptSuggestion?.raw || prompt.trim() || selectedCanvasNode?.prompt || selectedCase?.prompt || selectedCase?.promptPreview || '').trim();
  const sidePromptSource = promptSuggestion
    ? t('context.promptSourceSuggestion', 'AI 建议')
    : prompt.trim()
      ? t('context.promptSourceInput', '输入框')
      : selectedCanvasNode?.prompt
        ? t('context.promptSourceNode', '画布 #{index}', { index: selectedCanvasNode.canvasIndex || '' })
        : selectedCase?.title
        ? t('context.promptSourceLibrary', '灵感库')
        : t('context.promptSourceEmpty', '等待输入');
  const copySidePrompt = async () => {
    if (!sidePromptText) return;
    await navigator.clipboard.writeText(sidePromptText);
    setStatus('success');
    setMessage(t('statusMessages.promptCopied', '提示词已复制。'));
    window.setTimeout(() => setStatus('idle'), 1200);
  };
  const composerPromptPlaceholder = selectedCanvasNode
    ? t('composer.placeholderCanvas', '写下要怎样延续这张图：换背景、加产品、调整风格... Enter 直接生成')
    : t('composer.placeholder', '写下提示词或创作想法，Enter 直接生成；点左侧小按钮才会调用 AI 优化。');
  const handleComposerReferenceDragEnter = (event) => {
    if (!supportedReferenceFiles(event.dataTransfer?.files || event.dataTransfer?.items, composerReferenceLimit).length) return;
    event.preventDefault();
    if (mode === 'video') setVideoDropActive(true);
    else setReferenceDropActive(true);
  };
  const handleComposerReferenceDragOver = handleComposerReferenceDragEnter;
  const handleComposerReferenceDragLeave = () => {
    setReferenceDropActive(false);
    setVideoDropActive(false);
  };
  const handleComposerReferenceDrop = (event) => {
    const files = supportedReferenceFiles(event.dataTransfer?.files, composerReferenceLimit);
    if (!files.length) return;
    event.preventDefault();
    setReferenceDropActive(false);
    setVideoDropActive(false);
    if (mode === 'video') appendVideoReferenceImage(files);
    else appendReferenceImages(files);
  };
  const handleComposerPromptPaste = (event) => {
    if (mode === 'video') videoReferencePasteFiles(event);
    else referencePasteFiles(event);
  };
  const handleComposerPromptFocus = () => {
    if (!layoutSections.bottomComposer || layoutSections.composerFolded) openComposerPanel();
  };
  const handleComposerPromptKeyDown = (event) => {
    if (event.nativeEvent?.isComposing || event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Enter' && event.ctrlKey) {
      event.preventDefault();
      sendAssistantMessage();
      return;
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      handleGenerateAction();
    }
  };
  const handleSinglePromptKeyDown = (event) => {
    if (event.nativeEvent?.isComposing || event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      handleGenerateAction();
    }
  };
  const isVideoSingleMode = mode === 'video';
  const openWorkflowComposerForNode = (node, nextMode = node?.kind === 'video' ? 'video' : 'image') => {
    if (!node) return;
    setSelectedCanvasNodeId(node.id);
    setMode(nextMode);
    setPrompt(nextMode === 'video' ? t('workflow.defaultVideoInstruction', '基于这个关键帧生成连贯镜头，保持人物、场景、光线和构图一致。') : '');
    updateLayoutSections({ bottomComposer: true, composerFolded: false, composerParameters: false });
  };

  useEffect(() => {
    const onGlobalKeyDown = (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setCommandPaletteOpen((open) => !open);
        return;
      }
      if (event.defaultPrevented) return;
      const inInput = Boolean(event.target?.closest?.('input, textarea, select, [contenteditable="true"]'));
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'l') {
        event.preventDefault();
        switchWorkflowMode(workspaceFlowMode === 'single' ? 'canvas' : 'single');
        return;
      }
      if (!inInput && event.altKey && !event.ctrlKey && !event.metaKey) {
        if (event.key === '1') {
          event.preventDefault();
          switchWorkflowMode('single');
        } else if (event.key === '2') {
          event.preventDefault();
          switchWorkflowMode('canvas');
        }
      }
    };
    window.addEventListener('keydown', onGlobalKeyDown);
    return () => window.removeEventListener('keydown', onGlobalKeyDown);
  }, [workspaceFlowMode]);

  const paletteCommands = !commandPaletteOpen ? [] : buildDeskPaletteCommands({
    generationActionDisabled, handleGenerateAction, optimizingPrompt, optimizeCurrentPrompt,
    reversingPrompt, referenceFiles, selectedCanvasNode, handleReversePromptFromReference,
    compareBeforeUrl, results, openCompareForResult, workspaceFlowMode, switchWorkflowMode,
    onOpenWorkspace, onOpenSettings, skipSingleConfirm, setSkipSingleConfirm,
    activeGenerationQueueItems, clearCompletedQueueTasks: actions.clearCompletedQueueTasks, t
  });

  const canvasPlaneProps = {
    canvasView, canvasNodes, selectedCanvasNode, setCanvasZoom, resetCanvasView,
    frameCanvasNodes: actions.frameCanvasNodes, renderedCanvasEdges, canvasLinkPreview, selectedCanvasNodeId,
    canvasLinkDraft, canvasPerformanceMode, resolveCanvasEdgeLineageClass, outputFormat,
    currentDownloadMeta, visibleCanvasNodeIds, childNodeIds, parentNodeIds, linkedNodeIds,
    canvasEditorNodeId, canvasEditorPrompt, canvasEditorMode, status,
    generationActionClass, generationActionDisabled, generationActionLabel,
    startCanvasNodeDrag, startCanvasNodeResize, finishCanvasLink, startCanvasLink,
    handleCanvasNodeMediaClick, openCanvasEditor, closeCanvasEditor, setCanvasEditorPrompt,
    changeCanvasEditorMode, previewCanvasNode, handleShareResult, setCanvasNodeAsReference,
    copyCanvasNodePrompt, deleteCanvasNode, generateFromCanvasEditor, rerollCanvasNode,
    imageAspectOptions, primaryVideoResult, mode, openBottomParamShelf,
    workPreviewImage, workPreviewFallback, previewAlt, hasPrimaryResult, selectedCase
  };

  const storyboardProps = {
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
    consistencyAnchors,
    onConsistencyAnchorsChange: setConsistencyAnchors,
    onApplyAnchorsToPrompt: applyWorkflowAnchorsToPrompt
  };

  const rightContextProps = {
    uiState: { layoutSections, toggleLayoutSection, mode, setStatus, setMessage, status },
    referenceState: {
      referenceFiles, videoReferenceFiles, referenceSideCount, referenceSideLimit,
      maskEditorRef, maskSourceFile, maskSourcePreview, setReferenceItems: state.setReferenceItems,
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
      onSelectProvider, currentImageProvider, hasVideoModels, imageModelOptions, videoModelOptions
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
      compactGenerationActionIcon, generationActionLabel, handleGenerateAction
    },
    resultState: {
      hasPrimaryResult, videoResults, results, currentDownloadMeta, setPreviewVideo,
      setPreviewImage, handleShareResult, compareBeforeUrl, openCompareForResult,
      handleExtendResultToCanvas
    }
  };

  const singleWorkspaceProps = {
    t,
    promptState: {
      prompt, setPrompt, handleComposerPromptPaste, handleSinglePromptKeyDown,
      handleReversePromptFromReference, reversingPrompt, optimizeCurrentPrompt, optimizingPrompt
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
      providerProfiles, activeProviderProfileId, onSelectProvider, onOpenSettings,
      providerSettings, apiKey, hasVideoModels, videoModel, setVideoModel, videoModelOptions,
      model, setModel, imageModelOptions, currentImageProvider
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
      progress, status, stopGeneration
    },
    resultState: {
      hasPrimaryResult,
      singleResultCount: isVideoSingleMode ? videoResults.length : results.length,
      videoResults, currentDownloadMeta, setPreviewVideo, setPreviewImage,
      handleShareResult, results, compareBeforeUrl, openCompareForResult,
      handleExtendResultToCanvas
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
    deskModeLabel,
    openGenerationConfirm,
    handleGenerateAction,
    switchWorkbenchMode,
    activeGenerationQueueItems,
    composerThreadHasContent,
    paletteCommands,
    canvasPlaneProps,
    storyboardProps,
    rightContextProps,
    parameterDrawerProps,
    composerSectionProps,
    singleWorkspaceProps,
    regenerateProps,
    generationConfirmProps,
    regenerateDialogOpen,
    setRegenerateDialogOpen,
    generationConfirmOpen,
    generationConfirmTask,
    commandPaletteOpen,
    setCommandPaletteOpen,
    compareState,
    setCompareState,
    previewImage,
    setPreviewImage,
    previewVideo,
    setPreviewVideo,
    hasPrimaryResult,
    canvasPerformanceMode
  };
}
