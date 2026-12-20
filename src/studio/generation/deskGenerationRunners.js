import {
  getImageUrls,
  getVideoUrls,
  loadSession,
  STUDIO_GATEWAY_PROXY,
  STUDIO_STANDALONE
} from '../../aiGatewayClient';
import {
  buildServerImageGenerationJobPayload,
  buildServerVideoGenerationJobPayload,
  imageGenerationRouteForMode
} from './executor.js';
import { generationFilesForJob as generationFilesForJobPure } from './taskBuilder.js';
import { createHistoryClient } from '../runtime/clients.js';
import { clearDraft } from '../storage/draftStorage.js';
import { payloadUsageSummary } from '../util/billing.js';
import { storedResultUrls } from '../util/formatters.js';
import {
  serverJobMessage,
  serverJobProgress
} from '../util/generationJobs.js';
import { withReferenceRoleHint, withResolutionHint } from '../util/imageOptions.js';
import { fileToDataUrl } from '../util/mask.js';
import { providerLabel, usesGatewayAccount } from '../util/providerSettings.js';
import { IMAGE_REFERENCE_LIMIT } from '../util/reference.js';
import { revokeBlobUrls } from '../util/studioHelpers.js';
import { progressText } from '../components/generationStatus.jsx';

export async function runDeskVideoGeneration({
  hasSyncedVideoModels,
  activeVideoModel,
  modelsStatus,
  activeVideoReferenceFiles,
  activeSelectedNode,
  providerSettings,
  apiKey,
  providerRequest,
  activeVideoGatewayBaseUrl,
  videoPlan,
  generationMeta,
  sessionId,
  lineageParentId,
  basePrompt,
  activeVideoAspect,
  activeVideoDuration,
  activeVideoSize,
  activeVideoFps,
  activeVideoMotion,
  activeVideoStyle,
  activeVideoQuality,
  activeNegativePrompt,
  activeWorkflow,
  usesPlatformProvider,
  requestKey,
  requestContext,
  controller,
  options,
  isCurrentRequest,
  timingState,
  startedAt,
  selectedCase,
  client,
  generationRef,
  selectedCanvasReferenceFiles,
  syncRemoteGenerationJob,
  waitForServerJob,
  markGenerationTask,
  appendCanvasNodes,
  setResults,
  setVideoResults,
  setVideoTask,
  setProgress,
  setTiming,
  setStatus,
  setMessage,
  setPrompt,
  onHistoryAdd,
  onProfileRefresh,
  autoRunActive = false,
  t
}) {
  if (!hasSyncedVideoModels || !activeVideoModel) {
    const failedAt = Date.now();
    setStatus('error');
    setProgress({ stage: 'failed', percent: 0, completed: 0, total: 1 });
    setTiming((current) => current ? { ...current, status: 'failed', completedAt: failedAt } : current);
    setMessage(modelsStatus === 'loading'
      ? t('statusMessages.videoModelsLoadingWait', '正在读取当前 Key 的视频模型，请稍后。')
      : t('statusMessages.videoModelsUnavailable', '当前 Key 没有开放视频模型。'));
    return false;
  }
  let payload = null;
  let urls = [];
  let persistedResultUrls = [];
  let activeVideoInputFiles = activeVideoReferenceFiles;
  if (!activeVideoInputFiles.length && activeSelectedNode?.kind !== 'video' && activeSelectedNode?.url) {
    activeVideoInputFiles = await selectedCanvasReferenceFiles(activeSelectedNode);
    if (!isCurrentRequest()) return false;
  }
  if (STUDIO_STANDALONE || STUDIO_GATEWAY_PROXY) {
    const historyClient = createHistoryClient({ session: loadSession() });
    const jobImages = await generationFilesForJobPure(activeVideoInputFiles, 1);
    const job = await historyClient.createGenerationJob(buildServerVideoGenerationJobPayload({
      serverManaged: STUDIO_STANDALONE && providerSettings.apiKeySource !== 'manual',
      apiKey: providerRequest.apiKey,
      gatewayBaseUrl: activeVideoGatewayBaseUrl,
      generationMeta,
      sessionId,
      parentCanvasNodeId: lineageParentId,
      providerId: providerSettings.providerId,
      providerProfileId: providerSettings.providerProfileId,
      platformProviderId: providerSettings.platformProviderId,
      apiKeySource: providerSettings.apiKeySource,
      providerLabel: providerLabel(providerSettings, apiKey),
      images: jobImages,
      model: activeVideoModel,
      prompt: basePrompt,
      generationPrompt: basePrompt,
      aspectRatio: activeVideoAspect,
      duration: activeVideoDuration,
      width: activeVideoSize.width,
      height: activeVideoSize.height,
      fps: activeVideoFps,
      motion: activeVideoMotion,
      style: activeVideoStyle,
      quality: activeVideoQuality,
      negativePrompt: activeNegativePrompt.trim(),
      workflow: activeWorkflow
    }));
    if (!job?.id) throw new Error('GENERATION_JOB_CREATE_FAILED');
    requestContext.remoteJobId = job.id;
    if (generationRef.current.taskKey === requestKey) {
      generationRef.current = { ...generationRef.current, remoteJobId: job.id };
    }
    if (options.queueTaskId) {
      markGenerationTask(options.queueTaskId, {
        serverJobId: job.id,
        remote: true,
        restorable: false,
        summary: job.prompt || basePrompt || t('statusMessages.serverVideoTaskSummary', '服务端视频任务')
      });
    } else {
      syncRemoteGenerationJob(job);
    }
    setProgress(serverJobProgress(job, 1));
    setMessage(serverJobMessage(job, t));
    const finalJob = await waitForServerJob(historyClient, job.id, { signal: controller.signal, total: 1 });
    if (!isCurrentRequest()) return false;
    if (!finalJob || finalJob.status !== 'succeeded') {
      if (finalJob?.id) syncRemoteGenerationJob(finalJob);
      const error = new Error(finalJob?.error?.message || 'GENERATION_JOB_FAILED');
      error.status = finalJob?.error?.status;
      error.code = finalJob?.status === 'unknown' ? 'GENERATION_JOB_UNKNOWN' : finalJob?.error?.code;
      error.requestId = finalJob?.error?.requestId || finalJob?.requestIds?.[0] || '';
      throw error;
    }
    persistedResultUrls = Array.isArray(finalJob.resultUrls) ? finalJob.resultUrls : [];
    urls = await Promise.all(persistedResultUrls.map((url) => historyClient.resolveAssetUrl(url).catch(() => url)));
    if (!isCurrentRequest()) {
      revokeBlobUrls(urls);
      return false;
    }
    payload = {
      task_id: finalJob.requestIds?.[0] || finalJob.id,
      id: finalJob.requestIds?.[0] || finalJob.id,
      status: 'completed',
      video_url: urls[0] || '',
      raw: finalJob
    };
    if (!timingState.firstByteAt) {
      timingState.firstByteAt = Date.now();
      setTiming((current) => current ? { ...current, firstByteAt: timingState.firstByteAt } : current);
    }
  } else {
    const referenceImage = activeVideoInputFiles[0]
      ? await fileToDataUrl(activeVideoInputFiles[0])
      : '';
    if (!isCurrentRequest()) return false;
    payload = await client.generateVideo({
      ...providerRequest,
      gatewayBaseUrl: activeVideoGatewayBaseUrl,
      transport: videoPlan.transport,
      createEndpoint: videoPlan.createEndpoint,
      retrieveEndpoint: videoPlan.retrieveEndpoint,
      contentEndpoint: videoPlan.contentEndpoint,
      model: activeVideoModel,
      prompt: basePrompt,
      image: referenceImage,
      duration: activeVideoDuration,
      width: activeVideoSize.width,
      height: activeVideoSize.height,
      fps: activeVideoFps,
      n: 1,
      metadata: {
        aspect_ratio: activeVideoAspect,
        camera_motion: activeVideoMotion,
        style: activeVideoStyle,
        quality_level: activeVideoQuality,
        negative_prompt: activeNegativePrompt.trim(),
        source: 'image-agent-studio'
      },
      signal: controller.signal,
      onProgress: (nextProgress) => {
        if (!isCurrentRequest()) return;
        if (!timingState.firstByteAt && nextProgress.stage && nextProgress.stage !== 'request') {
          timingState.firstByteAt = Date.now();
          setTiming((current) => current ? { ...current, firstByteAt: timingState.firstByteAt } : current);
        }
        setVideoTask(nextProgress.task || null);
        setProgress((current) => ({ ...current, ...nextProgress }));
        setMessage(progressText(nextProgress, t('progress.videoGenerating', '视频生成中')));
      }
    });
    urls = getVideoUrls(payload);
  }
  if (!isCurrentRequest()) {
    revokeBlobUrls(urls);
    return false;
  }
  if (!urls.length) {
    throw new Error(t('statusMessages.videoNoUrlReturned', '视频任务已完成，但没有返回视频地址。'));
  }
  setResults([]);
  setVideoResults(urls);
  appendCanvasNodes(urls, {
    kind: 'video',
    parentId: lineageParentId,
    promptText: basePrompt,
    workflow: activeWorkflow,
    downloadMeta: generationMeta,
    title: t('statusMessages.videoResultTitle', '视频结果')
  });
  setVideoTask(payload);
  setProgress({ stage: 'completed', percent: 100, completed: 1, total: 1 });
  const completedAt = Date.now();
  setTiming((current) => current ? { ...current, status: 'completed', firstByteAt: current.firstByteAt || timingState.firstByteAt || completedAt, completedAt } : current);
  clearDraft();
  if (!options.fromQueue && !options.preservePrompt && !options.task?.preservePrompt && !autoRunActive) setPrompt('');
  setStatus('success');
  setMessage(t('statusMessages.videoDone', '视频生成完成。'));
  onHistoryAdd({
    id: generationMeta.id,
    sessionId,
    createdAt: generationMeta.createdAt,
    mode: 'video',
    kind: 'video',
    providerId: generationMeta.providerId,
    prompt: basePrompt,
    generationPrompt: basePrompt,
    workflow: activeWorkflow,
    model: activeVideoModel,
    aspect: activeVideoAspect,
    aspectRatio: activeVideoAspect,
    videoAspect: activeVideoAspect,
    videoAspectRatio: activeVideoAspect,
    duration: activeVideoDuration,
    videoDuration: activeVideoDuration,
    fps: activeVideoFps,
    videoFps: activeVideoFps,
    videoMotion: activeVideoMotion,
    videoStyle: activeVideoStyle,
    videoQuality: activeVideoQuality,
    negativePrompt: activeNegativePrompt.trim(),
    width: activeVideoSize.width,
    height: activeVideoSize.height,
    taskId: payload.task_id || payload.id || '',
    usageSummary: payloadUsageSummary(payload.raw || payload, t),
    timing: {
      startedAt,
      firstByteMs: (timingState.firstByteAt || completedAt) - startedAt,
      totalMs: completedAt - startedAt
    },
    resultUrls: persistedResultUrls.length ? persistedResultUrls : storedResultUrls(urls),
    case: selectedCase ? {
      id: selectedCase.id,
      title: selectedCase.title,
      image: selectedCase.image || selectedCase.image_url || '',
      imageAlt: selectedCase.imageAlt,
      promptPreview: selectedCase.promptPreview,
      category: selectedCase.category
    } : null
  });
  if (usesGatewayAccount(providerSettings) || usesPlatformProvider) onProfileRefresh();
  return true;
}

export async function runDeskImageGeneration({
  activeMode,
  activeModel,
  activeSelectedNode,
  willUseCanvasReference,
  activeReferenceFiles,
  activeReferenceItems,
  maskFile,
  basePrompt,
  activeWorkflow,
  lineageParentId,
  normalizedActiveSize,
  normalizedActiveQuality,
  normalizedActiveResolutionTier,
  normalizedActiveOutputFormat,
  normalizedActiveModeration,
  activeCount,
  aspect,
  customSize,
  task,
  providerSettings,
  apiKey,
  providerRequest,
  usesPlatformProvider,
  isAuthenticated,
  canClientGenerationFallback,
  client,
  generationMeta,
  sessionId,
  requestKey,
  requestContext,
  controller,
  options,
  isCurrentRequest,
  timingState,
  startedAt,
  selectedCase,
  generationRef,
  selectedCanvasReferenceFiles,
  setResultBatchMeta,
  syncRemoteGenerationJob,
  waitForServerJob,
  markGenerationTask,
  publishImageResults,
  appendCanvasNodes,
  setProgress,
  setTiming,
  setStatus,
  setMessage,
  setPrompt,
  onHistoryAdd,
  onProfileRefresh,
  autoRunActive = false,
  onImageRoundComplete,
  t
}) {
  const canvasReferenceFiles = willUseCanvasReference ? await selectedCanvasReferenceFiles(activeSelectedNode) : [];
  if (!isCurrentRequest()) return false;
  const editReferenceFiles = [...canvasReferenceFiles, ...activeReferenceFiles].slice(0, IMAGE_REFERENCE_LIMIT);
  const shouldUseImageEdits = imageGenerationRouteForMode({
    mode: activeMode,
    referenceCount: editReferenceFiles.length,
    hasMask: Boolean(maskFile)
  }) === 'edits';
  const promptWithRoleHint = editReferenceFiles.length
    ? withReferenceRoleHint(basePrompt, activeReferenceItems, t)
    : basePrompt;
  const effectivePrompt = withResolutionHint(promptWithRoleHint, normalizedActiveResolutionTier, t);
  generationMeta.generationPrompt = effectivePrompt;
  generationMeta.referenceCount = editReferenceFiles.length;
  setResultBatchMeta((current) => current?.id === generationMeta.id
    ? { ...current, generationPrompt: effectivePrompt, referenceCount: editReferenceFiles.length }
    : current);
  let payload = null;
  let urls = [];
  let persistedResultUrls = [];
  const canUseServerJob = usesPlatformProvider
    ? Boolean(providerSettings.platformProviderId && isAuthenticated)
    : providerSettings.apiKeySource === 'linked'
      ? Boolean(providerRequest.providerConnectionId && isAuthenticated)
      : Boolean(providerRequest.apiKey && providerRequest.gatewayBaseUrl && (isAuthenticated || providerSettings.apiKeySource === 'manual'));
  if (canUseServerJob) {
    try {
      const historyClient = createHistoryClient({ session: loadSession() });
      const jobImages = shouldUseImageEdits ? await generationFilesForJobPure(editReferenceFiles, IMAGE_REFERENCE_LIMIT) : [];
      const jobMask = maskFile ? {
        name: maskFile.name || 'mask.png',
        type: maskFile.type || 'image/png',
        dataUrl: await fileToDataUrl(maskFile)
      } : null;
      if (!isCurrentRequest()) return false;
      const imageRoute = shouldUseImageEdits ? 'edits' : 'generations';
      const job = await historyClient.createGenerationJob(buildServerImageGenerationJobPayload({
        serverManaged: STUDIO_STANDALONE && providerSettings.apiKeySource !== 'manual',
        apiKey: providerRequest.apiKey,
        gatewayBaseUrl: providerRequest.gatewayBaseUrl,
        images: jobImages,
        mask: jobMask,
        generationMeta,
        sessionId,
        parentCanvasNodeId: lineageParentId,
        providerId: providerSettings.providerId,
        providerProfileId: providerSettings.providerProfileId,
        platformProviderId: providerSettings.platformProviderId,
        apiKeySource: providerSettings.apiKeySource,
        providerLabel: providerLabel(providerSettings, apiKey),
        mode: activeMode,
        route: imageRoute,
        model: activeModel,
        prompt: basePrompt,
        generationPrompt: effectivePrompt,
        size: normalizedActiveSize,
        quality: normalizedActiveQuality,
        resolutionTier: normalizedActiveResolutionTier,
        outputFormat: normalizedActiveOutputFormat,
        moderation: normalizedActiveModeration,
        count: activeCount,
        batchId: task?.batchId || '',
        batchIndex: task?.batchIndex || 0,
        referenceCount: editReferenceFiles.length,
        hasMask: Boolean(maskFile),
        workflow: activeWorkflow
      }));
      if (!job?.id) throw new Error('GENERATION_JOB_CREATE_FAILED');
      requestContext.remoteJobId = job.id;
      if (generationRef.current.taskKey === requestKey) {
        generationRef.current = { ...generationRef.current, remoteJobId: job.id };
      }
      if (options.queueTaskId) {
        markGenerationTask(options.queueTaskId, {
          serverJobId: job.id,
          remote: true,
          restorable: false,
          summary: job.prompt || basePrompt || t('statusMessages.serverGenerationTaskSummary', '服务端生成任务')
        });
      } else {
        syncRemoteGenerationJob(job);
      }
      setProgress(serverJobProgress(job, activeCount));
      setMessage(serverJobMessage(job, t));
      const finalJob = await waitForServerJob(historyClient, job.id, { signal: controller.signal, total: activeCount });
      if (!isCurrentRequest()) return false;
      if (!finalJob || finalJob.status !== 'succeeded') {
        if (finalJob?.id) syncRemoteGenerationJob(finalJob);
        const error = new Error(finalJob?.error?.message || 'GENERATION_JOB_FAILED');
        error.status = finalJob?.error?.status;
        error.code = finalJob?.status === 'unknown' ? 'GENERATION_JOB_UNKNOWN' : finalJob?.error?.code;
        error.requestId = finalJob?.error?.requestId || finalJob?.requestIds?.[0] || '';
        throw error;
      }
      persistedResultUrls = Array.isArray(finalJob.resultUrls) ? finalJob.resultUrls : [];
      urls = await Promise.all(persistedResultUrls.map((url) => historyClient.resolveAssetUrl(url).catch(() => url)));
      if (!isCurrentRequest()) {
        revokeBlobUrls(urls);
        return false;
      }
      payload = {
        data: urls.map((url) => ({ url })),
        usage: finalJob.usage,
        job: finalJob
      };
      if (!timingState.firstByteAt) {
        timingState.firstByteAt = Date.now();
        setTiming((current) => current ? { ...current, firstByteAt: timingState.firstByteAt } : current);
      }
    } catch (error) {
      if (requestContext.remoteJobId) throw error;
      if (!canClientGenerationFallback) {
        throw error;
      }
      setMessage(t('statusMessages.serviceQueueFallback', '服务端队列暂不可用，已切换为本页直连生成。'));
    }
  }
  if (!payload) {
    const request = {
      ...providerRequest,
      model: activeModel,
      prompt: effectivePrompt,
      size: normalizedActiveSize,
      quality: normalizedActiveQuality,
      outputFormat: normalizedActiveOutputFormat,
      moderation: normalizedActiveModeration,
      n: activeCount,
      signal: controller.signal,
      onPartial: (partialUrls) => {
        if (!isCurrentRequest()) return;
        if (!timingState.firstByteAt) {
          timingState.firstByteAt = Date.now();
          setTiming((current) => current ? { ...current, firstByteAt: timingState.firstByteAt } : current);
        }
        publishImageResults(partialUrls, task);
        if (partialUrls.length) {
          appendCanvasNodes(partialUrls, {
            kind: 'image',
            parentId: lineageParentId,
            promptText: basePrompt,
            workflow: activeWorkflow,
            downloadMeta: generationMeta,
            title: t('statusMessages.previewTitle', '预览结果'),
            replaceBatchId: generationMeta.id
          });
        }
        setMessage(t('statusMessages.previewReceived', '收到预览'));
      },
      onProgress: (nextProgress) => {
        if (!isCurrentRequest()) return;
        if (!timingState.firstByteAt && nextProgress.stage && nextProgress.stage !== 'request') {
          timingState.firstByteAt = Date.now();
          setTiming((current) => current ? { ...current, firstByteAt: timingState.firstByteAt } : current);
        }
        setProgress((current) => ({ ...current, ...nextProgress }));
        setMessage(progressText(nextProgress, t('statusMessages.generating', '生成中')));
      }
    };
    payload = shouldUseImageEdits
      ? await client.editImage({ ...request, images: editReferenceFiles, mask: maskFile })
      : await client.generateImage({ ...request, route: 'images', referenceImages: [] });
    urls = getImageUrls(payload);
  }
  if (!isCurrentRequest()) {
    revokeBlobUrls(urls);
    return false;
  }
  if (!urls.length) {
    throw new Error(t('statusMessages.noImagesReturned', '请求完成，但没有返回图片。'));
  }
  publishImageResults(urls, task);
  appendCanvasNodes(urls, {
    kind: 'image',
    parentId: lineageParentId,
    promptText: basePrompt,
    workflow: activeWorkflow,
    downloadMeta: generationMeta,
    title: t('statusMessages.resultTitle', '生成结果'),
    replaceBatchId: generationMeta.id,
    persistedUrls: persistedResultUrls
  });
  setProgress({ stage: 'completed', percent: 100, completed: urls.length, total: activeCount || urls.length || 1 });
  const completedAt = Date.now();
  setTiming((current) => current ? { ...current, status: 'completed', firstByteAt: current.firstByteAt || timingState.firstByteAt || completedAt, completedAt } : current);
  clearDraft();
  if (!options.fromQueue && !options.preservePrompt && !task?.preservePrompt && !autoRunActive) setPrompt('');
  setStatus('success');
  setMessage(urls.length
    ? t('statusMessages.imageDone', '生成完成。')
    : t('statusMessages.noImagesReturned', '请求完成，但没有返回图片。'));
  onHistoryAdd({
    id: generationMeta.id,
    sessionId,
    createdAt: generationMeta.createdAt,
    mode: activeMode,
    providerId: generationMeta.providerId,
    prompt: basePrompt,
    generationPrompt: effectivePrompt,
    workflow: activeWorkflow,
    model: activeModel,
    aspect: task?.aspect || aspect,
    aspectRatio: task?.aspectRatio || task?.aspect || aspect,
    customSize: task?.customSize || customSize,
    size: normalizedActiveSize,
    quality: normalizedActiveQuality,
    resolutionTier: normalizedActiveResolutionTier,
    outputFormat: normalizedActiveOutputFormat,
    moderation: normalizedActiveModeration,
    count: activeCount,
    usageSummary: payloadUsageSummary(payload, t),
    timing: {
      startedAt,
      firstByteMs: (timingState.firstByteAt || completedAt) - startedAt,
      totalMs: completedAt - startedAt
    },
    resultUrls: persistedResultUrls.length ? persistedResultUrls : storedResultUrls(urls),
    case: selectedCase ? {
      id: selectedCase.id,
      title: selectedCase.title,
      image: selectedCase.image || selectedCase.image_url || '',
      imageAlt: selectedCase.imageAlt,
      promptPreview: selectedCase.promptPreview,
      category: selectedCase.category
    } : null
  });
  if (usesGatewayAccount(providerSettings) || usesPlatformProvider) onProfileRefresh();
  try {
    onImageRoundComplete?.({
      urls,
      persistedUrls: persistedResultUrls,
      basePrompt,
      effectivePrompt,
      generationMeta,
      roundMode: activeMode,
      fromAutoTune: Boolean(options.fromAutoTune || task?.fromAutoTune),
      task
    });
  } catch {
    // Keep image completion resilient
  }
  return true;
}
