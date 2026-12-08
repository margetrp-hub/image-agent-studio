import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  clampCountForProvider,
  getImageProvider,
  providerAspectOptions,
  providerCountRange,
  providerCustomSizeOptions,
  providerParameterList
} from '../providers/index.js';
import { resolveProviderAdapter } from '../providers/adapters.js';
import { platformModelSupports, platformPriceLabel } from '../providers/platformCatalog.js';
import { collectStateBlobUrls, connectionReady } from '../util/studioHelpers.js';
import { useCanvasView } from './useCanvasView.js';
import { useCanvasNodes } from './useCanvasNodes.js';
import { CANVAS_PERFORMANCE_EDGE_THRESHOLD, CANVAS_PERFORMANCE_NODE_THRESHOLD } from '../util/canvasConstants.js';
import { useGenerationQueue } from './useGenerationQueue.js';
import { GENERATION_CONCURRENCY } from '../util/generationJobs.js';
import { loadDraft } from '../storage/draftStorage.js';
import { loadWorkbenchLayout, saveWorkbenchLayout } from '../storage/workbenchLayoutStorage.js';
import {
  ASPECT_OPTIONS,
  CUSTOM_SIZE_OPTIONS,
  OUTPUT_FORMATS,
  QUALITY,
  RESOLUTION_TIERS,
  SIZES,
  normalizeAspect,
  normalizeCount,
  normalizeModeration,
  normalizeOutputFormat,
  normalizeQuality,
  normalizeResolutionTier,
  normalizeSize,
  sizeFromAspect
} from '../util/imageOptions.js';
import {
  normalizeVideoAspect,
  normalizeVideoDuration,
  normalizeVideoFps,
  normalizeVideoMotion,
  normalizeVideoQuality,
  normalizeVideoStyle,
  videoSizeFromAspect
} from '../util/videoOptions.js';
import {
  DESK_MODES,
  IMAGE_MODELS,
  PROMPT_PRESETS,
  VIDEO_MODELS,
  hasRestorableServerGeneration,
  loadCurrentSession,
  serializeAssistantMessage,
  serializePromptSuggestion
} from '../runtime/studioShared.js';

/**
 * Owns CreationDesk session restoration, parameter state, workbench layout
 * state, blob URL cleanup, and derived provider/model option lists.
 */
export function useCreationDeskState({
  sessionId,
  activeWorkspace,
  sessionSnapshot,
  selectedHistory,
  selectedCase,
  apiKey,
  client,
  assistantClient,
  assistantProviderSettings,
  providerSettings,
  modelOptions,
  isAuthenticated,
  promptPresets,
  t
}) {
  const draftRef = useRef(loadDraft());
  const currentSessionRef = useRef(sessionSnapshot || loadCurrentSession(sessionId));
  const restoredSession = sessionSnapshot || currentSessionRef.current;
  const sessionCreatedAtRef = useRef(restoredSession?.createdAt || new Date().toISOString());
  const initialParameters = restoredSession?.parameters || draftRef.current || {};
  const restoredMode = restoredSession?.mode || (activeWorkspace === 'video' ? 'video' : 'image');
  const generationRef = useRef({ id: 0, controller: null });
  const batchTaskResultsRef = useRef(new Map());
  const maskEditorRef = useRef(null);
  const composerThreadRef = useRef(null);
  const lastSessionSnapshotPayloadRef = useRef('');
  const workPreviewRef = useRef(null);
  const appliedRemoteSessionRef = useRef('');
  const stateBlobUrlsRef = useRef(new Set());
  const commitCurrentSessionPatchRef = useRef(null);

  const [mode, setMode] = useState(restoredMode);
  const [prompt, setPrompt] = useState(() => restoredSession?.prompt || draftRef.current?.prompt || '');
  const [model, setModel] = useState(() => (
    restoredSession?.model
      || initialParameters.model
      || providerSettings.imageGenerationModel
      || IMAGE_MODELS[0]
  ));
  const initialSize = normalizeSize(initialParameters.size || initialParameters.customSize || '1024x1024');
  const [aspect, setAspect] = useState(() => normalizeAspect(initialParameters.aspect || initialParameters.aspectRatio, initialSize));
  const [customSize, setCustomSize] = useState(() => normalizeSize(initialParameters.customSize || initialSize));
  const [quality, setQuality] = useState(() => normalizeQuality(initialParameters.quality));
  const [resolutionTier, setResolutionTier] = useState(() => normalizeResolutionTier(initialParameters.resolutionTier));
  const [outputFormat, setOutputFormat] = useState(() => normalizeOutputFormat(initialParameters.outputFormat));
  const [moderation, setModeration] = useState(() => normalizeModeration(initialParameters.moderation));
  const [count, setCount] = useState(() => initialParameters.count || 1);
  const [videoModel, setVideoModel] = useState(() => (
    initialParameters.videoModel
      || (restoredMode === 'video' ? restoredSession?.model : '')
      || providerSettings.videoModel
      || VIDEO_MODELS[0]
  ));
  const [videoAspect, setVideoAspect] = useState(() => normalizeVideoAspect(initialParameters.videoAspect || initialParameters.videoAspectRatio));
  const [videoDuration, setVideoDuration] = useState(() => normalizeVideoDuration(initialParameters.videoDuration || initialParameters.duration));
  const [videoFps, setVideoFps] = useState(() => normalizeVideoFps(initialParameters.videoFps || initialParameters.fps));
  const [videoMotion, setVideoMotion] = useState(() => normalizeVideoMotion(initialParameters.videoMotion));
  const [videoStyle, setVideoStyle] = useState(() => normalizeVideoStyle(initialParameters.videoStyle));
  const [videoQuality, setVideoQuality] = useState(() => normalizeVideoQuality(initialParameters.videoQuality));
  const [negativePrompt, setNegativePrompt] = useState(() => initialParameters.negativePrompt || '');
  const [videoReferenceFiles, setVideoReferenceFiles] = useState([]);
  const [videoReferencePreviews, setVideoReferencePreviews] = useState([]);

  const restoredWasGenerating = restoredSession?.status === 'loading';
  const restoredHasServerJob = hasRestorableServerGeneration(restoredSession);
  const restoredPendingReview = restoredWasGenerating && (
    (Array.isArray(restoredSession?.results) && restoredSession.results.length)
    || (Array.isArray(restoredSession?.videoResults) && restoredSession.videoResults.length)
    || (Array.isArray(restoredSession?.canvasNodes) && restoredSession.canvasNodes.length)
  );
  const [status, setStatus] = useState(restoredWasGenerating ? restoredHasServerJob ? 'loading' : 'error' : 'idle');
  const [message, setMessage] = useState(restoredWasGenerating
    ? restoredHasServerJob
      ? t('statusMessages.restoredServerSync', '检测到服务端仍有生成任务，正在继续同步状态；刷新页面不会丢失队列。')
      : restoredPendingReview
      ? t('statusMessages.restoredPendingReview', '页面刷新前有生成请求正在进行，已保留收到的预览/画布。上游可能仍已扣费，请先检查结果或等待，不要立刻重复提交。')
      : t('statusMessages.restoredDisconnected', '页面刷新前有生成请求正在进行，但本页已断开监听。上游可能仍已扣费，请先到历史图库或服务端确认，再决定是否重试。')
    : '');
  const [results, setResults] = useState(() => Array.isArray(restoredSession?.results) ? restoredSession.results : []);
  const [videoResults, setVideoResults] = useState(() => Array.isArray(restoredSession?.videoResults) ? restoredSession.videoResults : []);
  const [resultBatchMeta, setResultBatchMeta] = useState(() => restoredSession?.resultBatchMeta || null);
  const [videoTask, setVideoTask] = useState(null);
  const [previewImage, setPreviewImage] = useState(null);
  const [previewVideo, setPreviewVideo] = useState('');
  const [progress, setProgress] = useState(() => restoredWasGenerating
    ? {
      ...(restoredSession?.progress || {}),
      stage: restoredHasServerJob ? (restoredSession?.progress?.stage || 'upstream') : restoredPendingReview ? 'pending_review' : 'failed',
      percent: restoredSession?.progress?.percent || (restoredHasServerJob ? 52 : 0)
    }
    : { stage: 'idle', percent: 0, completed: 0, total: 1 });
  const [timing, setTiming] = useState(() => restoredSession?.timing || null);
  const [composerNow, setComposerNow] = useState(() => Date.now());
  const [promptSuggestion, setPromptSuggestion] = useState(() => serializePromptSuggestion(restoredSession?.promptSuggestion));
  const [assistantMessages, setAssistantMessages] = useState(() => (
    Array.isArray(restoredSession?.assistantMessages)
      ? restoredSession.assistantMessages.map(serializeAssistantMessage).filter(Boolean).slice(-24)
      : []
  ));
  const [activeRecipeId, setActiveRecipeId] = useState('');
  const [caseResolving, setCaseResolving] = useState(false);
  const [referenceItems, setReferenceItems] = useState([]);
  const [referencePreviews, setReferencePreviews] = useState([]);
  const [referenceDropActive, setReferenceDropActive] = useState(false);
  const [videoDropActive, setVideoDropActive] = useState(false);
  const [maskExportUrl, setMaskExportUrl] = useState('');
  const [layoutSections, setLayoutSections] = useState(() => loadWorkbenchLayout());
  const [singleAdvancedOpen, setSingleAdvancedOpen] = useState(false);
  const [regenerateDialogOpen, setRegenerateDialogOpen] = useState(false);
  const [generationConfirmOpen, setGenerationConfirmOpen] = useState(false);
  const [generationConfirmTask, setGenerationConfirmTask] = useState(null);
  const [skipSingleConfirm, setSkipSingleConfirm] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [compareState, setCompareState] = useState(null);
  const [detectedPngMeta, setDetectedPngMeta] = useState(null);
  const [consistencyAnchors, setConsistencyAnchors] = useState({ character: '', scene: '', style: '' });
  const [maxConcurrency, setMaxConcurrency] = useState(() => {
    try {
      const saved = Number(localStorage.getItem('image-agent-studio:queue-concurrency:v1'));
      return [1, 2, 3, 5].includes(saved) ? saved : (GENERATION_CONCURRENCY || 3);
    } catch {
      return GENERATION_CONCURRENCY || 3;
    }
  });
  const maxConcurrencyRef = useRef(maxConcurrency);
  maxConcurrencyRef.current = maxConcurrency;

  const {
    canvasView,
    setCanvasView,
    canvasViewport,
    setCanvasViewport,
    canvasDragRef,
    suppressCanvasClickRef,
    focusCanvasOnNodes: focusCanvasOnNodesBase
  } = useCanvasView(restoredSession);
  const {
    canvasNodes,
    setCanvasNodes,
    canvasNodesRef,
    canvasCustomLinks,
    setCanvasCustomLinks,
    selectedCanvasNodeId,
    setSelectedCanvasNodeId,
    canvasLinkDraft,
    setCanvasLinkDraft,
    canvasNodeMap,
    canvasEdges,
    canvasLinkPreview,
    childNodeIds,
    parentNodeIds,
    linkedNodeIds,
    selectedCanvasNode
  } = useCanvasNodes(restoredSession);
  const canvasPerformanceMode = (
    canvasNodes.length >= CANVAS_PERFORMANCE_NODE_THRESHOLD
    || canvasEdges.length >= CANVAS_PERFORMANCE_EDGE_THRESHOLD
  );
  const [canvasEditorNodeId, setCanvasEditorNodeId] = useState('');
  const [canvasEditorPrompt, setCanvasEditorPrompt] = useState('');
  const [canvasEditorMode, setCanvasEditorMode] = useState('image');
  const [pendingCanvasGenerate, setPendingCanvasGenerate] = useState(null);
  const [pendingCanvasReroll, setPendingCanvasReroll] = useState(null);
  const [pendingSuggestionGenerate, setPendingSuggestionGenerate] = useState(null);
  const {
    generationQueue,
    setGenerationQueue,
    generationQueueRef,
    generationQueueRunnerRef,
    generationQueueActiveCountRef,
    generationContextsRef,
    restoredQueueStartedRef,
    recoveredJobIdsRef
  } = useGenerationQueue(restoredSession);

  const updateLayoutSections = useCallback((patch) => {
    if (!patch || typeof patch !== 'object') return;
    setLayoutSections((current) => {
      const entries = Object.entries(patch);
      if (entries.length && entries.every(([key, value]) => Object.is(current?.[key], value))) {
        return current;
      }
      const next = { ...current, ...patch };
      saveWorkbenchLayout(next);
      return next;
    });
  }, []);
  const showComposerForGeneration = useCallback(() => updateLayoutSections({
    bottomComposer: true,
    composerFolded: false,
    composerParameters: false
  }), [updateLayoutSections]);

  const workspaceFlowMode = layoutSections.flowMode === 'single' ? 'single' : 'canvas';
  const workflowView = layoutSections.workflowView === 'canvas' ? 'canvas' : 'board';
  const workflowCanvasActive = workspaceFlowMode === 'canvas' && workflowView === 'canvas';

  const prevFlowModeRef = useRef(workspaceFlowMode);
  useEffect(() => {
    const prev = prevFlowModeRef.current;
    prevFlowModeRef.current = workspaceFlowMode;
    if (prev !== 'canvas' && workspaceFlowMode === 'canvas' && typeof window !== 'undefined' && window.innerWidth <= 900) {
      setLayoutSections((current) => (current?.references ? { ...current, references: false } : current));
    }
  }, [workspaceFlowMode]);

  useEffect(() => {
    if (status !== 'loading') return undefined;
    setComposerNow(Date.now());
    const timer = window.setInterval(() => setComposerNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [status, timing?.startedAt]);

  useEffect(() => {
    const nextUrls = collectStateBlobUrls({
      results,
      videoResults,
      canvasNodes,
      previewImage,
      previewVideo
    });
    for (const url of stateBlobUrlsRef.current) {
      if (!nextUrls.has(url)) URL.revokeObjectURL(url);
    }
    stateBlobUrlsRef.current = nextUrls;
  }, [results, videoResults, canvasNodes, previewImage?.url, previewVideo?.url, previewVideo]);

  useEffect(() => () => {
    for (const url of stateBlobUrlsRef.current) URL.revokeObjectURL(url);
    stateBlobUrlsRef.current.clear();
  }, []);

  const isReady = connectionReady(providerSettings, apiKey, isAuthenticated);
  const usesPlatformProvider = providerSettings.apiKeySource === 'platform';
  const promptAssistantSettings = assistantProviderSettings || providerSettings;
  const promptAssistantClient = assistantClient || client;
  const currentImageProvider = getImageProvider(providerSettings.providerId, providerSettings.apiKeySource);
  const currentProviderAdapter = resolveProviderAdapter({
    providerId: providerSettings.providerId,
    authMode: providerSettings.apiKeySource
  });
  const currentGenerationPlan = currentProviderAdapter.buildGenerationPlan({
    requestedRoute: providerSettings.route
  });
  const currentEditPlan = currentProviderAdapter.buildEditPlan();
  const currentVideoPlan = currentProviderAdapter.buildVideoPlan();
  const imageAspectOptions = useMemo(() => providerAspectOptions(currentImageProvider, ASPECT_OPTIONS, SIZES), [currentImageProvider]);
  const customSizeOptions = useMemo(() => providerCustomSizeOptions(currentImageProvider, CUSTOM_SIZE_OPTIONS, SIZES), [currentImageProvider]);
  const imageQualityOptions = useMemo(() => (
    providerParameterList(currentImageProvider, 'qualities', QUALITY).filter((item) => item !== 'auto')
  ), [currentImageProvider]);
  const imageResolutionTierOptions = useMemo(() => (
    providerParameterList(currentImageProvider, 'resolutionTiers', RESOLUTION_TIERS.map((item) => item.value))
      .map((value) => RESOLUTION_TIERS.find((item) => item.value === value) || { value, label: String(value).toUpperCase() })
  ), [currentImageProvider]);
  const imageOutputFormatOptions = useMemo(() => providerParameterList(currentImageProvider, 'outputFormats', OUTPUT_FORMATS), [currentImageProvider]);
  const imageCountRange = useMemo(() => providerCountRange(currentImageProvider), [currentImageProvider]);
  const dedupeModelOptions = (list) => {
    const seen = new Set();
    const out = [];
    for (const item of Array.isArray(list) ? list : []) {
      const id = String(item?.id || '').trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      out.push({ ...item, id, label: item?.label || id });
    }
    return out;
  };
  const defaultImageModelOptions = IMAGE_MODELS.map((id) => ({ id, label: id }));
  const configuredImageModelOptions = dedupeModelOptions([
    providerSettings.imageGenerationModel,
    providerSettings.imageEditModel
  ].map((id) => String(id || '').trim()).filter(Boolean).map((id) => ({ id, label: id })));
  const syncedImageModelOptions = dedupeModelOptions(modelOptions?.image);
  const imageModelOptions = usesPlatformProvider ? (modelOptions?.image || [])
    .filter((item) => platformModelSupports(item, mode === 'edit' || mode === 'mask' ? 'edit' : 'image'))
    .map((item) => ({ ...item, billingOperation: mode === 'edit' || mode === 'mask' ? 'edit' : 'image', label: `${item.name || item.id} · ${platformPriceLabel(item, mode === 'edit' || mode === 'mask' ? 'edit' : 'image', 1, t)}` }))
    : syncedImageModelOptions.length
      ? dedupeModelOptions([...syncedImageModelOptions, ...configuredImageModelOptions, ...(model ? [{ id: model, label: model }] : [])])
      : dedupeModelOptions([...configuredImageModelOptions, ...defaultImageModelOptions]);
  const configuredVideoModel = String(providerSettings.videoModel || '').trim();
  const baseVideoModelOptions = dedupeModelOptions(modelOptions?.video?.length ? modelOptions.video : VIDEO_MODELS.map((id) => ({ id, label: id })));
  const syncedVideoModelOptions = configuredVideoModel
    ? dedupeModelOptions([...baseVideoModelOptions, { id: configuredVideoModel, label: configuredVideoModel }])
    : baseVideoModelOptions;
  const videoModelOptions = usesPlatformProvider ? (modelOptions?.video || [])
    .filter((item) => platformModelSupports(item, 'video'))
    .map((item) => ({ ...item, billingOperation: 'video', label: `${item.name || item.id} · ${platformPriceLabel(item, 'video', 1, t)}` }))
    : dedupeModelOptions([...syncedVideoModelOptions, ...(videoModel ? [{ id: videoModel, label: videoModel }] : [])]);
  const activeModelInfo = imageModelOptions.find((item) => item.id === model);
  const activeVideoModelInfo = videoModelOptions.find((item) => item.id === videoModel);
  const hasSyncedVideoModels = usesPlatformProvider ? videoModelOptions.length > 0 : syncedVideoModelOptions.length > 0;
  const hasVideoModels = usesPlatformProvider ? videoModelOptions.length > 0 : hasSyncedVideoModels || Boolean(videoModel);
  const availableDeskModes = usesPlatformProvider ? DESK_MODES.filter((item) => (
    (item.value !== 'mask' || currentImageProvider.capabilities.mask)
    && (modelOptions?.image || []).some((candidate) => platformModelSupports(candidate, item.value === 'image' ? 'image' : 'edit'))
  )) : DESK_MODES;
  const size = sizeFromAspect(aspect, customSize);
  const countValue = clampCountForProvider(count, currentImageProvider, normalizeCount);
  const videoSize = videoSizeFromAspect(videoAspect);
  const currentDownloadMeta = resultBatchMeta || {
    mode: mode === 'video' ? 'video' : 'image',
    providerId: mode === 'video' ? videoModel : model,
    createdAt: timing?.startedAt || Date.now(),
    prompt,
    size,
    quality,
    resolutionTier,
    outputFormat,
    id: timing?.startedAt || selectedHistory?.id || selectedCase?.id || ''
  };
  const visiblePromptPresets = (promptPresets || PROMPT_PRESETS).filter((item) => item.mode === mode);

  useEffect(() => {
    if (mode === 'video') return;
    if (count !== countValue) setCount(countValue);
    if (imageQualityOptions.length && !imageQualityOptions.includes(quality)) {
      setQuality(imageQualityOptions.includes('medium') ? 'medium' : imageQualityOptions[0]);
    }
    if (imageOutputFormatOptions.length && !imageOutputFormatOptions.includes(outputFormat)) {
      setOutputFormat(imageOutputFormatOptions.includes('png') ? 'png' : imageOutputFormatOptions[0]);
    }
    if (imageResolutionTierOptions.length && !imageResolutionTierOptions.some((item) => item.value === resolutionTier)) {
      setResolutionTier(imageResolutionTierOptions[0].value);
    }
    if (aspect !== 'custom' && !imageAspectOptions.some((item) => item.value === aspect)) {
      const nextAspect = imageAspectOptions.find((item) => item.value !== 'custom') || imageAspectOptions[0];
      if (nextAspect) {
        setAspect(nextAspect.value);
        if (nextAspect.value !== 'custom') setCustomSize(nextAspect.size);
      }
    }
    if (aspect === 'custom' && customSizeOptions.length && !customSizeOptions.some((item) => item.value === customSize)) {
      setCustomSize(customSizeOptions[0].value);
    }
  }, [
    mode, count, countValue, quality, outputFormat, resolutionTier, aspect, customSize,
    imageQualityOptions, imageOutputFormatOptions, imageResolutionTierOptions, imageAspectOptions, customSizeOptions
  ]);

  return {
    draftRef, currentSessionRef, sessionCreatedAtRef, generationRef, batchTaskResultsRef,
    maskEditorRef, composerThreadRef, lastSessionSnapshotPayloadRef, workPreviewRef,
    appliedRemoteSessionRef, commitCurrentSessionPatchRef,
    mode, setMode, prompt, setPrompt, model, setModel, aspect, setAspect,
    customSize, setCustomSize, quality, setQuality, resolutionTier, setResolutionTier,
    outputFormat, setOutputFormat, moderation, setModeration, count, setCount,
    videoModel, setVideoModel, videoAspect, setVideoAspect, videoDuration, setVideoDuration,
    videoFps, setVideoFps, videoMotion, setVideoMotion, videoStyle, setVideoStyle,
    videoQuality, setVideoQuality, negativePrompt, setNegativePrompt,
    videoReferenceFiles, setVideoReferenceFiles, videoReferencePreviews, setVideoReferencePreviews,
    status, setStatus, message, setMessage, results, setResults, videoResults, setVideoResults,
    resultBatchMeta, setResultBatchMeta, videoTask, setVideoTask, previewImage, setPreviewImage,
    previewVideo, setPreviewVideo, progress, setProgress, timing, setTiming,
    composerNow, promptSuggestion, setPromptSuggestion, assistantMessages, setAssistantMessages,
    activeRecipeId, setActiveRecipeId, caseResolving, setCaseResolving,
    referenceItems, setReferenceItems, referencePreviews, setReferencePreviews,
    referenceDropActive, setReferenceDropActive, videoDropActive, setVideoDropActive,
    maskExportUrl, setMaskExportUrl, layoutSections, updateLayoutSections, showComposerForGeneration,
    workspaceFlowMode, workflowView, workflowCanvasActive,
    singleAdvancedOpen, setSingleAdvancedOpen, regenerateDialogOpen, setRegenerateDialogOpen,
    generationConfirmOpen, setGenerationConfirmOpen, generationConfirmTask, setGenerationConfirmTask,
    skipSingleConfirm, setSkipSingleConfirm, commandPaletteOpen, setCommandPaletteOpen,
    compareState, setCompareState, detectedPngMeta, setDetectedPngMeta,
    consistencyAnchors, setConsistencyAnchors, maxConcurrency, setMaxConcurrency, maxConcurrencyRef,
    canvasView, setCanvasView, canvasViewport, setCanvasViewport, canvasDragRef, suppressCanvasClickRef,
    focusCanvasOnNodesBase, canvasNodes, setCanvasNodes, canvasNodesRef, canvasCustomLinks,
    setCanvasCustomLinks, selectedCanvasNodeId, setSelectedCanvasNodeId, canvasLinkDraft,
    setCanvasLinkDraft, canvasNodeMap, canvasEdges, canvasLinkPreview, childNodeIds, parentNodeIds,
    linkedNodeIds, selectedCanvasNode, canvasEditorNodeId, setCanvasEditorNodeId,
    canvasEditorPrompt, setCanvasEditorPrompt, canvasEditorMode, setCanvasEditorMode,
    pendingCanvasGenerate, setPendingCanvasGenerate, pendingCanvasReroll, setPendingCanvasReroll,
    pendingSuggestionGenerate, setPendingSuggestionGenerate, generationQueue, setGenerationQueue,
    generationQueueRef, generationQueueRunnerRef, generationQueueActiveCountRef,
    generationContextsRef, restoredQueueStartedRef, recoveredJobIdsRef,
    isReady, usesPlatformProvider, promptAssistantSettings, promptAssistantClient,
    currentImageProvider, currentGenerationPlan, currentEditPlan, currentVideoPlan,
    imageAspectOptions, customSizeOptions, imageQualityOptions, imageResolutionTierOptions,
    imageOutputFormatOptions, imageCountRange, imageModelOptions, syncedVideoModelOptions,
    videoModelOptions, activeModelInfo, activeVideoModelInfo, hasSyncedVideoModels, hasVideoModels,
    availableDeskModes, size, countValue, videoSize, currentDownloadMeta, visiblePromptPresets,
    canvasPerformanceMode
  };
}
