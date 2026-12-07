import { useEffect } from 'react';
import { hasStudioGuestId, loadSession, STUDIO_STANDALONE } from '../../aiGatewayClient.js';
import { waitForServerJob as waitForServerJobPure } from '../generation/taskBuilder.js';
import { formatUserPrompt } from '../generation/promptComposition.js';
import { createHistoryClient } from '../runtime/clients.js';
import { IMAGE_MODELS } from '../runtime/studioShared.js';
import {
  isActiveServerJobStatus,
  isVisibleServerJob,
  markRemoteGenerationJobTask,
  queueStatusFromServerJob,
  restorableRemoteJobIds,
  serverJobMessage,
  serverJobProgress,
  serverJobTimingPatch,
  upsertRemoteGenerationJobTask
} from '../util/generationJobs.js';
import { revokeBlobUrls } from '../util/studioHelpers.js';

/**
 * Synchronizes remote generation job snapshots, SSE streams, and startup/reconnect recovery.
 */
export function useRemoteGenerationSync({
  sessionId,
  remoteSessionReady,
  persistenceKey,
  refs,
  callbacks,
  t
}) {
  const {
    canvasNodesRef,
    generationRef,
    generationQueueRef,
    recoveredJobIdsRef
  } = refs;
  const {
    commitGenerationQueue,
    appendCanvasNodes,
    setResults,
    setResultBatchMeta,
    setStatus,
    setProgress,
    setTiming,
    setMessage
  } = callbacks;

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
    const jobPrompt = formatUserPrompt(job.prompt || jobRequest.prompt || job.generationPrompt || jobRequest.generationPrompt || '');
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
    const currentSession = loadSession();
    if (STUDIO_STANDALONE && !currentSession?.accessToken && !hasStudioGuestId()) return;
    let cancelled = false;
    let syncController = null;
    const historyClient = createHistoryClient({ session: currentSession });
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
    const currentSession = loadSession();
    if (STUDIO_STANDALONE && !currentSession?.accessToken && !hasStudioGuestId()) return undefined;
    const historyClient = createHistoryClient({ session: currentSession });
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
  }, [remoteSessionReady, persistenceKey, sessionId]);

  return {
    syncRemoteGenerationJob,
    clearRemoteGenerationJob,
    waitForServerJob,
    attachServerJobResult
  };
}
