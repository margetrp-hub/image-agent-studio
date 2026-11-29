import { useEffect } from 'react';
import {
  getImageUrls,
  getVideoUrls,
  loadSession,
  STUDIO_GATEWAY_PROXY,
  STUDIO_STANDALONE
} from '../../aiGatewayClient';
import { resolveProviderAdapter } from '../providers/adapters.js';
import { platformModelSupports } from '../providers/platformCatalog.js';
import {
  buildQueuedImageTaskFingerprint,
  buildServerImageGenerationJobPayload,
  buildServerVideoGenerationJobPayload,
  endpointForGenerationTask,
  imageGenerationRouteForMode
} from '../generation/executor.js';
import { resolveProviderRequest } from '../generation/modelSync.js';
import { buildCanvasContinuationPlan } from '../generation/promptComposition.js';
import {
  buildGenerationTask as buildGenerationTaskPure,
  generationFilesForJob as generationFilesForJobPure,
  waitForServerJob as waitForServerJobPure
} from '../generation/taskBuilder.js';
import { createHistoryClient } from '../runtime/clients.js';
import { IMAGE_MODELS } from '../runtime/studioShared.js';
import { clearDraft, saveDraft } from '../storage/draftStorage.js';
import { payloadUsageSummary } from '../util/billing.js';
import { storedResultUrls } from '../util/formatters.js';
import {
  GENERATION_QUEUE_LIMIT,
  GENERATION_STALL_NOTICE_MS,
  GENERATION_TIMEOUT_MS,
  activeGenerationQueueCount,
  appendGenerationQueueTask,
  createGenerationTaskId,
  findDuplicateActiveGenerationTask,
  firstQueuedGenerationTask,
  generationErrorMessage,
  isActiveServerJobStatus,
  isVisibleServerJob,
  markRemoteGenerationJobTask,
  queueStatusFromServerJob,
  removeGenerationQueueItem,
  replaceGenerationQueueItem,
  restorableRemoteJobIds,
  retryGenerationQueueTask,
  serverJobMessage,
  serverJobProgress,
  serverJobTimingPatch,
  upsertRemoteGenerationJobTask
} from '../util/generationJobs.js';
import { normalizeCount, withReferenceRoleHint, withResolutionHint } from '../util/imageOptions.js';
import { fileToDataUrl } from '../util/mask.js';
import { PROMPT_MAX_LENGTH } from '../util/promptLimits.js';
import { providerLabel, usesGatewayAccount } from '../util/providerSettings.js';
import { IMAGE_REFERENCE_LIMIT } from '../util/reference.js';
import { formatQualityLabel, RESOLUTION_TIER_LABELS } from '../util/resultFiles.js';
import { connectionReady, providerSetupMessage, revokeBlobUrls } from '../util/studioHelpers.js';
import { normalizeVideoDuration, normalizeVideoFps, videoSizeFromAspect } from '../util/videoOptions.js';
import { progressText } from '../components/generationStatus.jsx';

/**
 * Manages server generation job recovery/SSE sync, local generation queue
 * scheduling, batch image dispatch, request execution, and cancellation.
 */
export function useDeskGenerationEngine({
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
  currentEditPlan,
  maskEditorRef,
  canvasNodesRef,
  generationRef,
  generationQueueRef,
  generationQueueRunnerRef,
  generationQueueActiveCountRef,
  generationContextsRef,
  recoveredJobIdsRef,
  batchTaskResultsRef,
  maxConcurrencyRef,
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
  t
}) {
  function syncRemoteGenerationJob(job) {
    if (!job?.id) return;
    if (job.sessionId && job.sessionId !== sessionId) return;
    commitGenerationQueue(upsertRemoteGenerationJobTask(generationQueueRef.current, job, {
      defaultModel: IMAGE_MODELS[0],
      fallbackSummary: t('statusMessages.serverTaskSummary', '服务端任务')
    }));
  }

  function clearRemoteGenerationJob(jobId, nextStatus = 'done') {
    if (!jobId) return;
    commitGenerationQueue(markRemoteGenerationJobTask(generationQueueRef.current, jobId, nextStatus));
  }

  async function waitForServerJob(historyClient, jobId, { signal, total }) {
    return waitForServerJobPure(historyClient, jobId, {
      signal,
      total,
      t,
      onProgress: setProgress,
      onMessage: setMessage,
      onTiming: (job) => setTiming((current) => serverJobTimingPatch(job, current))
    });
  }

  async function attachServerJobResult(historyClient, job, { silent = false } = {}) {
    const persistedUrls = Array.isArray(job?.resultUrls) ? job.resultUrls.filter(Boolean) : [];
    if (!job?.id || !persistedUrls.length || recoveredJobIdsRef.current.has(job.id)) return false;
    const currentNodes = Array.isArray(canvasNodesRef?.current) ? canvasNodesRef.current : [];
    if (currentNodes.some((node) => node.downloadMeta?.id === job.id || persistedUrls.includes(node.persistedUrl || node.url))) {
      recoveredJobIdsRef.current.add(job.id);
      return false;
    }
    const displayUrls = await Promise.all(persistedUrls.map((url) => historyClient.resolveAssetUrl(url).catch(() => url)));
    if (sessionId !== job.sessionId) {
      revokeBlobUrls(displayUrls);
      return false;
    }
    const jobRequest = job.request && typeof job.request === 'object' ? job.request : {};
    const jobPrompt = job.generationPrompt || jobRequest.generationPrompt || job.prompt || jobRequest.prompt || '';
    const jobWorkflow = job.workflow || jobRequest.workflow || null;
    const appended = appendCanvasNodes(displayUrls, {
      kind: 'image',
      parentId: job.parentCanvasNodeId || jobRequest.parentCanvasNodeId || '',
      promptText: jobPrompt,
      workflow: jobWorkflow,
      downloadMeta: {
        mode: 'image',
        providerId: job.model || '',
        createdAt: job.createdAt || new Date().toISOString(),
        prompt: jobPrompt,
        id: job.id
      },
      title: t('statusMessages.resultTitle', '生成结果'),
      replaceBatchId: job.id,
      persistedUrls,
      dedupeJobId: job.id
    });
    if (appended === false) {
      recoveredJobIdsRef.current.add(job.id);
      return false;
    }
    setResults(displayUrls);
    setResultBatchMeta({
      mode: 'image',
      providerId: job.model || '',
      createdAt: job.createdAt || new Date().toISOString(),
      prompt: jobPrompt,
      sessionId,
      id: job.id
    });
    recoveredJobIdsRef.current.add(job.id);
    clearRemoteGenerationJob(job.id, 'done');
    if (!silent) {
      setStatus('success');
      setProgress({ stage: 'completed', percent: 100, completed: displayUrls.length, total: displayUrls.length || 1 });
      setMessage(t('statusMessages.serverResultRestored', '已从服务端恢复生成结果。'));
    }
    return true;
  }

  useEffect(() => {
    if (!remoteSessionReady || !sessionId) return;
    let cancelled = false;
    let syncController = null;
    const historyClient = createHistoryClient({ session: loadSession() });
    historyClient.listGenerationJobs({ sessionId, limit: 12 })
      .then(async (jobs) => {
        if (cancelled) return;
        const knownJobIds = new Set(jobs.map((job) => job?.id).filter(Boolean));
        const restoredJobIds = restorableRemoteJobIds(generationQueueRef.current, knownJobIds);
        if (restoredJobIds.length) {
          const restoredJobs = await Promise.all(restoredJobIds.map((jobId) => (
            historyClient.getGenerationJob(jobId).catch(() => null)
          )));
          if (cancelled) return;
          jobs = [
            ...jobs,
            ...restoredJobs.filter((job) => job?.id && !knownJobIds.has(job.id) && (!job.sessionId || job.sessionId === sessionId))
          ];
        }
        const visibleRemoteJobs = jobs.filter(isVisibleServerJob);
        visibleRemoteJobs.forEach(syncRemoteGenerationJob);
        const succeededJobs = jobs
          .filter((job) => job.status === 'succeeded' && Array.isArray(job.resultUrls) && job.resultUrls.length)
          .reverse();
        for (const job of succeededJobs) {
          if (cancelled) return;
          await attachServerJobResult(historyClient, job, { silent: true });
        }
        if (generationRef.current.controller) return;
        const activeJob = jobs.find((job) => isActiveServerJobStatus(job.status));
        if (!activeJob || recoveredJobIdsRef.current.has(activeJob.id)) {
          const interruptedJob = jobs.find((job) => ['unknown', 'failed'].includes(job.status));
          if (interruptedJob && !recoveredJobIdsRef.current.has(interruptedJob.id)) {
            clearRemoteGenerationJob(interruptedJob.id, queueStatusFromServerJob(interruptedJob));
            setStatus('error');
            setProgress(serverJobProgress(interruptedJob, interruptedJob.count));
            setMessage(serverJobMessage(interruptedJob, t));
          }
          return;
        }
        syncRemoteGenerationJob(activeJob);
        setStatus('loading');
        setProgress(serverJobProgress(activeJob, activeJob.count));
        setMessage(t('statusMessages.serverJobsSyncing', '检测到服务端仍有生成任务，正在继续同步状态。'));
        const controller = new AbortController();
        syncController = controller;
        generationRef.current = { id: generationRef.current.id + 1, controller, remoteJobId: activeJob.id };
        try {
          const finalJob = await waitForServerJob(historyClient, activeJob.id, { signal: controller.signal, total: activeJob.count });
          if (cancelled || !finalJob) return;
          if (finalJob.status === 'succeeded') {
            await attachServerJobResult(historyClient, finalJob);
            clearRemoteGenerationJob(finalJob.id, 'done');
          } else {
            syncRemoteGenerationJob(finalJob);
            setStatus('error');
            setMessage(serverJobMessage(finalJob, t));
          }
        } finally {
          if (generationRef.current.remoteJobId === activeJob.id) {
            generationRef.current = { id: generationRef.current.id, controller: null };
          }
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      syncController?.abort(new DOMException('Session changed', 'AbortError'));
    };
  }, [remoteSessionReady, persistenceKey, sessionId]);

  useEffect(() => {
    if (!remoteSessionReady || !sessionId) return undefined;
    const historyClient = createHistoryClient({ session: loadSession() });
    const stream = historyClient.subscribeGenerationJobs({
      sessionId,
      onSnapshot: (payload) => {
        if (!Array.isArray(payload?.jobs)) return;
        payload.jobs.filter(isVisibleServerJob).forEach(syncRemoteGenerationJob);
      },
      onJob: (job) => {
        if (job?.id && isVisibleServerJob(job)) syncRemoteGenerationJob(job);
      },
      onError: () => {}
    });
    return () => stream.close();
  }, [remoteSessionReady, sessionId]);

  function buildGenerationTask(overrides = {}) {
    const taskMode = overrides.mode || mode;
    const taskNode = overrides.selectedCanvasNodeSnapshot
      || (workspaceFlowMode === 'canvas' ? selectedCanvasNode : null);
    const rawPrompt = typeof overrides.rawPrompt === 'string' ? overrides.rawPrompt : prompt.trim();
    const canContinueCanvas = workspaceFlowMode === 'canvas'
      && taskNode
      && (taskMode === 'image' || taskMode === 'video')
      && rawPrompt;
    let taskOverrides = { ...overrides };
    if (canContinueCanvas) {
      const continuationPlan = buildCanvasContinuationPlan(taskNode, rawPrompt, { mode: taskMode });
      taskOverrides = {
        ...taskOverrides,
        rawPrompt,
        workflow: taskOverrides.workflow || continuationPlan.workflow,
        prompt: typeof taskOverrides.prompt === 'string' ? taskOverrides.prompt : continuationPlan.generationPrompt
      };
    } else if (rawPrompt && typeof taskOverrides.rawPrompt !== 'string') {
      taskOverrides.rawPrompt = rawPrompt;
    }
    const fallbackPrompt = taskOverrides.prompt || (workspaceFlowMode === 'canvas'
      ? composedGenerationPrompt()
      : rawPrompt);
    return buildGenerationTaskPure({
      mode: taskMode,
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
      selectedCanvasNode: taskNode,
      selectedCanvasNodeId: workspaceFlowMode === 'canvas' ? selectedCanvasNodeId : '',
      sessionId,
      providerSettings,
      layoutSectionsReferences: layoutSections.references,
      maskFile: mode === 'mask' ? maskEditorRef.current?.exportMask?.() || null : null,
      fallbackPrompt
    }, taskOverrides);
  }

  function markGenerationTask(id, patch) {
    commitGenerationQueue(replaceGenerationQueueItem(generationQueueRef.current, id, patch));
  }

  function cancelGenerationTask(id) {
    const target = generationQueueRef.current.find((item) => item.id === id);
    if (!target) return;
    if (target.remote && target.serverJobId) {
      const historyClient = createHistoryClient({ session: loadSession() });
      const targetContext = generationContextsRef.current.get(target.id);
      if (targetContext?.remoteJobId === target.serverJobId) {
        targetContext.active = false;
        targetContext.controller?.abort(new Error('JOB_CANCELED'));
        generationContextsRef.current.delete(target.id);
        if (generationRef.current.taskKey === target.id) {
          generationRef.current = { id: generationRef.current.id + 1, controller: null };
        }
      }
      markGenerationTask(id, { status: 'canceled', completedAt: Date.now() });
      setStatus('error');
      setProgress((current) => ({ ...current, stage: 'failed', percent: 0 }));
      historyClient.cancelGenerationJob(target.serverJobId)
        .then((job) => {
          if (job?.id) syncRemoteGenerationJob(job);
          setMessage(serverJobMessage(job || { status: 'canceled' }, t));
        })
        .catch(() => {
          setMessage(t('statusMessages.queueCancelFailed', '已从本页移除队列项；服务端取消失败，请稍后查看历史图库确认结果。'));
        });
      return;
    }
    if (target.status === 'running') {
      stopGeneration(id);
      return;
    }
    commitGenerationQueue(replaceGenerationQueueItem(generationQueueRef.current, id, { status: 'canceled', completedAt: Date.now() }));
    setMessage(t('statusMessages.queueCanceled', '已取消排队任务。'));
  }

  function retryGenerationTask(id) {
    const target = generationQueueRef.current.find((item) => item.id === id);
    if (!target) return;
    const retryResult = retryGenerationQueueTask(generationQueueRef.current, id, {
      createId: createGenerationTaskId,
      fallbackSummary: t('statusMessages.queueRetryFallbackSummary', '重试生成任务')
    });
    if (retryResult.blocked) {
      setStatus('error');
      setMessage(t('statusMessages.queueRemoteRetryBlocked', '这个任务来自服务端恢复记录，不能安全自动重提；请先确认历史图库没有新结果，再用当前提示词重新生成。'));
      return;
    }
    commitGenerationQueue(retryResult.queue);
    setMessage(t('statusMessages.queueRetryAdded', '已重新加入生成队列。'));
    runGenerationQueue();
  }

  function acknowledgeGenerationTask(id) {
    const target = generationQueueRef.current.find((item) => item.id === id);
    commitGenerationQueue(removeGenerationQueueItem(generationQueueRef.current, id));
    if (target?.status === 'unknown') {
      setMessage(t('statusMessages.queueUnknownDismissed', '已收起结果未知的任务；请稍后查看历史图库，如果没有新结果再重试。'));
    } else {
      setMessage(t('statusMessages.queueDismissed', '已收起队列提示。'));
    }
  }

  function validateGenerationTask(task) {
    if ([task.prompt, task.negativePrompt].some((value) => String(value || '').length > PROMPT_MAX_LENGTH)) {
      setStatus('error');
      setMessage(t('prompt.tooLong', '提示词超过 100,000 字符，请缩短后重试；原文未被截断。'));
      return false;
    }
    if (!task.prompt) {
      setStatus('error');
      setMessage(caseResolving
        ? t('statusMessages.templateLoading', '模板提示词正在读取，请稍后。')
        : t('statusMessages.promptRequired', '请先填写提示词，或先选中一个画布节点继续。'));
      return false;
    }
    const taskCanvasReference = task.selectedCanvasNodeSnapshot;
    const taskUsesCanvasReference = Boolean(taskCanvasReference && taskCanvasReference.kind !== 'video' && taskCanvasReference.url && (task.mode === 'edit' || task.mode === 'mask'));
    const taskReferenceCount = Array.isArray(task.referenceItems) ? task.referenceItems.filter((item) => item?.file).length : 0;
    if ((task.mode === 'edit' || task.mode === 'mask') && !taskReferenceCount && !taskUsesCanvasReference) {
      setStatus('error');
      setMessage(task.mode === 'mask'
        ? t('statusMessages.maskModeReferenceRequired', '请先在 Mask 模式上传参考图。')
        : t('statusMessages.referenceRequired', '请先上传参考图。'));
      return false;
    }
    if (task.mode === 'mask' && !task.maskFile) {
      setStatus('error');
      setMessage(t('statusMessages.maskEditorRequired', '请先在 Mask 编辑器里上传参考图并涂抹要重绘的区域。'));
      return false;
    }
    if (task.mode === 'video' && (!hasSyncedVideoModels || !task.videoModel)) {
      setStatus('error');
      setMessage(modelsStatus === 'loading'
        ? t('statusMessages.videoModelsLoadingWait', '正在读取当前 Key 的视频模型，请稍后。')
        : t('statusMessages.videoModelsUnavailable', '当前 Key 没有开放视频模型。'));
      showComposerForGeneration();
      return false;
    }
    const activeCount = activeGenerationQueueCount(generationQueueRef.current);
    if (GENERATION_QUEUE_LIMIT > 0 && activeCount >= GENERATION_QUEUE_LIMIT) {
      setStatus('error');
      setMessage(t('statusMessages.queueLimit', '当前队列已满，最多保留 {count} 个待生成任务。', { count: GENERATION_QUEUE_LIMIT }));
      return false;
    }
    const duplicateTask = findDuplicateActiveGenerationTask(generationQueueRef.current, task.fingerprint);
    if (duplicateTask) {
      setStatus('error');
      setMessage(t('statusMessages.duplicateGenerationTask', '相同的生成请求已经在队列中，请等它完成或先取消后再提交。'));
      showComposerForGeneration();
      return false;
    }
    return true;
  }

  function handleConcurrencyChange(nextValue) {
    const normalized = [1, 2, 3, 5].includes(Number(nextValue)) ? Number(nextValue) : 3;
    maxConcurrencyRef.current = normalized;
    setMaxConcurrency(normalized);
    try {
      localStorage.setItem('image-agent-studio:queue-concurrency:v1', String(normalized));
    } catch {
      // Optional layout preference
    }
    runGenerationQueue();
  }

  function clearCompletedQueueTasks() {
    commitGenerationQueue(
      generationQueueRef.current.filter((item) => item.status === 'queued' || item.status === 'running')
    );
    setMessage(t('statusMessages.queueDismissed', '已收起队列提示。'));
  }

  function enqueueGenerationTask(task) {
    if (!validateGenerationTask(task)) return false;
    const activeCount = activeGenerationQueueCount(generationQueueRef.current);
    const concurrencyLimit = Number(maxConcurrencyRef.current || 0);
    const availableSlots = concurrencyLimit > 0
      ? Math.max(0, concurrencyLimit - activeCount)
      : Number.POSITIVE_INFINITY;
    showComposerForGeneration();
    commitGenerationQueue(appendGenerationQueueTask(generationQueueRef.current, task));
    setMessage(activeCount && availableSlots > 0
      ? concurrencyLimit > 0
        ? t('statusMessages.parallelStarted', '已加入并行生成，当前将同时运行 {count}/{limit} 个任务。', {
          count: Math.min(concurrencyLimit, activeCount + 1),
          limit: concurrencyLimit
        })
        : t('statusMessages.parallelStartedUnlimited', '已加入并行生成，工作台不设置并发上限。')
      : activeCount
        ? t('statusMessages.queueAddedBehind', '当前并发已满，已进入等待队列，前面还有 {count} 个任务。', { count: activeCount })
        : t('statusMessages.queueAdded', '已开始生成。'));
    runGenerationQueue();
    return true;
  }

  function enqueueGeneration(overrides = {}) {
    return enqueueGenerationTask(buildGenerationTask(overrides));
  }

  function enqueueIndependentImageBatch(task) {
    const total = Math.max(1, normalizeCount(task?.count));
    if (task?.mode === 'video' || total <= 1) return enqueueGenerationTask(task);
    const batchId = createGenerationTaskId();
    batchTaskResultsRef.current.clear();
    setResults([]);
    setResultBatchMeta({ ...task, batchId, batchTotal: total, count: total });
    let accepted = 0;
    for (let index = 0; index < total; index += 1) {
      const batchTask = {
        ...task,
        id: `${batchId}-${index + 1}`,
        status: 'queued',
        createdAt: Date.now() + index,
        count: 1,
        batchId,
        batchIndex: index,
        batchTotal: total,
        fingerprint: buildQueuedImageTaskFingerprint({
          sessionId,
          mode: task.mode,
          route: task.mode === 'edit' || task.mode === 'mask' ? 'edits' : 'generations',
          providerId: providerSettings.providerId,
          platformProviderId: providerSettings.platformProviderId,
          apiKeySource: providerSettings.apiKeySource,
          model: task.model,
          prompt: task.prompt,
          size: task.size,
          quality: task.quality,
          resolutionTier: task.resolutionTier,
          outputFormat: task.outputFormat,
          moderation: task.moderation,
          count: 1,
          batchKey: `${batchId}:${index}`,
          selectedCanvasNodeId: task.selectedCanvasNodeId,
          referenceCount: task.referenceItems?.length || 0,
          hasMask: Boolean(task.maskFile)
        })
      };
      if (enqueueGenerationTask(batchTask)) accepted += 1;
    }
    if (accepted > 1) {
      setMessage(t('statusMessages.batchStarted', '已拆分为 {count} 个独立任务，正在批量生成。', { count: accepted }));
    }
    return accepted > 0;
  }

  function runGenerationQueue() {
    if (generationQueueRunnerRef.current) return;
    generationQueueRunnerRef.current = true;
    while (
      (!maxConcurrencyRef.current || generationQueueActiveCountRef.current < maxConcurrencyRef.current)
      && firstQueuedGenerationTask(generationQueueRef.current)
    ) {
      const nextTask = firstQueuedGenerationTask(generationQueueRef.current);
      if (!nextTask) break;
      if (nextTask.remote || nextTask.restorable === false) {
        markGenerationTask(nextTask.id, {
          status: 'failed',
          completedAt: Date.now(),
          summary: `${nextTask.summary || nextTask.prompt || t('composer.queue', '排队任务')}${t('statusMessages.queueRestoredUnsafeSuffix', '（刷新后不能安全自动重提）')}`
        });
        continue;
      }
      markGenerationTask(nextTask.id, { status: 'running', startedAt: Date.now() });
      applyGenerationTaskSnapshot(nextTask);
      generationQueueActiveCountRef.current += 1;
      Promise.resolve()
        .then(() => generate({ fromQueue: true, queueTaskId: nextTask.id, task: nextTask, maskFile: nextTask.maskFile || null }))
        .then((succeeded) => {
          const currentTask = generationQueueRef.current.find((item) => item.id === nextTask.id);
          if (currentTask?.status === 'running') {
            markGenerationTask(nextTask.id, {
              status: succeeded ? 'done' : 'failed',
              completedAt: Date.now()
            });
          }
        })
        .catch(() => {
          markGenerationTask(nextTask.id, { status: 'failed', completedAt: Date.now() });
        })
        .finally(() => {
          generationQueueActiveCountRef.current = Math.max(0, generationQueueActiveCountRef.current - 1);
          generationQueueRunnerRef.current = false;
          runGenerationQueue();
        });
    }
    generationQueueRunnerRef.current = false;
  }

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
    const activePrompt = task?.prompt || (workspaceFlowMode === 'canvas'
      ? composedGenerationPrompt()
      : prompt.trim());
    const activeSelectedNode = task?.selectedCanvasNodeSnapshot
      || (workspaceFlowMode === 'canvas' ? selectedCanvasNode : null);
    const activeWorkflow = task?.workflow || (
      workspaceFlowMode === 'canvas'
      && activeSelectedNode
      && (activeMode === 'image' || activeMode === 'video')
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
      onRequireLogin();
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
    let firstByteAt = null;
    let timeoutReached = false;
    const requestKey = options.queueTaskId || generationId;
    const requestContext = {
      id: requestId,
      taskKey: requestKey,
      controller,
      remoteJobId: '',
      active: true
    };
    generationContextsRef.current.set(requestKey, requestContext);
    generationRef.current = requestContext;
    const isCurrentRequest = () => requestContext.active
      && generationContextsRef.current.get(requestKey) === requestContext;
    const stallTimer = window.setTimeout(() => {
      if (!isCurrentRequest() || firstByteAt) return;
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
      setProgress((current) => ({
        ...current,
        stage: 'pending_review',
        percent: Math.max(current.percent || 0, 12)
      }));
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
      if (activeMode === 'video') {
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
          payload = {
            task_id: finalJob.requestIds?.[0] || finalJob.id,
            id: finalJob.requestIds?.[0] || finalJob.id,
            status: 'completed',
            video_url: urls[0] || '',
            raw: finalJob
          };
          if (!firstByteAt) {
            firstByteAt = Date.now();
            setTiming((current) => current ? { ...current, firstByteAt } : current);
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
              if (!firstByteAt && nextProgress.stage && nextProgress.stage !== 'request') {
                firstByteAt = Date.now();
                setTiming((current) => current ? { ...current, firstByteAt } : current);
              }
              setVideoTask(nextProgress.task || null);
              setProgress((current) => ({ ...current, ...nextProgress }));
              setMessage(progressText(nextProgress, t('progress.videoGenerating', '视频生成中')));
            }
          });
          urls = getVideoUrls(payload);
        }
        if (!isCurrentRequest()) return false;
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
        setTiming((current) => current ? { ...current, status: 'completed', firstByteAt: current.firstByteAt || firstByteAt || completedAt, completedAt } : current);
        clearDraft();
        if (!options.fromQueue) setPrompt('');
        setStatus('success');
        setMessage(t('statusMessages.videoDone', '视频生成完成。'));
        const historyId = generationMeta.id;
        const historyCreatedAt = generationMeta.createdAt;
        onHistoryAdd({
          id: historyId,
          sessionId,
          createdAt: historyCreatedAt,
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
            firstByteMs: (firstByteAt || completedAt) - startedAt,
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
          if (!firstByteAt) {
            firstByteAt = Date.now();
            setTiming((current) => current ? { ...current, firstByteAt } : current);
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
            if (!firstByteAt) {
              firstByteAt = Date.now();
              setTiming((current) => current ? { ...current, firstByteAt } : current);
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
            if (!firstByteAt && nextProgress.stage && nextProgress.stage !== 'request') {
              firstByteAt = Date.now();
              setTiming((current) => current ? { ...current, firstByteAt } : current);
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
      if (!isCurrentRequest()) return false;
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
      setTiming((current) => current ? { ...current, status: 'completed', firstByteAt: current.firstByteAt || firstByteAt || completedAt, completedAt } : current);
      clearDraft();
      if (!options.fromQueue) setPrompt('');
      setStatus('success');
      setMessage(urls.length
        ? t('statusMessages.imageDone', '生成完成。')
        : t('statusMessages.noImagesReturned', '请求完成，但没有返回图片。'));
      const historyId = generationMeta.id;
      const historyCreatedAt = generationMeta.createdAt;
      onHistoryAdd({
        id: historyId,
        sessionId,
        createdAt: historyCreatedAt,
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
          firstByteMs: (firstByteAt || completedAt) - startedAt,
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
    } catch (error) {
      if (!isCurrentRequest() && !timeoutReached) return false;
      setStatus('error');
      const failedAt = Date.now();
      setTiming((current) => current ? { ...current, status: 'failed', firstByteAt: current.firstByteAt || firstByteAt, completedAt: failedAt } : current);
      const displayError = timeoutReached && error?.name === 'AbortError'
        ? Object.assign(new Error('GENERATION_TIMEOUT'), { code: 'GENERATION_TIMEOUT' })
        : error;
      setProgress((current) => ({
        ...current,
        stage: timeoutReached || firstByteAt ? 'pending_review' : 'failed',
        percent: current.percent || 0
      }));
      setMessage(generationErrorMessage(displayError, t));
      return false;
    } finally {
      const wasForeground = generationRef.current.taskKey === requestKey;
      requestContext.active = false;
      generationContextsRef.current.delete(requestKey);
      if (wasForeground) {
        generationRef.current = { id: requestId, controller: null };
      }
      window.clearTimeout(stallTimer);
      window.clearTimeout(timeoutTimer);
    }
  }

  function stopGeneration(taskId = '') {
    const activeGeneration = taskId
      ? generationContextsRef.current.get(taskId)
        || (generationRef.current.taskKey === taskId ? generationRef.current : null)
      : generationRef.current;
    if (!activeGeneration?.controller) return;
    const currentRunningTask = generationQueueRef.current.find((item) => (
      item.status === 'running' && (!taskId || item.id === taskId)
    ));
    const remoteJobId = activeGeneration.remoteJobId || currentRunningTask?.serverJobId || '';
    const stoppedError = new Error('GENERATION_STOPPED');
    stoppedError.code = 'GENERATION_STOPPED';
    activeGeneration.controller.abort(stoppedError);
    activeGeneration.active = false;
    if (activeGeneration.taskKey) generationContextsRef.current.delete(activeGeneration.taskKey);
    if (!taskId || generationRef.current.taskKey === activeGeneration.taskKey) {
      generationRef.current = { id: activeGeneration.id + 1, controller: null };
    }
    const stoppedAt = Date.now();
    setStatus('error');
    setProgress((current) => ({
      ...current,
      stage: 'pending_review',
      percent: current.percent || 0
    }));
    setTiming((current) => current ? { ...current, status: 'failed', completedAt: stoppedAt } : current);
    setMessage(generationErrorMessage(stoppedError, t));
    if (currentRunningTask) markGenerationTask(currentRunningTask.id, { status: 'failed', completedAt: stoppedAt });
    if (remoteJobId) {
      clearRemoteGenerationJob(remoteJobId, 'canceled');
      const historyClient = createHistoryClient({ session: loadSession() });
      historyClient.cancelGenerationJob(remoteJobId)
        .then((job) => setMessage(serverJobMessage(job || { status: 'canceled' }, t)))
        .catch(() => setMessage(t('errors.cancelFailed', '已停止本页等待；服务端取消失败，请稍后查看历史图库/当前画布，再决定是否重试。')));
    }
  }

  return {
    buildGenerationTask,
    validateGenerationTask,
    cancelGenerationTask,
    retryGenerationTask,
    acknowledgeGenerationTask,
    handleConcurrencyChange,
    clearCompletedQueueTasks,
    enqueueGenerationTask,
    enqueueGeneration,
    enqueueIndependentImageBatch,
    runGenerationQueue,
    generate,
    stopGeneration
  };
}
