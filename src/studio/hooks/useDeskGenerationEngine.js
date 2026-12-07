import { useRef } from 'react';
import { resolveProviderAdapter } from '../providers/adapters.js';
import { platformModelSupports } from '../providers/platformCatalog.js';
import { endpointForGenerationTask } from '../generation/executor.js';
import { resolveProviderRequest } from '../generation/modelSync.js';
import { buildCanvasContinuationPlan } from '../generation/promptComposition.js';
import { runDeskImageGeneration, runDeskVideoGeneration } from '../generation/deskGenerationRunners.js';
import { saveDraft } from '../storage/draftStorage.js';
import { GENERATION_STALL_NOTICE_MS, GENERATION_TIMEOUT_MS, generationErrorMessage } from '../util/generationJobs.js';
import { normalizeCount } from '../util/imageOptions.js';
import { usesGatewayAccount } from '../util/providerSettings.js';
import { formatQualityLabel, RESOLUTION_TIER_LABELS } from '../util/resultFiles.js';
import { connectionReady, providerSetupMessage } from '../util/studioHelpers.js';
import { normalizeVideoDuration, normalizeVideoFps, videoSizeFromAspect } from '../util/videoOptions.js';
import { useDeskGenerationEngineQueue } from './useDeskQueueController.js';
import { useRemoteGenerationSync } from './useRemoteGenerationSync.js';

/**
 * Orchestrates remote job sync, local generation queue scheduling,
 * parameter resolution, timeout guards, and image/video dispatch runners.
 */
export function useDeskGenerationEngine({
  state,
  providerRuntime,
  refs,
  callbacks,
  t
}) {
  const {
    sessionId,
    workspaceFlowMode,
    mode,
    prompt,
    model,
    aspect,
    customSize,
    size,
    quality,
    resolutionTier,
    outputFormat,
    moderation,
    countValue,
    videoModel,
    videoAspect,
    videoDuration,
    videoFps,
    videoMotion,
    videoStyle,
    videoQuality,
    negativePrompt,
    referenceItems,
    referenceFiles,
    videoReferenceFiles,
    selectedCase,
    selectedCanvasNode,
    selectedCanvasNodeId,
    layoutSections,
    status,
    progress,
    caseResolving,
    autoRunActive = false
  } = state;

  const {
    providerSettings,
    apiKey,
    client,
    modelOptions,
    modelsStatus,
    hasSyncedVideoModels,
    usesPlatformProvider,
    isAuthenticated,
    remoteSessionReady,
    persistenceKey,
    canClientGenerationFallback,
    currentGenerationPlan,
    currentEditPlan
  } = providerRuntime;

  const {
    maskEditorRef,
    canvasNodesRef,
    generationRef,
    generationQueueRef,
    generationQueueRunnerRef,
    generationQueueActiveCountRef,
    generationContextsRef,
    recoveredJobIdsRef,
    batchTaskResultsRef,
    maxConcurrencyRef
  } = refs;

  const {
    setMaxConcurrency,
    commitGenerationQueue,
    applyGenerationTaskSnapshot,
    appendCanvasNodes,
    selectedCanvasReferenceFiles,
    composedGenerationPrompt,
    draftParameters,
    videoDraftParameters,
    showComposerForGeneration,
    setResults,
    setVideoResults,
    setResultBatchMeta,
    setVideoTask,
    setPrompt,
    setStatus,
    setProgress,
    setTiming,
    setMessage,
    onRequireLogin,
    onOpenSettings,
    onProfileRefresh,
    onHistoryAdd,
    onImageRoundComplete,
    onImageRoundFailed
  } = callbacks;

  const runTaskExecutorRef = useRef(null);

  const {
    syncRemoteGenerationJob,
    clearRemoteGenerationJob,
    waitForServerJob
  } = useRemoteGenerationSync({
    sessionId,
    remoteSessionReady,
    persistenceKey,
    refs: { canvasNodesRef, generationRef, generationQueueRef, recoveredJobIdsRef },
    callbacks: {
      commitGenerationQueue,
      appendCanvasNodes,
      setResults,
      setResultBatchMeta,
      setStatus,
      setProgress,
      setTiming,
      setMessage
    },
    t
  });

  const queueController = useDeskGenerationEngineQueue({
    state: {
      sessionId,
      workspaceFlowMode,
      mode,
      prompt,
      model,
      aspect,
      customSize,
      size,
      quality,
      resolutionTier,
      outputFormat,
      moderation,
      countValue,
      videoModel,
      videoAspect,
      videoDuration,
      videoFps,
      videoMotion,
      videoStyle,
      videoQuality,
      negativePrompt,
      referenceItems,
      videoReferenceFiles,
      selectedCanvasNode,
      selectedCanvasNodeId,
      layoutSections,
      caseResolving,
      providerSettings,
      hasSyncedVideoModels,
      modelsStatus
    },
    refs: {
      maskEditorRef,
      generationRef,
      generationQueueRef,
      generationQueueRunnerRef,
      generationQueueActiveCountRef,
      generationContextsRef,
      batchTaskResultsRef,
      maxConcurrencyRef,
      runTaskExecutorRef
    },
    callbacks: {
      setMaxConcurrency,
      commitGenerationQueue,
      applyGenerationTaskSnapshot,
      composedGenerationPrompt,
      showComposerForGeneration,
      setResults,
      setResultBatchMeta,
      setStatus,
      setProgress,
      setTiming,
      setMessage,
      clearRemoteGenerationJob,
      syncRemoteGenerationJob
    },
    t
  });

  function publishImageResults(urls, task) {
    const nextUrls = Array.isArray(urls) ? urls : [];
    if (!task?.batchId) {
      setResults(nextUrls);
      return;
    }
    batchTaskResultsRef.current.set(task.id, nextUrls);
    setResults([...batchTaskResultsRef.current.values()].flat());
  }

  async function generate(options = {}) {
    const task = options.task || null;
    const activeMode = task?.mode || mode;
    const configuredImageModel = String(providerSettings.imageGenerationModel || '').trim();
    const configuredEditModel = String(providerSettings.imageEditModel || '').trim();
    const configuredVideoModel = String(providerSettings.videoModel || '').trim();
    const activeModel = task?.model
      || ((activeMode === 'edit' || activeMode === 'mask') ? configuredEditModel : configuredImageModel)
      || model;
    const activePrompt = task?.prompt || (workspaceFlowMode === 'canvas' ? composedGenerationPrompt() : prompt.trim());
    const activeSelectedNode = task?.selectedCanvasNodeSnapshot
      || (workspaceFlowMode === 'canvas' ? selectedCanvasNode : null);
    const activeWorkflow = task?.workflow || (
      workspaceFlowMode === 'canvas' && activeSelectedNode && (activeMode === 'image' || activeMode === 'video')
        ? buildCanvasContinuationPlan(activeSelectedNode, task?.rawPrompt || prompt.trim(), { mode: activeMode }).workflow
        : null
    );
    const activeLineageParentId = workspaceFlowMode === 'canvas' ? activeSelectedNode?.id || '' : '';
    const activeReferenceItems = Array.isArray(task?.referenceItems) ? task.referenceItems : referenceItems;
    const activeReferenceFiles = task?.referenceItems?.map((item) => item.file).filter(Boolean) || referenceFiles;
    const activeVideoReferenceFiles = task?.videoReferenceFiles || videoReferenceFiles;
    const activeIsImageEditMode = activeMode === 'edit' || activeMode === 'mask';
    const activeSize = task?.size || size;
    const activeQuality = task?.quality || quality;
    const activeResolutionTier = task?.resolutionTier || resolutionTier;
    const activeOutputFormat = task?.outputFormat || outputFormat;
    const activeModeration = task?.moderation || moderation;
    const providerAdapter = resolveProviderAdapter({
      providerId: providerSettings.providerId,
      authMode: providerSettings.apiKeySource
    });
    const videoPlan = providerAdapter.buildVideoPlan();
    const activeImageParameters = providerAdapter.normalizeImageParameters({
      size: activeSize,
      quality: activeQuality,
      resolutionTier: activeResolutionTier,
      outputFormat: activeOutputFormat,
      moderation: activeModeration,
      count: task?.count || countValue,
      n: task?.count || countValue
    });
    const normalizedActiveSize = activeImageParameters.size;
    const normalizedActiveQuality = activeImageParameters.quality;
    const normalizedActiveResolutionTier = activeImageParameters.resolutionTier;
    const normalizedActiveOutputFormat = activeImageParameters.outputFormat;
    const normalizedActiveModeration = activeImageParameters.moderation;
    const activeCount = normalizeCount(activeImageParameters.count);
    const activeVideoModel = task?.videoModel || configuredVideoModel || videoModel;
    const activeVideoAspect = task?.videoAspect || videoAspect;
    const activeVideoDuration = normalizeVideoDuration(task?.videoDuration || task?.duration || videoDuration);
    const activeVideoFps = normalizeVideoFps(task?.videoFps || task?.fps || videoFps);
    const activeVideoMotion = task?.videoMotion || videoMotion;
    const activeVideoStyle = task?.videoStyle || videoStyle;
    const activeVideoQuality = task?.videoQuality || videoQuality;
    const activeNegativePrompt = task?.negativePrompt || negativePrompt;
    const activeVideoSize = videoSizeFromAspect(activeVideoAspect);
    if (caseResolving) {
      setStatus('error');
      setMessage(t('statusMessages.templateLoading', '模板提示词正在读取，请稍后。'));
      if (options.fromAutoTune) onImageRoundFailed?.({ reason: 'template_loading' });
      return false;
    }
    if (!options.fromQueue && status === 'loading' && !generationRef.current.controller) {
      setStatus('error');
      setProgress((current) => ({ ...current, stage: 'pending_review', percent: current.percent || 0 }));
      setMessage(t('statusMessages.disconnectedReview', '上一轮生成状态已经断开，请先确认历史图库/当前画布没有新结果，再点“确认重试”。'));
      return false;
    }
    if (progress.stage === 'pending_review') {
      setProgress({ stage: 'idle', percent: 0, completed: 0, total: activeCount });
      setMessage('');
    }
    const basePrompt = activePrompt;
    const lineageParentId = activeLineageParentId;
    if (!basePrompt) {
      setStatus('error');
      setMessage(caseResolving
        ? t('statusMessages.templateLoading', '模板提示词正在读取，请稍后。')
        : t('statusMessages.promptRequired', '请先填写提示词，或先选中一个画布节点继续。'));
      return false;
    }
    const willUseCanvasReference = Boolean(activeSelectedNode && activeSelectedNode.kind !== 'video' && activeSelectedNode.url && (activeMode === 'edit' || activeMode === 'mask'));
    if (activeIsImageEditMode && !activeReferenceFiles.length && !willUseCanvasReference) {
      setStatus('error');
      setMessage(activeMode === 'mask'
        ? t('statusMessages.maskModeReferenceRequired', '请先在 Mask 模式上传参考图。')
        : t('statusMessages.referenceRequired', '请先上传参考图。'));
      return false;
    }
    let maskFile = null;
    if (activeMode === 'mask') {
      maskFile = options.maskFile || maskEditorRef.current?.exportMask?.() || null;
      if (!maskFile) {
        setStatus('error');
        setMessage(t('statusMessages.maskEditorRequired', '请先在 Mask 编辑器里上传参考图并涂抹要重绘的区域。'));
        return false;
      }
    }
    if ((usesGatewayAccount(providerSettings) || usesPlatformProvider) && !isAuthenticated) {
      saveDraft({
        caseId: selectedCase?.id || null,
        mode: activeMode,
        prompt: basePrompt,
        model: activeModel,
        ...draftParameters(),
        ...videoDraftParameters()
      });
      onRequireLogin({
        reason: t('auth.reasonProvider', '当前所选服务需要登录账号；你也可以改用自己的 API Key 免注册直接使用。')
      });
      return false;
    }
    const providerRequest = resolveProviderRequest(providerSettings, apiKey);
    const activeVideoGatewayBaseUrl = String(providerSettings.videoGatewayBaseUrl || '').trim() || providerRequest.gatewayBaseUrl || '';
    const activeRouteLabel = endpointForGenerationTask({
      mode: activeMode,
      referenceCount: activeReferenceFiles.length,
      hasCanvasReference: willUseCanvasReference,
      hasMask: Boolean(maskFile),
      endpoints: {
        video: videoPlan.createEndpoint,
        edits: currentEditPlan.endpoint,
        generations: currentGenerationPlan.endpoint
      }
    });
    if (usesPlatformProvider) {
      const operation = activeMode === 'video' ? 'video' : activeIsImageEditMode ? 'edit' : 'image';
      const optionsForOp = operation === 'video' ? modelOptions?.video : modelOptions?.image;
      const selected = optionsForOp?.find((item) => item.id === (operation === 'video' ? activeVideoModel : activeModel));
      if (!platformModelSupports(selected, operation) || selected.platformProviderId !== providerSettings.platformProviderId) {
        setStatus('error');
        setMessage(t('platform.modelUnavailable', '当前模型不可用，请刷新目录后重试。'));
        return false;
      }
    }
    if (!connectionReady(providerSettings, apiKey, isAuthenticated)) {
      setStatus('error');
      setMessage(providerSetupMessage(providerSettings, providerRequest, t));
      onOpenSettings();
      if (options.fromAutoTune) onImageRoundFailed?.({ reason: 'connection_not_ready' });
      return false;
    }
    if (!options.fromQueue) {
      generationRef.current.controller?.abort();
      for (const context of generationContextsRef.current.values()) {
        context.active = false;
        context.controller?.abort();
      }
      generationContextsRef.current.clear();
    }
    const requestId = generationRef.current.id + 1;
    const controller = new AbortController();
    const startedAt = Date.now();
    const generationId = `${startedAt}-${Math.random().toString(36).slice(2, 8)}`;
    const generationMeta = {
      mode: activeMode === 'video' ? 'video' : 'image',
      providerId: activeMode === 'video' ? activeVideoModel : activeModel,
      model: activeMode === 'video' ? activeVideoModel : activeModel,
      createdAt: new Date(startedAt).toISOString(),
      prompt: basePrompt,
      generationPrompt: basePrompt,
      size: activeSize,
      quality: activeQuality,
      resolutionTier: activeResolutionTier,
      outputFormat: activeOutputFormat,
      aspectRatio: activeMode === 'video' ? activeVideoAspect : (task?.aspectRatio || task?.aspect || aspect),
      moderation: normalizedActiveModeration,
      count: activeCount,
      referenceCount: activeReferenceFiles.length,
      sessionId,
      id: generationId,
      batchId: task?.batchId || '',
      batchIndex: Number(task?.batchIndex || 0),
      batchTotal: Number(task?.batchTotal || 1)
    };
    const timingState = { firstByteAt: null };
    let timeoutReached = false;
    const requestKey = options.queueTaskId || generationId;
    const requestContext = { id: requestId, taskKey: requestKey, controller, remoteJobId: '', active: true };
    generationContextsRef.current.set(requestKey, requestContext);
    generationRef.current = requestContext;
    const isCurrentRequest = () => requestContext.active && generationContextsRef.current.get(requestKey) === requestContext;
    const stallTimer = window.setTimeout(() => {
      if (!isCurrentRequest() || timingState.firstByteAt) return;
      setMessage(t('statusMessages.upstreamStall', '上游还没有返回数据，可能正在排队或生成较慢，请继续等待。'));
      setProgress((current) => current.stage === 'request' ? { ...current, stage: 'queued', percent: Math.max(current.percent || 0, 12) } : current);
    }, GENERATION_STALL_NOTICE_MS);
    const timeoutTimer = window.setTimeout(() => {
      if (!isCurrentRequest()) return;
      timeoutReached = true;
      requestContext.active = false;
      generationContextsRef.current.delete(requestKey);
      if (generationRef.current.taskKey === requestKey) {
        generationRef.current = { id: requestId + 1, controller: null };
      }
      setStatus('error');
      setProgress((current) => ({ ...current, stage: 'pending_review', percent: Math.max(current.percent || 0, 12) }));
      setMessage(t('errors.timeout', '前端等待超时，这次页面已结束等待；这不代表上游已经取消。本次请求可能仍在处理、排队或已经扣费，请稍后查看历史图库/当前画布，再决定是否重试。'));
      const timeoutError = new Error('GENERATION_TIMEOUT');
      timeoutError.code = 'GENERATION_TIMEOUT';
      controller.abort(timeoutError);
    }, GENERATION_TIMEOUT_MS);

    showComposerForGeneration();
    setStatus('loading');
    setResultBatchMeta(generationMeta);
    setProgress({ stage: 'request', percent: 8, completed: 0, total: activeCount });
    setTiming({
      status: 'running',
      startedAt,
      firstByteAt: null,
      completedAt: null,
      model: activeMode === 'video' ? activeVideoModel : activeModel,
      routeLabel: activeRouteLabel,
      spec: activeMode === 'video' ? `${activeVideoAspect} · ${activeVideoDuration}s · ${activeVideoFps}fps` : `${normalizedActiveSize} · ${formatQualityLabel(normalizedActiveQuality, t)} · ${RESOLUTION_TIER_LABELS[normalizedActiveResolutionTier] || normalizedActiveResolutionTier}`
    });
    setMessage(t('statusMessages.submitted', '已提交'));
    try {
      const commonRunnerArgs = {
        activeSelectedNode, providerSettings, apiKey, providerRequest, activeWorkflow, usesPlatformProvider,
        requestKey, requestContext, controller, options, isCurrentRequest, timingState, startedAt, selectedCase,
        client, generationMeta, sessionId, lineageParentId, basePrompt, generationRef, selectedCanvasReferenceFiles,
        syncRemoteGenerationJob, waitForServerJob, markGenerationTask: queueController.markGenerationTask,
        appendCanvasNodes, setResults, setProgress, setTiming, setStatus, setMessage, setPrompt,
        onHistoryAdd, onProfileRefresh, autoRunActive, t
      };
      if (activeMode === 'video') {
        return await runDeskVideoGeneration({
          ...commonRunnerArgs,
          hasSyncedVideoModels, activeVideoModel, modelsStatus, activeVideoReferenceFiles, activeVideoGatewayBaseUrl,
          videoPlan, activeVideoAspect, activeVideoDuration, activeVideoSize, activeVideoFps,
          activeVideoMotion, activeVideoStyle, activeVideoQuality, activeNegativePrompt, setVideoResults, setVideoTask
        });
      }
      return await runDeskImageGeneration({
        ...commonRunnerArgs,
        activeMode, activeModel, willUseCanvasReference, activeReferenceFiles, activeReferenceItems, maskFile,
        normalizedActiveSize, normalizedActiveQuality, normalizedActiveResolutionTier, normalizedActiveOutputFormat,
        normalizedActiveModeration, activeCount, aspect, customSize, task, isAuthenticated, canClientGenerationFallback,
        setResultBatchMeta, publishImageResults, onImageRoundComplete
      });
    } catch (error) {
      if (!isCurrentRequest() && !timeoutReached) return false;
      setStatus('error');
      const failedAt = Date.now();
      setTiming((current) => current ? { ...current, status: 'failed', firstByteAt: current.firstByteAt || timingState.firstByteAt, completedAt: failedAt } : current);
      const displayError = timeoutReached && error?.name === 'AbortError'
        ? Object.assign(new Error('GENERATION_TIMEOUT'), { code: 'GENERATION_TIMEOUT' })
        : error;
      setProgress((current) => ({ ...current, stage: timeoutReached || timingState.firstByteAt ? 'pending_review' : 'failed', percent: current.percent || 0 }));
      setMessage(generationErrorMessage(displayError, t));
      onImageRoundFailed?.({ reason: displayError?.code === 'GENERATION_STOPPED' ? 'stopped' : 'error', error: displayError });
      return false;
    } finally {
      const wasForeground = generationRef.current.taskKey === requestKey;
      requestContext.active = false;
      generationContextsRef.current.delete(requestKey);
      if (wasForeground) generationRef.current = { id: requestId, controller: null };
      window.clearTimeout(stallTimer);
      window.clearTimeout(timeoutTimer);
    }
  }

  runTaskExecutorRef.current = generate;

  return {
    ...queueController,
    generate
  };
}
