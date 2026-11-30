import { useEffect } from 'react';
import { formatUserPrompt } from '../generation/promptComposition.js';
import { notifySessionSnapshotChange } from '../state/sessionApply.js';
import {
  IMAGE_MODELS,
  VIDEO_MODELS,
  buildCanvasNodeFromHistoryItem,
  saveCurrentSession,
  sessionSnapshotComparePayload
} from '../runtime/studioShared.js';
import { canvasViewForNodes } from '../util/canvasGeometry.js';
import { historyResultItems } from '../util/historyView.js';
import { normalizeAspect, normalizeCount, normalizeModeration, normalizeOutputFormat, normalizeQuality, normalizeResolutionTier, normalizeSize } from '../util/imageOptions.js';
import { downloadMetaFromHistoryItem } from '../util/resultFiles.js';
import { hasMeaningfulSessionContent } from '../util/sessionPredicates.js';
import { normalizeVideoAspect, normalizeVideoDuration, normalizeVideoFps, normalizeVideoMotion, normalizeVideoQuality, normalizeVideoStyle } from '../util/videoOptions.js';

export function useDeskSessionSync({
  sessionContext,
  syncRefs,
  setters
}) {
  const {
    sessionId,
    activeWorkspace,
    remoteSession,
    selectedHistory,
    sessionAutosave,
    videoModel,
    onSessionSnapshot,
    applySessionSnapshot
  } = sessionContext;
  const {
    currentSessionRef,
    appliedRemoteSessionRef,
    lastSessionSnapshotPayloadRef,
    generationQueueRef
  } = syncRefs;
  const {
    setGenerationQueue,
    setMode,
    setPrompt,
    setModel,
    setAspect,
    setCustomSize,
    setQuality,
    setResolutionTier,
    setOutputFormat,
    setModeration,
    setCount,
    setVideoModel,
    setVideoAspect,
    setVideoDuration,
    setVideoFps,
    setVideoMotion,
    setVideoStyle,
    setVideoQuality,
    setNegativePrompt,
    setResults,
    setVideoResults,
    setResultBatchMeta,
    setCanvasNodes,
    setSelectedCanvasNodeId,
    setCanvasView,
    setStatus,
    setPromptSuggestion,
    setProgress,
    setMessage
  } = setters;
  function commitCurrentSessionPatch(patch) {
    sessionAutosave.cancel();
    const snapshot = saveCurrentSession({
      ...currentSessionRef.current,
      sessionId,
      ...patch
    });
    currentSessionRef.current = snapshot;
    return notifySessionSnapshotChange(snapshot, {
      encodePayload: sessionSnapshotComparePayload,
      lastEncodedRef: lastSessionSnapshotPayloadRef,
      onSessionSnapshot
    });
  }

  function commitGenerationQueue(nextQueue) {
    generationQueueRef.current = nextQueue;
    setGenerationQueue(nextQueue);
    commitCurrentSessionPatch({ generationQueue: nextQueue });
  }

  useEffect(() => {
    if (!remoteSession) return;
    const remoteSessionMarker = remoteSession.updatedAt || sessionSnapshotComparePayload(remoteSession);
    if (!remoteSessionMarker) return;
    if (appliedRemoteSessionRef.current === remoteSessionMarker) return;
    const remoteUpdated = Date.parse(remoteSession.updatedAt) || 0;
    const localSession = currentSessionRef.current;
    const localUpdated = Date.parse(localSession?.updatedAt || '') || 0;
    const remoteComparePayload = sessionSnapshotComparePayload(remoteSession);
    const localComparePayload = localSession ? sessionSnapshotComparePayload(localSession) : '';
    if (
      (localComparePayload && remoteComparePayload === localComparePayload)
      || (lastSessionSnapshotPayloadRef?.current && remoteComparePayload === lastSessionSnapshotPayloadRef.current)
    ) {
      appliedRemoteSessionRef.current = remoteSessionMarker;
      return;
    }
    if (localUpdated && localUpdated > remoteUpdated && hasMeaningfulSessionContent(localSession)) return;
    appliedRemoteSessionRef.current = remoteSessionMarker;
    currentSessionRef.current = remoteSession;
    applySessionSnapshot(remoteSession);
  }, [remoteSession]);

  useEffect(() => {
    if (!selectedHistory) return;
    if (activeWorkspace !== 'history') {
      setMode(activeWorkspace === 'video' ? 'video' : selectedHistory.mode === 'mask' ? 'mask' : selectedHistory.mode === 'edit' ? 'edit' : 'image');
    }
    const selectedResultItems = historyResultItems(selectedHistory);
    const primaryPrompt = formatUserPrompt(selectedResultItems[0]?.prompt || selectedHistory.prompt || selectedResultItems[0]?.generationPrompt || '');
    setPrompt(primaryPrompt);
    setModel(selectedHistory.model || IMAGE_MODELS[0]);
    const nextSize = normalizeSize(selectedHistory.size || '1024x1024');
    setAspect(normalizeAspect(selectedHistory.aspect || selectedHistory.aspectRatio, nextSize));
    setCustomSize(normalizeSize(selectedHistory.customSize || nextSize));
    setQuality(normalizeQuality(selectedHistory.quality));
    setResolutionTier(normalizeResolutionTier(selectedHistory.resolutionTier));
    setOutputFormat(normalizeOutputFormat(selectedHistory.outputFormat));
    setModeration(normalizeModeration(selectedHistory.moderation));
    setCount(normalizeCount(selectedHistory.count));
    setVideoModel(selectedHistory.mode === 'video' ? selectedHistory.model || selectedHistory.videoModel || VIDEO_MODELS[0] : videoModel);
    setVideoAspect(normalizeVideoAspect(selectedHistory.videoAspect || selectedHistory.aspect || selectedHistory.aspectRatio));
    setVideoDuration(normalizeVideoDuration(selectedHistory.videoDuration || selectedHistory.duration));
    setVideoFps(normalizeVideoFps(selectedHistory.videoFps || selectedHistory.fps));
    setVideoMotion(normalizeVideoMotion(selectedHistory.videoMotion));
    setVideoStyle(normalizeVideoStyle(selectedHistory.videoStyle));
    setVideoQuality(normalizeVideoQuality(selectedHistory.videoQuality));
    setNegativePrompt(selectedHistory.negativePrompt || '');
    const nextUrls = selectedResultItems.length
      ? selectedResultItems.map((result) => result.displayUrl || result.url).filter(Boolean)
      : Array.isArray(selectedHistory.displayResultUrls)
        ? selectedHistory.displayResultUrls
        : Array.isArray(selectedHistory.resultUrls)
          ? selectedHistory.resultUrls
          : [];
    setResults(selectedHistory.mode === 'video' ? [] : nextUrls);
    setVideoResults(selectedHistory.mode === 'video' ? nextUrls : []);
    setResultBatchMeta(downloadMetaFromHistoryItem(selectedHistory, selectedHistory.mode === 'video'));
    if (nextUrls.length) {
      const nextNodes = (selectedResultItems.length ? selectedResultItems : nextUrls)
        .map((result, index) => buildCanvasNodeFromHistoryItem(selectedHistory, result, index));
      setCanvasNodes(nextNodes);
      setSelectedCanvasNodeId(nextNodes[0]?.id || '');
      setCanvasView(canvasViewForNodes(nextNodes, nextNodes[0]?.id || ''));
    }
    setStatus('idle');
    setPromptSuggestion(null);
    setProgress({ stage: 'idle', percent: 0, completed: 0, total: normalizeCount(selectedHistory.count) });
    setMessage('');
  }, [selectedHistory?.id]);

  return {
    commitCurrentSessionPatch,
    commitGenerationQueue
  };
}
