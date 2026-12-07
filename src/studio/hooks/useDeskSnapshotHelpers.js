import { useEffect } from 'react';
import { hasStudioGuestId, loadSession, STUDIO_STANDALONE } from '../../aiGatewayClient';
import { createHistoryClient } from '../runtime/clients.js';
import { deriveSessionStateFromSnapshot } from '../state/sessionApply.js';
import { enqueueProtectedImageTask } from '../util/assets.js';
import {
  CANVAS_NODE_HEIGHT,
  CANVAS_NODE_HORIZONTAL_GAP,
  CANVAS_NODE_VERTICAL_GAP,
  CANVAS_NODE_WIDTH,
  CANVAS_PROTECTED_ASSET_RESOLVE_LIMIT
} from '../util/canvasConstants.js';
import { canvasFitViewForNodes, nodeWidth } from '../util/canvasGeometry.js';
import { revokeBlobUrls } from '../util/studioHelpers.js';
import { GENERATION_QUEUE_LIMIT } from '../util/generationJobs.js';
import {
  normalizeAspect,
  normalizeCount,
  normalizeModeration,
  normalizeOutputFormat,
  normalizeQuality,
  normalizeResolutionTier,
  normalizeSize
} from '../util/imageOptions.js';
import {
  IMAGE_MODELS,
  VIDEO_MODELS,
  hasRestorableServerGeneration,
  serializeAssistantMessage,
  serializeGenerationQueueItem,
  serializePromptSuggestion
} from '../runtime/studioShared.js';
import {
  normalizeVideoAspect,
  normalizeVideoDuration,
  normalizeVideoFps,
  normalizeVideoMotion,
  normalizeVideoQuality,
  normalizeVideoStyle
} from '../util/videoOptions.js';

/**
 * Provides canvas node/link mutations, session/task snapshot hydration helpers,
 * and viewport fitting for CreationDesk.
 */
export function useDeskSnapshotHelpers({
  sessionContext,
  canvasState,
  draftState,
  setters,
  t
}) {
  const {
    sessionId,
    currentSessionRef,
    sessionCreatedAtRef,
    sessionAutosave,
    isAuthenticated,
    selectedCase,
    draftParameters,
    videoDraftParameters,
    generationQueue,
    generationQueueRef,
    commitCurrentSessionPatchRef
  } = sessionContext;
  const {
    canvasPerformanceMode,
    canvasNodes,
    canvasNodesRef,
    canvasNodeMap,
    canvasEdges,
    canvasCustomLinks,
    selectedCanvasNodeId,
    canvasEditorNodeId,
    canvasView,
    canvasViewport,
    workPreviewRef
  } = canvasState;
  const {
    results,
    videoResults,
    resultBatchMeta,
    mode,
    prompt,
    model,
    aspect,
    customSize,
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
    assistantMessages,
    promptSuggestion,
    status,
    message,
    progress,
    timing
  } = draftState;
  const {
    setCanvasViewport,
    setCanvasNodes,
    setCanvasCustomLinks,
    setSelectedCanvasNodeId,
    setCanvasEditorNodeId,
    setCanvasLinkDraft,
    setCanvasView,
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
    setReferenceItems,
    setVideoReferenceFiles,
    setResults,
    setVideoResults,
    setResultBatchMeta,
    setAssistantMessages,
    setPromptSuggestion,
    setStatus,
    setMessage,
    setProgress,
    setTiming,
    updateLayoutSections
  } = setters;
  function addCanvasCustomLink(fromId, toId) {
    if (!fromId || !toId || fromId === toId) return false;
    if (!canvasNodeMap.has(fromId) || !canvasNodeMap.has(toId)) return false;
    const toNode = canvasNodeMap.get(toId);
    const alreadyLinked = toNode?.parentId === fromId || canvasCustomLinks.some((link) => link.fromId === fromId && link.toId === toId);
    if (alreadyLinked) return false;
    const visited = new Set();
    const reachesFromTarget = (nodeId) => {
      if (!nodeId || visited.has(nodeId)) return false;
      if (nodeId === fromId) return true;
      visited.add(nodeId);
      return canvasEdges.some((edge) => edge.from.id === nodeId && reachesFromTarget(edge.to.id));
    };
    if (reachesFromTarget(toId)) {
      setStatus('error');
      setMessage(t('statusMessages.linkCycle', '这条关联会形成循环，请换一个方向连接。'));
      window.setTimeout(() => setStatus('idle'), 1600);
      return false;
    }
    setCanvasCustomLinks((current) => [
      ...current,
      {
        id: `${fromId}-${toId}-${Date.now()}`,
        fromId,
        toId,
        createdAt: new Date().toISOString()
      }
    ]);
    setSelectedCanvasNodeId(toId);
    setStatus('success');
    setMessage(t('statusMessages.linkCreated', '已建立画布关联。'));
    window.setTimeout(() => setStatus('idle'), 1200);
    return true;
  }

  function applyGenerationTaskSnapshot(task) {
    if (!task) return;
    setMode(task.mode);
    setPrompt(task.prompt);
    setModel(task.model || IMAGE_MODELS[0]);
    setAspect(normalizeAspect(task.aspect || task.aspectRatio, task.size));
    setCustomSize(normalizeSize(task.customSize || task.size));
    setQuality(normalizeQuality(task.quality));
    setResolutionTier(normalizeResolutionTier(task.resolutionTier));
    setOutputFormat(normalizeOutputFormat(task.outputFormat));
    setModeration(normalizeModeration(task.moderation));
    setCount(normalizeCount(task.batchId ? task.batchTotal : task.count));
    setVideoModel(task.videoModel || VIDEO_MODELS[0]);
    setVideoAspect(normalizeVideoAspect(task.videoAspect || task.videoAspectRatio));
    setVideoDuration(normalizeVideoDuration(task.videoDuration || task.duration));
    setVideoFps(normalizeVideoFps(task.videoFps || task.fps));
    setVideoMotion(normalizeVideoMotion(task.videoMotion));
    setVideoStyle(normalizeVideoStyle(task.videoStyle));
    setVideoQuality(normalizeVideoQuality(task.videoQuality));
    setNegativePrompt(task.negativePrompt || '');
    setReferenceItems(Array.isArray(task.referenceItems) ? task.referenceItems : []);
    setVideoReferenceFiles(Array.isArray(task.videoReferenceFiles) ? task.videoReferenceFiles : []);
    setSelectedCanvasNodeId(task.selectedCanvasNodeId || '');
    updateLayoutSections({ bottomComposer: true, references: Boolean(task.referencesOpen) });
  }

  function applySessionSnapshot(sessionSnapshot) {
    const next = deriveSessionStateFromSnapshot(sessionSnapshot, {
      fallbackCustomSize: customSize,
      imageModels: IMAGE_MODELS,
      videoModels: VIDEO_MODELS,
      generationQueueLimit: GENERATION_QUEUE_LIMIT,
      normalizeSize,
      normalizeAspect,
      normalizeQuality,
      normalizeResolutionTier,
      normalizeOutputFormat,
      normalizeModeration,
      normalizeCount,
      normalizeVideoAspect,
      normalizeVideoDuration,
      normalizeVideoFps,
      normalizeVideoMotion,
      normalizeVideoStyle,
      normalizeVideoQuality,
      serializeGenerationQueueItem,
      serializeAssistantMessage,
      serializePromptSuggestion,
      hasRestorableServerGeneration,
      t
    });
    if (!next) return;
    setMode(next.mode);
    setPrompt(next.prompt);
    setModel(next.model);
    setAspect(next.aspect);
    setCustomSize(next.customSize);
    setQuality(next.quality);
    setResolutionTier(next.resolutionTier);
    setOutputFormat(next.outputFormat);
    setModeration(next.moderation);
    setCount(next.count);
    setVideoModel(next.videoModel);
    setVideoAspect(next.videoAspect);
    setVideoDuration(next.videoDuration);
    setVideoFps(next.videoFps);
    setVideoMotion(next.videoMotion);
    setVideoStyle(next.videoStyle);
    setVideoQuality(next.videoQuality);
    setNegativePrompt(next.negativePrompt);
    setResults(next.results);
    setVideoResults(next.videoResults);
    setResultBatchMeta(next.resultBatchMeta);
    const prevNodesById = new Map((Array.isArray(canvasNodesRef.current) ? canvasNodesRef.current : []).map((node) => [node.id, node]));
    const mergedCanvasNodes = (Array.isArray(next.canvasNodes) ? next.canvasNodes : []).map((node) => {
      const prev = prevNodesById.get(node.id);
      const incomingPersisted = node.persistedUrl || node.url || '';
      if (prev && typeof prev.url === 'string' && prev.url.startsWith('blob:') && incomingPersisted && prev.persistedUrl === incomingPersisted) {
        return { ...node, url: prev.url, persistedUrl: prev.persistedUrl };
      }
      return node;
    });
    setCanvasNodes(mergedCanvasNodes);
    setCanvasCustomLinks(next.canvasCustomLinks);
    generationQueueRef.current = next.generationQueue;
    setGenerationQueue(next.generationQueue);
    setSelectedCanvasNodeId(next.selectedCanvasNodeId);
    setCanvasEditorNodeId(next.canvasEditorNodeId);
    setCanvasLinkDraft(null);
    setCanvasView(next.canvasView);
    setAssistantMessages(next.assistantMessages);
    setPromptSuggestion(next.promptSuggestion);
    setStatus(next.status);
    setMessage(next.message);
    setProgress(next.progress);
    setTiming(next.timing);
  }

  function frameCanvasNodes(nodes = canvasNodes) {
    const canvas = workPreviewRef.current;
    const rect = canvas?.getBoundingClientRect();
    const composer = canvas?.closest('.creationDesk')?.querySelector('.bottomComposerBar')?.getBoundingClientRect();
    const width = rect?.width || canvasViewport.width;
    const height = rect?.height || canvasViewport.height;
    const toolbar = canvas?.querySelector('.canvasViewToolbar')?.getBoundingClientRect();
    const topInset = rect && toolbar ? Math.max(0, toolbar.bottom - rect.top + 8) : 0;
    const bottom = rect && composer && composer.top > rect.top && composer.top < rect.bottom
      ? Math.max(1, composer.top - rect.top - 16)
      : height;
    const availableHeight = Math.max(1, bottom - topInset);
    const next = canvasFitViewForNodes(nodes, { width, height: availableHeight }, 40);
    setCanvasView({ ...next, y: next.y + topInset + (availableHeight - height) / 2 });
  }

  function appendCanvasNodes(urls, { kind = 'image', parentId = '', promptText = '', title = t('statusMessages.resultTitle', '生成结果'), downloadMeta, replaceBatchId = '', persistedUrls = [], workflow = null } = {}) {
    if (!urls.length) return;
    const activeDownloadMeta = downloadMeta || resultBatchMeta;
    const current = Array.isArray(canvasNodesRef.current) ? canvasNodesRef.current : canvasNodes;
    const retained = replaceBatchId
      ? current.filter((node) => node.downloadMeta?.id !== replaceBatchId)
      : current;
    const siblings = parentId ? retained.filter((node) => node.parentId === parentId).length : retained.filter((node) => !node.parentId).length;
    const parent = parentId ? retained.find((node) => node.id === parentId) : null;
    const parentWidth = nodeWidth(parent);
    const baseX = parent ? parent.x + parentWidth + CANVAS_NODE_HORIZONTAL_GAP : 0;
    const baseY = parent ? parent.y + (siblings - 0.5) * (CANVAS_NODE_HEIGHT + CANVAS_NODE_VERTICAL_GAP) : (retained.length % 4) * (CANVAS_NODE_HEIGHT + CANVAS_NODE_VERTICAL_GAP) - 250;
    const nextCanvasIndex = retained.reduce((max, node) => Math.max(max, Number(node.canvasIndex) || 0), 0) + 1;
    const nextNodes = urls.map((url, index) => ({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${index}`,
      parentId,
      canvasIndex: nextCanvasIndex + index,
      kind,
      url,
      persistedUrl: persistedUrls[index] || '',
      prompt: promptText,
      generationPrompt: promptText,
      workflow,
      downloadMeta: {
        mode: kind === 'video' ? 'video' : 'image',
        providerId: activeDownloadMeta?.providerId || '',
        createdAt: activeDownloadMeta?.createdAt || new Date().toISOString(),
        prompt: promptText,
        id: activeDownloadMeta?.id || ''
      },
      title: urls.length > 1 ? `${title} ${index + 1}` : title,
      x: baseX + index * 32,
      y: baseY + index * 42,
      width: CANVAS_NODE_WIDTH,
      height: CANVAS_NODE_HEIGHT,
      createdAt: new Date().toISOString()
    }));
    const nextSelectedId = nextNodes[0]?.id || '';
    const nextCanvasNodes = [...retained, ...nextNodes];
    canvasNodesRef.current = nextCanvasNodes;
    setCanvasNodes(nextCanvasNodes);
    setSelectedCanvasNodeId(nextSelectedId);
    commitCurrentSessionPatchRef.current?.({
      canvasNodes: nextCanvasNodes,
      selectedCanvasNodeId: nextSelectedId || selectedCanvasNodeId,
      generationQueue: generationQueueRef.current
    });
  }

  useEffect(() => {
    const element = workPreviewRef.current;
    if (!element) return undefined;
    const updateViewport = () => {
      const rect = element.getBoundingClientRect();
      setCanvasViewport((current) => {
        const width = Math.round(rect.width || current.width || 1200);
        const height = Math.round(rect.height || current.height || 720);
        if (current.width === width && current.height === height) return current;
        return { width, height };
      });
    };
    updateViewport();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', updateViewport);
      return () => window.removeEventListener('resize', updateViewport);
    }
    const observer = new ResizeObserver(updateViewport);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const protectedAssetUrl = (node) => {
      const url = String(node?.url || '');
      if (url.startsWith('/studio-api/history/') || url.startsWith('/studio-api/generation-jobs/')) return url;
      return '';
    };
    if (canvasPerformanceMode) return undefined;
    const protectedNodes = canvasNodes
      .map((node) => ({ node, assetUrl: protectedAssetUrl(node) }))
      .filter((item) => item.assetUrl)
      .slice(0, CANVAS_PROTECTED_ASSET_RESOLVE_LIMIT);
    const canResolveProtectedAssets = isAuthenticated || (STUDIO_STANDALONE && hasStudioGuestId());
    if (!protectedNodes.length || !canResolveProtectedAssets) return undefined;
    let cancelled = false;
    const historyClient = createHistoryClient({ session: loadSession() });
    Promise.all(protectedNodes.map(async ({ node, assetUrl }) => ({
      id: node.id,
      persistedUrl: assetUrl,
      url: await enqueueProtectedImageTask(() => historyClient.resolveAssetUrl(assetUrl)).catch(() => assetUrl)
    }))).then((resolved) => {
      if (cancelled) {
        revokeBlobUrls(resolved.map((item) => item.url));
        return;
      }
      const resolvedMap = new Map(resolved
        .filter((item) => item.url && !String(item.url).startsWith('/studio-api/'))
        .map((item) => [item.id, item]));
      if (!resolvedMap.size) return;
      setCanvasNodes((current) => current.map((node) => (
        resolvedMap.has(node.id)
          ? { ...node, persistedUrl: node.persistedUrl || resolvedMap.get(node.id).persistedUrl, url: resolvedMap.get(node.id).url }
          : node
      )));
    });
    return () => {
      cancelled = true;
    };
  }, [canvasNodes, isAuthenticated, canvasPerformanceMode]);

  useEffect(() => {
    const snapshot = {
      sessionId,
      createdAt: currentSessionRef.current?.createdAt || sessionCreatedAtRef.current,
      updatedAt: new Date().toISOString(),
      mode,
      prompt,
      model,
      results,
      videoResults,
      persistedResults: currentSessionRef.current?.persistedResults || [],
      persistedVideoResults: currentSessionRef.current?.persistedVideoResults || [],
      resultBatchMeta,
      canvasNodes: canvasNodesRef.current,
      canvasCustomLinks,
      generationQueue: generationQueueRef.current,
      selectedCanvasNodeId,
      canvasEditorNodeId,
      canvasView,
      status,
      message,
      progress,
      timing,
      assistantMessages: assistantMessages.map(serializeAssistantMessage).filter(Boolean).slice(-24),
      promptSuggestion: serializePromptSuggestion(promptSuggestion),
      selectedCase: selectedCase ? {
        id: selectedCase.id,
        title: selectedCase.title,
        image: selectedCase.image || selectedCase.image_url || '',
        imageAlt: selectedCase.imageAlt,
        promptPreview: selectedCase.promptPreview,
        category: selectedCase.category
      } : null,
      parameters: {
        ...draftParameters(),
        ...videoDraftParameters()
      }
    };
    currentSessionRef.current = snapshot;
    sessionAutosave.schedule(snapshot);
  }, [
    sessionId,
    mode,
    prompt,
    model,
    results,
    videoResults,
    resultBatchMeta,
    canvasNodes,
    canvasCustomLinks,
    generationQueue,
    selectedCanvasNodeId,
    canvasEditorNodeId,
    canvasView,
    status,
    message,
    progress,
    timing,
    assistantMessages,
    promptSuggestion?.finalPrompt,
    promptSuggestion?.raw,
    selectedCase?.id,
    aspect,
    customSize,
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
    negativePrompt
  ]);

  return {
    addCanvasCustomLink,
    applyGenerationTaskSnapshot,
    applySessionSnapshot,
    frameCanvasNodes,
    appendCanvasNodes
  };
}
