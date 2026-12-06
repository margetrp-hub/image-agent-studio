import { useMemo, useRef } from 'react';
import { loadSession } from '../../aiGatewayClient.js';
import { buildQueuedImageTaskFingerprint } from '../generation/executor.js';
import { buildCanvasContinuationPlan } from '../generation/promptComposition.js';
import { buildGenerationTask as buildGenerationTaskPure } from '../generation/taskBuilder.js';
import { createHistoryClient } from '../runtime/clients.js';
import {
  GENERATION_QUEUE_LIMIT,
  activeGenerationQueueCount,
  appendGenerationQueueTask,
  createGenerationTaskId,
  findDuplicateActiveGenerationTask,
  firstQueuedGenerationTask,
  generationErrorMessage,
  removeGenerationQueueItem,
  replaceGenerationQueueItem,
  retryGenerationQueueTask,
  serverJobMessage
} from '../util/generationJobs.js';
import { normalizeCount } from '../util/imageOptions.js';
import { PROMPT_MAX_LENGTH } from '../util/promptLimits.js';

/**
 * Pure controller factory for local queue scheduling, task validation,
 * batch splitting, concurrency tuning, and active generation cancellation.
 */
export function createDeskQueueController({
  state,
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
    videoReferenceFiles,
    selectedCanvasNode,
    selectedCanvasNodeId,
    layoutSections,
    caseResolving,
    providerSettings,
    hasSyncedVideoModels,
    modelsStatus
  } = state;

  const {
    maskEditorRef,
    generationRef,
    generationQueueRef,
    generationQueueRunnerRef,
    generationQueueActiveCountRef,
    generationContextsRef,
    batchTaskResultsRef,
    maxConcurrencyRef,
    runTaskExecutorRef
  } = refs;

  const {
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
  } = callbacks;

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
      fallbackPrompt,
      t
    }, taskOverrides);
  }

  function markGenerationTask(id, patch) {
    commitGenerationQueue(replaceGenerationQueueItem(generationQueueRef.current, id, patch));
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
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('image-agent-studio:queue-concurrency:v1', String(normalized));
      }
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
      const runExecutor = runTaskExecutorRef.current;
      Promise.resolve()
        .then(() => runExecutor({
          fromQueue: true,
          queueTaskId: nextTask.id,
          task: nextTask,
          maskFile: nextTask.maskFile || null,
          fromAutoTune: Boolean(nextTask.fromAutoTune),
          preservePrompt: Boolean(nextTask.preservePrompt)
        }))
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

  return {
    buildGenerationTask,
    markGenerationTask,
    cancelGenerationTask,
    retryGenerationTask,
    acknowledgeGenerationTask,
    validateGenerationTask,
    handleConcurrencyChange,
    clearCompletedQueueTasks,
    enqueueGenerationTask,
    enqueueGeneration,
    enqueueIndependentImageBatch,
    runGenerationQueue,
    stopGeneration
  };
}

export function useDeskGenerationEngineQueue(params) {
  const controllerRef = useRef(null);
  controllerRef.current = createDeskQueueController(params);

  return useMemo(() => ({
    buildGenerationTask: (...args) => controllerRef.current.buildGenerationTask(...args),
    markGenerationTask: (...args) => controllerRef.current.markGenerationTask(...args),
    cancelGenerationTask: (...args) => controllerRef.current.cancelGenerationTask(...args),
    retryGenerationTask: (...args) => controllerRef.current.retryGenerationTask(...args),
    acknowledgeGenerationTask: (...args) => controllerRef.current.acknowledgeGenerationTask(...args),
    validateGenerationTask: (...args) => controllerRef.current.validateGenerationTask(...args),
    handleConcurrencyChange: (...args) => controllerRef.current.handleConcurrencyChange(...args),
    clearCompletedQueueTasks: (...args) => controllerRef.current.clearCompletedQueueTasks(...args),
    enqueueGenerationTask: (...args) => controllerRef.current.enqueueGenerationTask(...args),
    enqueueGeneration: (...args) => controllerRef.current.enqueueGeneration(...args),
    enqueueIndependentImageBatch: (...args) => controllerRef.current.enqueueIndependentImageBatch(...args),
    runGenerationQueue: (...args) => controllerRef.current.runGenerationQueue(...args),
    stopGeneration: (...args) => controllerRef.current.stopGeneration(...args)
  }), []);
}
