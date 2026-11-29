import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Command, KeyRound, Menu, Redo2, Sparkles } from 'lucide-react';
import {
  categoryLabel,
  collectStateBlobUrls,
  connectionReady,
  imageUrlToFile,
  providerSetupMessage
} from '../util/studioHelpers.js';
import { SingleGenerationWorkspace } from './SingleGenerationWorkspace.jsx';
import { StudioErrorBoundary } from './StudioErrorBoundary.jsx';
import { StudioDeskOverlays } from './StudioModalHost.jsx';
import { DeskCanvasPanels, DeskCanvasStage } from './DeskCanvasPanels.jsx';
import { WorkbenchModeSwitch, WorkflowModeSwitch, WorkflowViewSwitch } from './workbenchSwitches.jsx';
import { buildDeskPaletteCommands } from './deskCommands.js';
import { GenerationQueueDock } from './generationQueue.jsx';
import { notifySessionSnapshotChange } from '../state/sessionApply.js';
import {
  clampCountForProvider,
  getImageProvider,
  providerAspectOptions,
  providerCountRange,
  providerCustomSizeOptions,
  providerParameterList
} from '../providers/index.js';
import { resolveProviderAdapter } from '../providers/adapters.js';
import { assetPath, displayResultUrl } from '../util/assets.js';
import { providerLabel } from '../util/providerSettings.js';
import { templatePreviewImage, templateReferenceFullImage, templateReferenceThumb, templateThumbnail } from '../util/templates.js';
import { useCanvasNodes } from '../hooks/useCanvasNodes.js';
import { useCanvasView } from '../hooks/useCanvasView.js';
import { useCanvasInteraction } from '../hooks/useCanvasInteraction.js';
import { useGenerationQueue } from '../hooks/useGenerationQueue.js';
import { platformModelSupports, platformPriceLabel } from '../providers/platformCatalog.js';
import { composeCanvasContinuationPrompt } from '../generation/promptComposition.js';
import { resolveProviderRequest } from '../generation/modelSync.js';
import { modelBillingLabel, modelBillingUnitLabel } from '../util/billing.js';
import {
  endpointForGenerationTask,
  imageGenerationRouteForMode
} from '../generation/executor.js';
import { canvasEdgeLineageClass, nodeHeight, nodeWidth } from '../util/canvasGeometry.js';
import {
  CANVAS_PERFORMANCE_EDGE_THRESHOLD,
  CANVAS_PERFORMANCE_NODE_THRESHOLD,
  CANVAS_VIRTUALIZATION_MARGIN
} from '../util/canvasConstants.js';
import { RESOLUTION_TIER_LABELS } from '../util/resultFiles.js';
import { prepareCommunityInspirationDraft } from '../util/share.js';
import {
  CURRENT_PROJECT_QUEUE_STATUSES,
  GENERATION_CONCURRENCY,
  activeGenerationQueueCount,
  generationErrorMessage,
  hasRestorableLocalQueueTask
} from '../util/generationJobs.js';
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
  VIDEO_ASPECT_OPTIONS,
  VIDEO_DURATIONS,
  normalizeVideoAspect,
  normalizeVideoDuration,
  normalizeVideoFps,
  normalizeVideoMotion,
  normalizeVideoQuality,
  normalizeVideoStyle,
  videoSizeFromAspect
} from '../util/videoOptions.js';
import { IMAGE_REFERENCE_LIMIT, createReferenceItem, supportedReferenceFiles } from '../util/reference.js';
import { useSessionAutosave } from '../hooks/useSessionAutosave.js';
import { useDeskSessionSync } from '../hooks/useDeskSessionSync.js';
import { useDeskReferences } from '../hooks/useDeskReferences.js';
import { usePromptAssistant } from '../hooks/usePromptAssistant.js';
import { useCanvasNodeActions } from '../hooks/useCanvasNodeActions.js';
import { useDeskGenerationEngine } from '../hooks/useDeskGenerationEngine.js';
import { useDeskSnapshotHelpers } from '../hooks/useDeskSnapshotHelpers.js';
import { useDeskTemplateAndCaseSync } from '../hooks/useDeskTemplateAndCaseSync.js';
import {
  DESK_MODES,
  IMAGE_MODELS,
  PROMPT_PRESETS,
  VIDEO_MODELS,
  hasRestorableServerGeneration,
  loadCurrentSession,
  saveCurrentSession,
  serializeAssistantMessage,
  serializePromptSuggestion,
  sessionSnapshotComparePayload
} from '../runtime/studioShared.js';

export function CreationDesk({
  sessionId,
  activeWorkspace,
  selectedCase,
  selectedHistory,
  onResolveCase,
  apiKey,
  client,
  assistantClient,
  assistantProviderSettings,
  providerSettings,
  onProviderChange,
  providerProfiles = [],
  activeProviderProfileId = '',
  onSelectProvider,
  modelOptions,
  modelsStatus,
  usageSummary,
  isAuthenticated,
  onRequireLogin,
  onOpenSettings,
  onOpenMissingConnection,
  onProfileRefresh,
  onHistoryAdd,
  remoteSession,
  remoteSessionReady,
  persistenceKey,
  onSessionSnapshot,
  sessionSnapshot,
  promptPresets,
  appendTemplateRequest,
  onAppendTemplateConsumed,
  onOpenWorkspace,
  firstRunRequest,
  onFirstRunRequestConsumed,
  onShareResult,
  focusSignal = 0,
  onOpenMobileRail,
  canClientGenerationFallback = false,
  language = 'zh-CN',
  t
}) {
  const draftRef = useRef(loadDraft());
  // sessionSnapshot (pushed by the parent, local-first) is the authoritative
  // restored-session source. We fall back to loadCurrentSession only for the
  // very first mount of an anonymous desk before the parent effect has run —
  // once the parent is wired, the prop is always set first. The previous
  // design read localStorage directly here and never re-synced, which is why
  // canvas nodes bled across sessions when the parent's remote sync landed.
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
  const [composerInspirationOpen, setComposerInspirationOpen] = useState(false);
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
  const workPreviewRef = useRef(null);
  const appliedRemoteSessionRef = useRef('');
  const stateBlobUrlsRef = useRef(new Set());
  const commitCurrentSessionPatchRef = useRef(null);
  const updateLayoutSections = (patch) => {
    setLayoutSections((current) => {
      const next = { ...current, ...patch };
      saveWorkbenchLayout(next);
      return next;
    });
  };
  const showComposerForGeneration = () => updateLayoutSections({
    bottomComposer: true,
    composerFolded: false,
    composerParameters: false
  });
  const workspaceFlowMode = layoutSections.flowMode === 'single' ? 'single' : 'canvas';
  const workflowView = layoutSections.workflowView === 'canvas' ? 'canvas' : 'board';
  const workflowCanvasActive = workspaceFlowMode === 'canvas' && workflowView === 'canvas';
  const switchWorkflowMode = (nextMode) => {
    if (nextMode === workspaceFlowMode) return;
    updateLayoutSections({ flowMode: nextMode });
  };
  const switchWorkflowView = (nextView) => {
    if (nextView === workflowView) return;
    updateLayoutSections({ workflowView: nextView });
  };

  useEffect(() => {
    if (status !== 'loading' && timing?.status !== 'running') return undefined;
    setComposerNow(Date.now());
    const timer = window.setInterval(() => setComposerNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [status, timing?.status, timing?.startedAt]);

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
  const defaultImageModelOptions = IMAGE_MODELS.map((id) => ({ id, label: id }));
  const configuredImageModelOptions = [
    providerSettings.imageGenerationModel,
    providerSettings.imageEditModel
  ].map((id) => String(id || '').trim()).filter(Boolean).map((id) => ({ id, label: id }));
  const baseImageModelOptions = modelOptions?.image?.length ? modelOptions.image : defaultImageModelOptions;
  const imageModelOptions = usesPlatformProvider ? (modelOptions?.image || [])
    .filter((item) => platformModelSupports(item, mode === 'edit' || mode === 'mask' ? 'edit' : 'image'))
    .map((item) => ({ ...item, billingOperation: mode === 'edit' || mode === 'mask' ? 'edit' : 'image', label: `${item.name || item.id} · ${platformPriceLabel(item, mode === 'edit' || mode === 'mask' ? 'edit' : 'image', 1, t)}` })) : [
    ...configuredImageModelOptions.filter((item) => !baseImageModelOptions.some((option) => option.id === item.id)),
    ...baseImageModelOptions
  ];
  const configuredVideoModel = String(providerSettings.videoModel || '').trim();
  const baseVideoModelOptions = modelOptions?.video?.length ? modelOptions.video : VIDEO_MODELS.map((id) => ({ id, label: id }));
  const syncedVideoModelOptions = configuredVideoModel && !baseVideoModelOptions.some((item) => item.id === configuredVideoModel)
    ? [{ id: configuredVideoModel, label: configuredVideoModel }, ...baseVideoModelOptions]
    : baseVideoModelOptions;
  const videoModelOptions = usesPlatformProvider ? (modelOptions?.video || [])
    .filter((item) => platformModelSupports(item, 'video'))
    .map((item) => ({ ...item, billingOperation: 'video', label: `${item.name || item.id} · ${platformPriceLabel(item, 'video', 1, t)}` })) : videoModel && !syncedVideoModelOptions.some((item) => item.id === videoModel)
    ? [{ id: videoModel, label: videoModel }, ...syncedVideoModelOptions]
    : syncedVideoModelOptions;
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
    providerId: mode === 'video'
      ? videoModel
      : model,
    createdAt: timing?.startedAt || Date.now(),
    prompt,
    size,
    quality,
    resolutionTier,
    outputFormat,
    id: timing?.startedAt || selectedHistory?.id || selectedCase?.id || ''
  };
  async function handleShareResult(url, index = 0, shareMeta = currentDownloadMeta) {
    if (!url && !shareMeta?.prompt) return;
    try {
      const matchingNode = [...canvasNodesRef.current].reverse().find((node) => (
        node?.url === url || node?.persistedUrl === url
      ));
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
    } catch (error) {
      setStatus('error');
      setMessage(t('statusMessages.resultShareFailed', '无法准备灵感投稿，请重试。'));
    }
  }
  const visiblePromptPresets = (promptPresets || PROMPT_PRESETS).filter((item) => item.mode === mode);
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
    mode,
    count,
    countValue,
    quality,
    outputFormat,
    resolutionTier,
    aspect,
    customSize,
    imageQualityOptions,
    imageOutputFormatOptions,
    imageResolutionTierOptions,
    imageAspectOptions,
    customSizeOptions
  ]);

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
      if (
        nearViewport
        || node.id === selectedCanvasNodeId
        || node.id === canvasEditorNodeId
        || linkedNodeIds.has(node.id)
      ) {
        ids.add(node.id);
      }
    }
    return ids;
  }, [
    canvasNodes,
    canvasView.x,
    canvasView.y,
    canvasView.zoom,
    canvasViewport.width,
    canvasViewport.height,
    selectedCanvasNodeId,
    canvasEditorNodeId,
    linkedNodeIds
  ]);
  const renderedCanvasEdges = useMemo(() => {
    if (!canvasPerformanceMode) return canvasEdges;
    return canvasEdges.filter((edge) => {
      const directlySelected = Boolean(selectedCanvasNodeId)
        && (edge.from.id === selectedCanvasNodeId || edge.to.id === selectedCanvasNodeId);
      return directlySelected
        || visibleCanvasNodeIds.has(edge.from.id)
        || visibleCanvasNodeIds.has(edge.to.id);
    });
  }, [canvasEdges, canvasPerformanceMode, visibleCanvasNodeIds, selectedCanvasNodeId, childNodeIds, parentNodeIds]);

  function resolveCanvasEdgeLineageClass(edge) {
    return canvasEdgeLineageClass(edge, selectedCanvasNodeId, childNodeIds, parentNodeIds);
  }
  const draftParameters = () => ({
    aspect,
    aspectRatio: aspect,
    customSize,
    size,
    quality,
    resolutionTier,
    outputFormat,
    moderation,
    count: countValue
  });
  const videoDraftParameters = () => ({
    videoModel,
    videoAspect,
    videoAspectRatio: videoAspect,
    videoDuration,
    duration: videoDuration,
    videoFps,
    fps: videoFps,
    videoMotion,
    videoStyle,
    videoQuality,
    negativePrompt
  });

  const sessionAutosave = useSessionAutosave((pending, publish) => {
    const snapshot = saveCurrentSession(pending);
    if (currentSessionRef.current === pending) currentSessionRef.current = snapshot;
    if (publish) notifySessionSnapshotChange(snapshot, {
      encodePayload: sessionSnapshotComparePayload,
      lastEncodedRef: lastSessionSnapshotPayloadRef,
      onSessionSnapshot
    });
  });

  const {
    addCanvasCustomLink,
    applyGenerationTaskSnapshot,
    applySessionSnapshot,
    frameCanvasNodes,
    appendCanvasNodes
  } = useDeskSnapshotHelpers({
    sessionId, currentSessionRef, sessionCreatedAtRef, sessionAutosave, isAuthenticated,
    canvasPerformanceMode, setCanvasViewport, canvasNodes, setCanvasNodes, canvasNodesRef,
    canvasNodeMap, canvasEdges, canvasCustomLinks, setCanvasCustomLinks, selectedCanvasNodeId,
    setSelectedCanvasNodeId, canvasEditorNodeId, setCanvasEditorNodeId, setCanvasLinkDraft,
    canvasView, setCanvasView, canvasViewport, workPreviewRef, results, videoResults,
    resultBatchMeta, mode, prompt, model, aspect, customSize, quality, resolutionTier,
    outputFormat, moderation, countValue, videoModel, videoAspect, videoDuration, videoFps,
    videoMotion, videoStyle, videoQuality, negativePrompt, selectedCase, assistantMessages,
    promptSuggestion, status, message, progress, timing, draftParameters, videoDraftParameters,
    generationQueue, generationQueueRef, setGenerationQueue, commitCurrentSessionPatchRef,
    setMode, setPrompt, setModel, setAspect, setCustomSize, setQuality, setResolutionTier,
    setOutputFormat, setModeration, setCount, setVideoModel, setVideoAspect, setVideoDuration,
    setVideoFps, setVideoMotion, setVideoStyle, setVideoQuality, setNegativePrompt,
    setReferenceItems, setVideoReferenceFiles, setResults, setVideoResults, setResultBatchMeta,
    setAssistantMessages, setPromptSuggestion, setStatus, setMessage, setProgress, setTiming,
    updateLayoutSections, t
  });

  const { commitCurrentSessionPatch, commitGenerationQueue } = useDeskSessionSync({
    sessionId, activeWorkspace, remoteSession, selectedHistory, sessionAutosave,
    currentSessionRef, appliedRemoteSessionRef, lastSessionSnapshotPayloadRef,
    generationQueueRef, onSessionSnapshot, applySessionSnapshot, setGenerationQueue,
    setMode, setPrompt, setModel, setAspect, setCustomSize, setQuality, setResolutionTier,
    setOutputFormat, setModeration, setCount, videoModel, setVideoModel, setVideoAspect,
    setVideoDuration, setVideoFps, setVideoMotion, setVideoStyle, setVideoQuality,
    setNegativePrompt, setResults, setVideoResults, setResultBatchMeta, setCanvasNodes,
    setSelectedCanvasNodeId, setCanvasView, setStatus, setPromptSuggestion, setProgress, setMessage
  });
  commitCurrentSessionPatchRef.current = commitCurrentSessionPatch;

  useEffect(() => {
    if (restoredQueueStartedRef.current) return;
    if (!isReady) return;
    if (!hasRestorableLocalQueueTask(generationQueueRef.current)) return;
    restoredQueueStartedRef.current = true;
    setMessage(t('statusMessages.localQueueRestored', '已恢复刷新前的本地排队任务，正在继续执行。'));
    runGenerationQueue();
  }, [isReady]);

  useEffect(() => {
    const thread = composerThreadRef.current;
    if (!layoutSections.bottomComposer || !thread) return;
    const frame = window.requestAnimationFrame(() => {
      if (promptSuggestion && assistantMessages.length) {
        const suggestion = thread.querySelector('.promptSuggestion');
        if (suggestion) {
          thread.scrollTop = thread.scrollHeight;
          return;
        }
      }
      thread.scrollTop = thread.scrollHeight;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [
    assistantMessages,
    promptSuggestion?.finalPrompt,
    promptSuggestion?.raw,
    status,
    progress.stage,
    generationQueue.length,
    layoutSections.bottomComposer,
    message
  ]);

  function toggleLayoutSection(key) {
    updateLayoutSections({ [key]: !layoutSections[key] });
  }

  function focusCanvasOnNodes(nodes = canvasNodes, preferredId = selectedCanvasNodeId) {
    focusCanvasOnNodesBase(nodes, preferredId);
  }

  function composedGenerationPrompt() {
    const currentPrompt = prompt.trim();
    if (!currentPrompt) return selectedCanvasNode?.prompt?.trim() || '';
    if (!selectedCanvasNode?.prompt) return currentPrompt;
    return composeCanvasContinuationPrompt(selectedCanvasNode, currentPrompt, { mode });
  }

  function assistantBasePrompt() {
    return selectedCanvasNode?.prompt?.trim() || '';
  }

  function assistantUserInstruction() {
    return prompt.trim();
  }

  const {
    selectedCanvasReferenceFiles,
    copyCanvasNodePrompt,
    setCanvasNodeAsReference,
    previewCanvasNode,
    deleteCanvasNode,
    openCanvasEditor,
    closeCanvasEditor,
    generateFromCanvasEditor,
    rerollCanvasNode,
    generateMaskFromPanel,
    changeCanvasEditorMode,
    selectCanvasNode
  } = useCanvasNodeActions({
    selectedCanvasNode,
    selectedCanvasNodeId,
    canvasEditorNodeId,
    canvasEditorMode,
    canvasEditorPrompt,
    aspect,
    customSize,
    maskEditorRef,
    setSelectedCanvasNodeId,
    setCanvasEditorNodeId,
    setCanvasEditorMode,
    setCanvasEditorPrompt,
    setCanvasNodes,
    setCanvasCustomLinks,
    setCanvasLinkDraft,
    setReferenceItems,
    setMode,
    setPrompt,
    setAspect,
    setCustomSize,
    setPendingCanvasGenerate,
    setPendingCanvasReroll,
    setPreviewImage,
    setPreviewVideo,
    setStatus,
    setMessage,
    updateLayoutSections,
    t
  });

  const {
    setCanvasZoom,
    resetCanvasView,
    startCanvasPan,
    moveCanvasPan,
    endCanvasPan,
    startCanvasNodeResize,
    startCanvasNodeDrag,
    startCanvasLink,
    finishCanvasLink,
    handleCanvasNodeMediaClick
  } = useCanvasInteraction({
    canvasView,
    setCanvasView,
    canvasNodes,
    setCanvasNodes,
    canvasNodeMap,
    canvasEdges,
    canvasCustomLinks,
    setCanvasCustomLinks,
    canvasLinkDraft,
    setCanvasLinkDraft,
    selectedCanvasNodeId,
    setSelectedCanvasNodeId,
    canvasDragRef,
    suppressCanvasClickRef,
    addCanvasCustomLink,
    selectCanvasNode,
    setStatus,
    setMessage,
    t
  });

  const {
    appendReferenceImages,
    applyDetectedPngMeta,
    appendVideoReferenceImage,
    referencePasteFiles,
    videoReferencePasteFiles,
    removeReferenceImage,
    clearReferenceImages,
    handleMaskExportReady,
    moveReferenceImage,
    updateReferenceRole,
    removeVideoReferenceImage
  } = useDeskReferences({
    mode,
    setMode,
    customSize,
    setAspect,
    setCustomSize,
    setQuality,
    setResolutionTier,
    setPrompt,
    setStatus,
    setMessage,
    imageAspectOptions,
    referenceItems,
    setReferenceItems,
    setReferencePreviews,
    videoReferenceFiles,
    setVideoReferenceFiles,
    setVideoReferencePreviews,
    maskExportUrl,
    setMaskExportUrl,
    detectedPngMeta,
    setDetectedPngMeta,
    t
  });

  useEffect(() => {
    if (!focusSignal || !canvasNodes.length) return;
    focusCanvasOnNodes(canvasNodes, selectedCanvasNodeId);
  }, [focusSignal]);

  useEffect(() => () => {
    generationRef.current.controller?.abort();
    for (const context of generationContextsRef.current.values()) {
      context.active = false;
      context.controller?.abort();
    }
    generationContextsRef.current.clear();
  }, []);

  const {
    optimizingPrompt,
    reversingPrompt,
    optimizeCurrentPrompt,
    sendAssistantMessage,
    replaceSuggestion,
    useSuggestionForGenerate,
    handleReversePromptFromReference
  } = usePromptAssistant({
    promptAssistantClient,
    promptAssistantSettings,
    apiKey,
    isAuthenticated,
    selectedCase,
    selectedCanvasNode,
    mode,
    model,
    size,
    aspect,
    quality,
    resolutionTier,
    caseResolving,
    assistantMessages,
    setAssistantMessages,
    promptSuggestion,
    setPromptSuggestion,
    setPrompt,
    setStatus,
    setMessage,
    onRequireLogin,
    onOpenSettings,
    setPendingSuggestionGenerate,
    composedGenerationPrompt,
    assistantUserInstruction,
    assistantBasePrompt,
    draftParameters,
    videoDraftParameters,
    referenceItems,
    videoReferenceFiles,
    t
  });

  const {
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
    stopGeneration
  } = useDeskGenerationEngine({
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
  });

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
  const availableGenerationSlots = maxConcurrency > 0
    ? Math.max(0, maxConcurrency - activeQueuedGenerationCount)
    : Number.POSITIVE_INFINITY;
  const isGenerating = activeGenerationCount > 0
    || (status === 'loading' && Boolean(generationRef.current.controller));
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
  const generationActionIcon = status === 'error' ? <Redo2 size={18} /> : <Sparkles size={18} />;
  const compactGenerationActionIcon = status === 'error' ? <Redo2 size={16} /> : <Sparkles size={16} />;
  const openRegenerateDialog = () => {
    showComposerForGeneration();
    updateLayoutSections({
      bottomComposer: true,
      composerFolded: false,
      composerParameters: true
    });
    setRegenerateDialogOpen(true);
  };
  const openBottomParamShelf = () => {
    showComposerForGeneration();
    updateLayoutSections({
      bottomComposer: true,
      composerFolded: false,
      composerParameters: true
    });
  };
  const confirmRegenerate = () => {
    enqueueGeneration();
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
  const confirmGenerationAction = () => {
    const task = generationConfirmTask;
    closeGenerationConfirm();
    if (!task) return;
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
      if (!connectionReady(providerSettings, apiKey, isAuthenticated)) {
        const providerRequest = resolveProviderRequest(providerSettings, apiKey);
        setStatus('error');
        setMessage(providerSetupMessage(providerSettings, providerRequest, t));
        if (onOpenMissingConnection) onOpenMissingConnection();
        else onOpenSettings();
        return;
      }
      enqueueIndependentImageBatch(task);
      return;
    }
    openGenerationConfirm();
  };
  const compareBeforeUrl = referencePreviews[0] || selectedCanvasNode?.url || (results.length > 1 ? results[0] : '');
  const openCompareForResult = (afterUrl, index = 0, meta = currentDownloadMeta) => {
    const beforeUrl = referencePreviews[0] || selectedCanvasNode?.url || (results.length > 1 ? results[0] : '');
    if (!beforeUrl || !afterUrl) return;
    setCompareState({
      beforeUrl,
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
      updateLayoutSections({
        bottomComposer: true,
        composerFolded: false,
        composerParameters: false
      });
    }
    window.queueMicrotask(() => onOpenWorkspace?.(nextWorkspace));
  };
  const maskSourcePreview = referencePreviews[0] || (mode === 'mask' && selectedCanvasNode && selectedCanvasNode.kind !== 'video' ? selectedCanvasNode.url : '');
  const maskSourceFile = referenceFiles[0] || (maskSourcePreview ? { name: selectedCanvasNode ? `#${selectedCanvasNode.canvasIndex || 1}.png` : 'reference.png' } : null);
  const selectedLibraryReferenceThumb = mode === 'image' && selectedCase ? assetPath(templateReferenceThumb(selectedCase)) : '';
  const selectedLibraryReferenceFull = mode === 'image' && selectedCase ? assetPath(templateReferenceFullImage(selectedCase)) : '';
  const selectedLibraryReferenceFallback = selectedLibraryReferenceThumb && selectedLibraryReferenceThumb !== selectedLibraryReferenceFull
    ? selectedLibraryReferenceThumb
    : '';
  const selectedLibraryReferenceTitle = selectedCase?.title || t('references.libraryPreview', '灵感图');
  const referenceSideCount = mode === 'mask'
    ? (maskSourcePreview ? 1 : 0)
    : mode === 'video'
      ? videoReferenceFiles.length
      : referenceFiles.length;
  const referenceSideLimit = mode === 'mask' || mode === 'video' ? 1 : IMAGE_REFERENCE_LIMIT;
  const composerUsesEditRoute = imageGenerationRouteForMode({
    mode,
    referenceCount: referenceFiles.length,
    hasCanvasReference: Boolean(selectedCanvasNode?.url)
  }) === 'edits';
  const routeEndpoints = {
    video: currentVideoPlan.endpoint,
    edits: currentEditPlan.endpoint,
    generations: currentGenerationPlan.endpoint
  };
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
      : Math.min(
          IMAGE_REFERENCE_LIMIT,
          (generationConfirmTask.referenceItems || []).filter((item) => item?.file).length
            + (generationConfirmTask.selectedCanvasNodeSnapshot?.url && generationConfirmTask.selectedCanvasNodeSnapshot?.kind !== 'video' && (generationConfirmTask.mode === 'edit' || generationConfirmTask.mode === 'mask') ? 1 : 0)
        )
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
    : generationConfirmTask
      ? `${generationConfirmTask.count}${imageCountSuffix}`
      : '';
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
        ? availableGenerationSlots > 0
          ? t('composer.parallelGenerate', '并行生成')
          : t('composer.queueMore', '加入队列')
        : t('composer.confirmGeneratePrimary', '确认生成');
  const composerFolded = layoutSections.bottomComposer && layoutSections.composerFolded === true;
  const toggleComposerFold = () => updateLayoutSections({
    bottomComposer: true,
    composerFolded: !composerFolded,
    composerParameters: composerFolded ? layoutSections.composerParameters : false
  });
  const foldComposerPanel = () => updateLayoutSections({
    bottomComposer: true,
    composerFolded: true,
    composerParameters: false
  });
  const openComposerPanel = () => updateLayoutSections({
    bottomComposer: true,
    composerFolded: false
  });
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
    window.setTimeout(() => {
      setStatus('idle');
    }, 1200);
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
  const handleComposerReferenceDragOver = (event) => {
    if (!supportedReferenceFiles(event.dataTransfer?.files || event.dataTransfer?.items, composerReferenceLimit).length) return;
    event.preventDefault();
    if (mode === 'video') setVideoDropActive(true);
    else setReferenceDropActive(true);
  };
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
  const singleReferencePreviews = isVideoSingleMode ? videoReferencePreviews : referencePreviews;
  const singleReferenceFiles = isVideoSingleMode ? videoReferenceFiles : referenceFiles;
  const singleReferenceCount = isVideoSingleMode ? videoReferenceFiles.length : referenceFiles.length;
  const singleReferenceLimit = isVideoSingleMode ? 1 : IMAGE_REFERENCE_LIMIT;
  const singleReferenceDropActive = isVideoSingleMode ? videoDropActive : referenceDropActive;
  const singleResultCount = isVideoSingleMode ? videoResults.length : results.length;
  const openWorkflowComposerForNode = (node, nextMode = node?.kind === 'video' ? 'video' : 'image') => {
    if (!node) return;
    setSelectedCanvasNodeId(node.id);
    setMode(nextMode);
    setPrompt(nextMode === 'video'
      ? t('workflow.defaultVideoInstruction', '基于这个关键帧生成连贯镜头，保持人物、场景、光线和构图一致。')
      : '');
    updateLayoutSections({
      bottomComposer: true,
      composerFolded: false,
      composerParameters: false
    });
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
    generationActionDisabled,
    handleGenerateAction,
    optimizingPrompt,
    optimizeCurrentPrompt,
    reversingPrompt,
    referenceFiles,
    selectedCanvasNode,
    handleReversePromptFromReference,
    compareBeforeUrl,
    results,
    openCompareForResult,
    workspaceFlowMode,
    switchWorkflowMode,
    onOpenWorkspace,
    onOpenSettings,
    skipSingleConfirm,
    setSkipSingleConfirm,
    activeGenerationQueueItems,
    clearCompletedQueueTasks,
    t
  });

  const {
    applyCreativeRecipe,
    applyPromptPreset,
    applyWorkflowAnchorsToPrompt,
    prepareWorkflowImageBatch,
    enqueueWorkflowVideoBatch
  } = useDeskTemplateAndCaseSync({
    activeWorkspace,
    selectedCase,
    appendTemplateRequest,
    onAppendTemplateConsumed,
    firstRunRequest,
    onFirstRunRequestConsumed,
    onResolveCase,
    draftRef,
    mode,
    setMode,
    prompt,
    setPrompt,
    model,
    setModel,
    aspect,
    setAspect,
    customSize,
    setCustomSize,
    setQuality,
    setResolutionTier,
    setOutputFormat,
    setModeration,
    setCount,
    videoModel,
    setVideoModel,
    setVideoAspect,
    setVideoDuration,
    setVideoFps,
    setVideoMotion,
    setVideoStyle,
    setVideoQuality,
    setNegativePrompt,
    setSelectedCanvasNodeId,
    selectedCanvasNodeId,
    workspaceFlowMode,
    providerSettings,
    apiKey,
    isAuthenticated,
    modelOptions,
    usesPlatformProvider,
    imageModelOptions,
    syncedVideoModelOptions,
    videoModelOptions,
    currentImageProvider,
    consistencyAnchors,
    setActiveRecipeId,
    setCaseResolving,
    setPromptSuggestion,
    setPreviewImage,
    setVideoResults,
    setVideoTask,
    setStatus,
    setMessage,
    updateLayoutSections,
    buildGenerationTask,
    enqueueGenerationTask,
    enqueueIndependentImageBatch,
    openGenerationConfirm,
    closeCanvasEditor,
    pendingCanvasGenerate,
    setPendingCanvasGenerate,
    pendingCanvasReroll,
    setPendingCanvasReroll,
    pendingSuggestionGenerate,
    setPendingSuggestionGenerate,
    onRequireLogin,
    language,
    t
  });

  return (
    <section className={`creationDesk ${workspaceFlowMode === 'single' ? 'singleFlowMode' : `canvasFlowMode ${workflowCanvasActive ? 'workflowCanvasMode' : 'workflowBoardMode'}`} ${layoutSections.references ? 'referencesOpen' : ''} ${layoutSections.bottomComposer ? 'composerOpen' : ''} ${composerThreadHasContent ? 'composerHasThread' : ''} ${layoutSections.composerParameters === false ? 'composerParamsCollapsed' : ''} paramRailCollapsed ${composerFolded ? 'composerFolded' : ''}`}>
      <GenerationQueueDock
        items={workspaceFlowMode === 'single'
          ? activeGenerationQueueItems.filter((item) => item.status !== 'done')
          : activeGenerationQueueItems}
        t={t}
        formatError={generationErrorMessage}
        onAcknowledge={acknowledgeGenerationTask}
        onCancel={cancelGenerationTask}
        onRetry={retryGenerationTask}
        concurrency={maxConcurrency}
        maxConcurrency={maxConcurrency}
        onConcurrencyChange={handleConcurrencyChange}
        onClearCompleted={clearCompletedQueueTasks}
      />
      <div
        ref={workPreviewRef}
        className={`workPreview infiniteCanvas ${workspaceFlowMode === 'single' ? 'singleGenerationPreview' : workflowCanvasActive ? 'canvasGenerationPreview' : 'workflowBoardPreview'} ${hasPrimaryResult ? 'hasResult' : ''} ${canvasPerformanceMode ? 'performanceMode' : ''}`}
        onPointerDown={workflowCanvasActive ? startCanvasPan : undefined}
        onPointerMove={workflowCanvasActive ? moveCanvasPan : undefined}
        onPointerUp={workflowCanvasActive ? endCanvasPan : undefined}
        onPointerCancel={workflowCanvasActive ? endCanvasPan : undefined}
      >
        <div className="workbenchTopControls">
          <div className="workbenchTopLeft">
            {onOpenMobileRail ? (
              <button type="button" className="mobileMenuButton" onClick={onOpenMobileRail} aria-label={t('topbar.menu', '导航菜单')}>
                <Menu size={18} />
              </button>
            ) : null}
            <WorkflowModeSwitch
              activeMode={workspaceFlowMode}
              onChange={switchWorkflowMode}
              t={t}
            />
            {workspaceFlowMode === 'canvas' ? (
              <WorkflowViewSwitch activeView={workflowView} onChange={switchWorkflowView} t={t} />
            ) : (
              <WorkbenchModeSwitch
                activeWorkspace={activeWorkspace === 'video' ? 'video' : 'image'}
                onChange={switchWorkbenchMode}
                t={t}
              />
            )}
          </div>
          <div className="workbenchTopRight">
            <button type="button" className="workbenchTopUtilityBtn" onClick={() => setCommandPaletteOpen(true)} title="Ctrl/Cmd + K">
              <Command size={14} />
              <span>{t('commandPalette.button', '命令')}</span>
            </button>
            <button type="button" className="workbenchTopUtilityBtn" onClick={onOpenSettings}>
              <KeyRound size={14} />
              <span>{t('settings.title', '设置')}</span>
            </button>
          </div>
        </div>
        {workspaceFlowMode === 'canvas' ? (
          <DeskCanvasStage
            workflowCanvasActive={workflowCanvasActive}
            t={t}
            canvasPlaneProps={{
              canvasView, canvasNodes, selectedCanvasNode, setCanvasZoom, resetCanvasView,
              frameCanvasNodes, renderedCanvasEdges, canvasLinkPreview, selectedCanvasNodeId,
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
            }}
            storyboardProps={{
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
            }}
          />
        ) : (
          <StudioErrorBoundary scope="panel" t={t}>
            <SingleGenerationWorkspace
              t={t}
            prompt={prompt}
            setPrompt={setPrompt}
            handleComposerPromptPaste={handleComposerPromptPaste}
            handleSinglePromptKeyDown={handleSinglePromptKeyDown}
            isVideoSingleMode={isVideoSingleMode}
            singleReferenceCount={singleReferenceCount}
            singleReferenceLimit={singleReferenceLimit}
            selectedCanvasNode={selectedCanvasNode}
            handleReversePromptFromReference={handleReversePromptFromReference}
            reversingPrompt={reversingPrompt}
            detectedPngMeta={detectedPngMeta}
            applyDetectedPngMeta={applyDetectedPngMeta}
            setDetectedPngMeta={setDetectedPngMeta}
            singleReferenceDropActive={singleReferenceDropActive}
            setVideoDropActive={setVideoDropActive}
            setReferenceDropActive={setReferenceDropActive}
            appendVideoReferenceImage={appendVideoReferenceImage}
            appendReferenceImages={appendReferenceImages}
            videoReferencePasteFiles={videoReferencePasteFiles}
            referencePasteFiles={referencePasteFiles}
            singleReferencePreviews={singleReferencePreviews}
            selectedLibraryReferenceThumb={selectedLibraryReferenceThumb}
            selectedLibraryReferenceFull={selectedLibraryReferenceFull}
            selectedLibraryReferenceFallback={selectedLibraryReferenceFallback}
            selectedLibraryReferenceTitle={selectedLibraryReferenceTitle}
            selectedCase={selectedCase}
            singleReferenceFiles={singleReferenceFiles}
            removeVideoReferenceImage={removeVideoReferenceImage}
            removeReferenceImage={removeReferenceImage}
            setPreviewImage={setPreviewImage}
            providerProfiles={providerProfiles}
            activeProviderProfileId={activeProviderProfileId}
            onSelectProvider={onSelectProvider}
            onOpenSettings={onOpenSettings}
            providerSettings={providerSettings}
            apiKey={apiKey}
            hasVideoModels={hasVideoModels}
            videoModel={videoModel}
            setVideoModel={setVideoModel}
            videoModelOptions={videoModelOptions}
            model={model}
            setModel={setModel}
            imageModelOptions={imageModelOptions}
            videoAspect={videoAspect}
            setVideoAspect={setVideoAspect}
            videoDuration={videoDuration}
            setVideoDuration={setVideoDuration}
            videoFps={videoFps}
            setVideoFps={setVideoFps}
            videoMotion={videoMotion}
            setVideoMotion={setVideoMotion}
            videoMotionLabel={videoMotionLabel}
            videoStyle={videoStyle}
            setVideoStyle={setVideoStyle}
            videoStyleLabel={videoStyleLabel}
            videoQuality={videoQuality}
            setVideoQuality={setVideoQuality}
            aspect={aspect}
            setAspect={setAspect}
            aspectLabel={aspectLabel}
            imageAspectOptions={imageAspectOptions}
            setCustomSize={setCustomSize}
            customSize={customSize}
            customSizeOptions={customSizeOptions}
            customSizeLabel={customSizeLabel}
            quality={quality}
            setQuality={setQuality}
            imageQualityOptions={imageQualityOptions}
            qualityLabel={qualityLabel}
            resolutionTier={resolutionTier}
            setResolutionTier={setResolutionTier}
            imageResolutionTierOptions={imageResolutionTierOptions}
            resolutionTierLabel={resolutionTierLabel}
            imageCountRange={imageCountRange}
            countValue={countValue}
            setCount={setCount}
            currentImageProvider={currentImageProvider}
            singleAdvancedOpen={singleAdvancedOpen}
            setSingleAdvancedOpen={setSingleAdvancedOpen}
            outputFormat={outputFormat}
            setOutputFormat={setOutputFormat}
            imageOutputFormatOptions={imageOutputFormatOptions}
            moderation={moderation}
            setModeration={setModeration}
            moderationLabel={moderationLabel}
            optimizeCurrentPrompt={optimizeCurrentPrompt}
            optimizingPrompt={optimizingPrompt}
            handleGenerateAction={handleGenerateAction}
            generationActionClass={generationActionClass}
            generationActionDisabled={generationActionDisabled}
            generationActionIcon={generationActionIcon}
            generationActionLabel={generationActionLabel}
            isGenerating={isGenerating}
            message={message}
            timing={timing}
            progress={progress}
            status={status}
            stopGeneration={stopGeneration}
            hasPrimaryResult={hasPrimaryResult}
            singleResultCount={singleResultCount}
            videoResults={videoResults}
            currentDownloadMeta={currentDownloadMeta}
            setPreviewVideo={setPreviewVideo}
            handleShareResult={handleShareResult}
            results={results}
            compareBeforeUrl={compareBeforeUrl}
            openCompareForResult={openCompareForResult}
            handleExtendResultToCanvas={handleExtendResultToCanvas}
            />
          </StudioErrorBoundary>
        )}
      </div>
      {workspaceFlowMode === 'canvas' ? (
        <DeskCanvasPanels
          t={t}
          rightContextProps={{
            layoutSections, toggleLayoutSection, mode, referenceFiles, videoReferenceFiles,
            referenceSideCount, referenceSideLimit, sidePromptText, sidePromptSource,
            maskEditorRef, maskSourceFile, maskSourcePreview, setReferenceItems, maskExportUrl,
            setMaskExportUrl, setStatus, setMessage, clearReferenceImages, handleMaskExportReady,
            selectedCanvasNode, generateMaskFromPanel, status, videoDropActive, setVideoDropActive,
            appendVideoReferenceImage, videoReferencePasteFiles, videoReferencePreviews,
            setPreviewImage, videoModel, model, prompt, removeVideoReferenceImage,
            referencePreviews, selectedLibraryReferenceThumb, selectedLibraryReferenceFull,
            selectedLibraryReferenceFallback, selectedLibraryReferenceTitle, selectedCase,
            referenceDropActive, setReferenceDropActive, appendReferenceImages, referencePasteFiles,
            referenceItems, updateReferenceRole, moveReferenceImage, removeReferenceImage,
            copySidePrompt, promptSuggestion, replaceSuggestion, useSuggestionForGenerate
          }}
          parameterDrawerProps={{
            activeWorkspace, availableDeskModes, mode, setMode, deskModeLabel, selectedCase,
            categoryLabel, visiblePromptPresets, applyPromptPreset, caseResolving, activeRecipeId,
            applyCreativeRecipe, layoutSections, toggleLayoutSection, referenceFiles,
            videoReferenceFiles, composerRouteLabel, hasVideoModels, videoModel, setVideoModel,
            videoModelOptions, videoDuration, setVideoDuration, videoAspect, setVideoAspect,
            videoFps, setVideoFps, videoSize, videoMotion, setVideoMotion, videoMotionLabel,
            videoStyle, setVideoStyle, videoStyleLabel, videoQuality, setVideoQuality,
            negativePrompt, setNegativePrompt, model, setModel, imageModelOptions, countValue,
            setCount, imageCountRange, currentImageProvider, aspect, setAspect,
            imageAspectOptions, aspectLabel, setCustomSize, customSize, customSizeOptions,
            customSizeLabel, quality, setQuality, imageQualityOptions, qualityLabel,
            resolutionTier, setResolutionTier, imageResolutionTierOptions, resolutionTierLabel,
            outputFormat, setOutputFormat, imageOutputFormatOptions, moderation, setModeration,
            moderationLabel, size, usesPlatformProvider, modelsStatus, activeVideoModelInfo,
            activeModelInfo, videoTask, usageSummary, optimizeCurrentPrompt, optimizingPrompt,
            handleGenerateAction, generationActionClass, generationActionDisabled,
            generationActionIcon, generationActionLabel, progress, status, timing, message,
            isGenerating, stopGeneration
          }}
          composerSectionProps={{
            workspaceFlowMode, activeWorkspace, layoutSections, toggleLayoutSection,
            updateLayoutSections, composerFolded, foldComposerPanel, toggleComposerFold,
            openComposerPanel, composerRouteLabel, composerThreadHasContent,
            composerGenerationVisible, selectedCanvasNode, composerThreadRef, assistantMessages,
            setPrompt, mode, setMode, model, setModel, videoModel, setVideoModel, prompt,
            hasPrimaryResult, videoResults, results, currentDownloadMeta, setPreviewVideo,
            setPreviewImage, handleShareResult, outputFormat, isGenerating, countValue, setCount,
            currentImageProvider, compareBeforeUrl, openCompareForResult,
            handleExtendResultToCanvas, progress, status, message, timing, stopGeneration,
            openRegenerateDialog, composerNow, optimizingPrompt, caseResolving,
            generationActionClass, generationActionDisabled, compactGenerationActionIcon,
            generationActionLabel, referenceDropActive, videoDropActive, sendAssistantMessage,
            handleComposerReferenceDragEnter, handleComposerReferenceDragLeave,
            handleComposerReferenceDragOver, handleComposerReferenceDrop,
            handleComposerPromptFocus, handleGenerateAction, handleComposerPromptKeyDown,
            handleComposerPromptPaste, composerPromptPlaceholder, aspect, setAspect, aspectLabel,
            deskModeLabel, availableDeskModes, hasVideoModels, imageAspectOptions, imageCountRange,
            imageCountSuffix, imageModelOptions, imageQualityOptions, imageResolutionTierOptions,
            providerProfiles, activeProviderProfileId, onSelectProvider, quality, setQuality,
            qualityLabel, resolutionTier, setResolutionTier, resolutionTierLabel, setCustomSize,
            videoAspect, setVideoAspect, videoDuration, setVideoDuration, videoModelOptions
          }}
        />
      ) : null}
      <StudioDeskOverlays
        regenerateDialogOpen={regenerateDialogOpen}
        setRegenerateDialogOpen={setRegenerateDialogOpen}
        generationConfirmOpen={generationConfirmOpen}
        generationConfirmTask={generationConfirmTask}
        commandPaletteOpen={commandPaletteOpen}
        setCommandPaletteOpen={setCommandPaletteOpen}
        paletteCommands={paletteCommands}
        compareState={compareState}
        setCompareState={setCompareState}
        previewImage={previewImage}
        setPreviewImage={setPreviewImage}
        previewVideo={previewVideo}
        setPreviewVideo={setPreviewVideo}
        outputFormat={outputFormat}
        currentDownloadMeta={currentDownloadMeta}
        handleShareResult={handleShareResult}
        t={t}
        regenerateProps={{
          mode,
          prompt,
          progress,
          status,
          message,
          isGenerating,
          imageAspectOptions,
          imageCountRange,
          imageModelOptions,
          imageQualityOptions,
          imageResolutionTierOptions,
          aspect,
          aspectLabel,
          countValue,
          model,
          onAspectChange: setAspect,
          onCountChange: (value) => setCount(clampCountForProvider(value, currentImageProvider, normalizeCount)),
          onConfirm: confirmRegenerate,
          onModelChange: setModel,
          onOpenBottomParams: openBottomParamShelf,
          onQualityChange: setQuality,
          onResolutionTierChange: setResolutionTier,
          quality,
          qualityLabel,
          resolutionTier,
          resolutionTierLabel,
          videoAspect,
          videoAspectOptions: VIDEO_ASPECT_OPTIONS,
          videoDuration,
          videoDurations: VIDEO_DURATIONS,
          videoModel,
          videoModelOptions,
          onVideoAspectChange: setVideoAspect,
          onVideoDurationChange: setVideoDuration,
          onVideoModelChange: setVideoModel
        }}
        generationConfirmProps={{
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
        }}
      />
    </section>
  );
}
