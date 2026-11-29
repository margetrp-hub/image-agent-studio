import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Command, KeyRound, Menu, Redo2, Sparkles } from 'lucide-react';
import {
  getImageUrls,
  getVideoUrls,
  loadSession,
  STUDIO_STANDALONE,
  STUDIO_GATEWAY_PROXY
} from '../../aiGatewayClient';
import {
  categoryLabel,
  collectStateBlobUrls,
  connectionReady,
  imageMimeExtension,
  imageUrlToFile,
  providerSetupMessage,
  readFileAsDataUrl,
  revokeBlobUrls
} from '../util/studioHelpers.js';
import { SingleGenerationWorkspace } from './SingleGenerationWorkspace.jsx';
import { StudioDeskOverlays } from './StudioModalHost.jsx';
import { WorkbenchModeSwitch, WorkflowModeSwitch, WorkflowViewSwitch } from './workbenchSwitches.jsx';
import { RightContextPanel } from './RightContextPanel.jsx';
import { DeskParameterDrawer } from './DeskParameterDrawer.jsx';
import { CanvasPlane } from './CanvasPlane.jsx';
import { buildDeskPaletteCommands } from './deskCommands.js';
import { BottomComposerPanel } from './bottomComposerPanel.jsx';
import { ComposerPromptRow } from './composerPromptRow.jsx';
import { ComposerParamShelf } from './composerParamShelf.jsx';
import { ComposerThread } from './composerThread.jsx';
import { GenerationQueueDock } from './generationQueue.jsx';
import { ResultGrid, VideoResultGrid } from './resultDisplay.jsx';
import { deriveSessionStateFromSnapshot, notifySessionSnapshotChange } from '../state/sessionApply.js';
import {
  clampCountForProvider,
  getImageProvider,
  providerAspectOptions,
  providerCountRange,
  providerCustomSizeOptions,
  providerParameterList
} from '../providers/index.js';
import { resolveProviderAdapter } from '../providers/adapters.js';
import { assetPath, displayResultUrl, enqueueProtectedImageTask } from '../util/assets.js';
import { ComposerLiveStatus, progressText } from './generationStatus.jsx';
import { providerLabel, usesGatewayAccount } from '../util/providerSettings.js';
import { templatePreviewImage, templateReferenceFullImage, templateReferenceThumb, templateThumbnail } from '../util/templates.js';
import { useCanvasNodes } from '../hooks/useCanvasNodes.js';
import { useCanvasView } from '../hooks/useCanvasView.js';
import { useCanvasInteraction } from '../hooks/useCanvasInteraction.js';
import { useGenerationQueue } from '../hooks/useGenerationQueue.js';
import { extractPngMetadata } from '../util/pngMetadata.js';
import { buildGenerationTask as buildGenerationTaskPure, generationFilesForJob as generationFilesForJobPure, waitForServerJob as waitForServerJobPure } from '../generation/taskBuilder.js';
import { platformModelSupports, platformPriceLabel } from '../providers/platformCatalog.js';
import { buildCanvasContinuationPlan, composeCanvasContinuationPrompt } from '../generation/promptComposition.js';
import { resolveProviderRequest } from '../generation/modelSync.js';
import { modelBillingLabel, modelBillingUnitLabel, payloadUsageSummary } from '../util/billing.js';
import {
  buildQueuedImageTaskFingerprint,
  buildServerImageGenerationJobPayload,
  buildServerVideoGenerationJobPayload,
  endpointForGenerationTask,
  imageGenerationRouteForMode
} from '../generation/executor.js';
import { canvasEdgeLineageClass, canvasFitViewForNodes, canvasViewForNodes, nodeHeight, nodeWidth } from '../util/canvasGeometry.js';
import {
  CANVAS_DRAG_CLICK_TOLERANCE,
  CANVAS_NODE_HEIGHT,
  CANVAS_NODE_HORIZONTAL_GAP,
  CANVAS_NODE_MAX_HEIGHT,
  CANVAS_NODE_MAX_WIDTH,
  CANVAS_NODE_MIN_HEIGHT,
  CANVAS_NODE_MIN_WIDTH,
  CANVAS_NODE_VERTICAL_GAP,
  CANVAS_NODE_WIDTH,
  CANVAS_PERFORMANCE_EDGE_THRESHOLD,
  CANVAS_PERFORMANCE_NODE_THRESHOLD,
  CANVAS_PLANE_HEIGHT,
  CANVAS_PLANE_WIDTH,
  CANVAS_PROTECTED_ASSET_RESOLVE_LIMIT,
  CANVAS_VIRTUALIZATION_MARGIN
} from '../util/canvasConstants.js';
import {
  buildStudioDownloadFilename,
  downloadMetaFromHistoryItem,
  OUTPUT_FORMAT_LABELS,
  RESOLUTION_TIER_LABELS,
  resultExtension,
  resultVideoExtension
} from '../util/resultFiles.js';
import { buildCommunityInspirationDraft, prepareCommunityInspirationDraft, prepareShareImage } from '../util/share.js';
import { PROMPT_MAX_LENGTH } from '../util/promptLimits.js';
import { historyResultItems } from '../util/historyView.js';
import {
  CURRENT_PROJECT_QUEUE_STATUSES,
  GENERATION_CONCURRENCY,
  GENERATION_QUEUE_LIMIT,
  GENERATION_STALL_NOTICE_MS,
  GENERATION_TIMEOUT_MS,
  activeGenerationQueueCount,
  appendGenerationQueueTask,
  createGenerationTaskId,
  findDuplicateActiveGenerationTask,
  firstQueuedGenerationTask,
  generationErrorMessage,
  hasRestorableLocalQueueTask,
  isActiveServerJobStatus,
  isFinalServerJobStatus,
  isVisibleServerJob,
  markRemoteGenerationJobTask,
  removeGenerationQueueItem,
  replaceGenerationQueueItem,
  restorableRemoteJobIds,
  retryGenerationQueueTask,
  queueStatusFromServerJob,
  serverJobMessage,
  serverJobProgress,
  serverJobTimingPatch,
  upsertRemoteGenerationJobTask
} from '../util/generationJobs.js';
import { compact, storedResultUrls, textSignature, wantsPromptRewrite } from '../util/formatters.js';
import { parseAssistantReply, parseOptimizedPrompt } from '../util/assistantReply.js';
import { CREATIVE_RECIPE_PREFIX, stripCreativeRecipePrompt } from '../util/recipes.js';
import { clearDraft, loadDraft, saveDraft } from '../storage/draftStorage.js';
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
  sizeFromAspect,
  withReferenceRoleHint,
  withResolutionHint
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
import { IMAGE_REFERENCE_LIMIT, createReferenceItem, filePreviewUrl, supportedReferenceFiles } from '../util/reference.js';
import { fileToDataUrl } from '../util/mask.js';
import { hasMeaningfulSessionContent } from '../util/sessionPredicates.js';
import { createHistoryClient } from '../runtime/clients.js';
import { useSessionAutosave } from '../hooks/useSessionAutosave.js';
import {
  DESK_MODES,
  IMAGE_MODELS,
  PROMPT_PRESETS,
  VIDEO_MODELS,
  buildCanvasNodeFromHistoryItem,
  hasRestorableServerGeneration,
  loadActiveCurrentSession,
  loadCurrentSession,
  prepareCurrentSessionForServer,
  saveCurrentSession,
  serializeAssistantMessage,
  serializeGenerationQueueItem,
  serializePromptSuggestion,
  sessionSnapshotComparePayload
} from '../runtime/studioShared.js';

const WorkflowStoryboard = React.lazy(() => import('./workflowStoryboard.jsx').then((module) => ({
  default: module.WorkflowStoryboard
})));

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
  const handledFirstRunRequestRef = useRef('');
  const batchTaskResultsRef = useRef(new Map());
  const resolvingCaseRef = useRef({ id: 0 });
  const appliedCasePromptRef = useRef({ key: '', prompt: '' });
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
  const [pendingFirstRunRequest, setPendingFirstRunRequest] = useState(null);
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
      ? '检测到服务端仍有生成任务，正在继续同步状态；刷新页面不会丢失队列。'
      : restoredPendingReview
      ? '页面刷新前有生成请求正在进行，已保留收到的预览/画布。上游可能仍已扣费，请先检查结果或等待，不要立刻重复提交。'
      : '页面刷新前有生成请求正在进行，但本页已断开监听。上游可能仍已扣费，请先到历史图库或服务端确认，再决定是否重试。'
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
  const [copied, setCopied] = useState(false);
  const [promptInstruction, setPromptInstruction] = useState('');
  const [promptSuggestion, setPromptSuggestion] = useState(() => serializePromptSuggestion(restoredSession?.promptSuggestion));
  const [assistantMessages, setAssistantMessages] = useState(() => (
    Array.isArray(restoredSession?.assistantMessages)
      ? restoredSession.assistantMessages.map(serializeAssistantMessage).filter(Boolean).slice(-24)
      : []
  ));
  const [activeRecipeId, setActiveRecipeId] = useState('');
  const [composerInspirationOpen, setComposerInspirationOpen] = useState(false);
  const [optimizingPrompt, setOptimizingPrompt] = useState(false);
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
  const [reversingPrompt, setReversingPrompt] = useState(false);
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
    if (workspaceFlowMode !== 'single') return;
    import('../../styles/studio.single-flow.css');
  }, [workspaceFlowMode]);

  useEffect(() => {
    const requestId = String(firstRunRequest?.id || '');
    if (!requestId || handledFirstRunRequestRef.current === requestId) return;
    setPendingFirstRunRequest(firstRunRequest.generate === false ? null : firstRunRequest);
    setMode(firstRunRequest.mode || 'image');
    setPrompt(firstRunRequest.prompt || '');
    setModel(firstRunRequest.model || providerSettings.imageGenerationModel || IMAGE_MODELS[0]);
    if (firstRunRequest.mode === 'video') setVideoModel(firstRunRequest.model);
    setCount(1);
    setSelectedCanvasNodeId('');
    updateLayoutSections({
      flowMode: 'single',
      bottomComposer: true,
      composerFolded: false,
      composerParameters: false
    });
    if (firstRunRequest.generate === false) {
      handledFirstRunRequestRef.current = requestId;
      onFirstRunRequestConsumed?.(requestId);
    }
  }, [firstRunRequest?.id]);

  useEffect(() => {
    const requestId = String(pendingFirstRunRequest?.id || '');
    if (!requestId || handledFirstRunRequestRef.current === requestId) return;
    if (workspaceFlowMode !== 'single' || mode !== 'image') return;
    if (prompt !== pendingFirstRunRequest.prompt || model !== pendingFirstRunRequest.model) return;
    if (!connectionReady(providerSettings, apiKey, isAuthenticated)) return;
    handledFirstRunRequestRef.current = requestId;
    const task = buildGenerationTask({
      mode: 'image',
      prompt: pendingFirstRunRequest.prompt,
      rawPrompt: pendingFirstRunRequest.prompt,
      model: pendingFirstRunRequest.model,
      count: 1,
      referenceItems: [],
      selectedCanvasNodeId: ''
    });
    setPendingFirstRunRequest(null);
    onFirstRunRequestConsumed?.(requestId);
    enqueueIndependentImageBatch(task);
  }, [
    pendingFirstRunRequest?.id,
    workspaceFlowMode,
    mode,
    prompt,
    model,
    providerSettings.providerProfileId,
    providerSettings.manualGatewayBaseUrl,
    providerSettings.manualApiKey,
    apiKey?.key,
    isAuthenticated
  ]);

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
    .map((item) => ({ ...item, billingOperation: mode === 'edit' || mode === 'mask' ? 'edit' : 'image', label: `${item.name || item.id} · ${platformPriceLabel(item, mode === 'edit' || mode === 'mask' ? 'edit' : 'image')}` })) : [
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
    .map((item) => ({ ...item, billingOperation: 'video', label: `${item.name || item.id} · ${platformPriceLabel(item, 'video')}` })) : videoModel && !syncedVideoModelOptions.some((item) => item.id === videoModel)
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
      hasRestorableServerGeneration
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
    setCanvasNodes(next.canvasNodes);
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

  const sessionAutosave = useSessionAutosave((pending, publish) => {
    const snapshot = saveCurrentSession(pending);
    if (currentSessionRef.current === pending) currentSessionRef.current = snapshot;
    if (publish) notifySessionSnapshotChange(snapshot, {
      encodePayload: sessionSnapshotComparePayload,
      lastEncodedRef: lastSessionSnapshotPayloadRef,
      onSessionSnapshot
    });
  });

  function commitCurrentSessionPatch(patch) {
    // Generation transitions must be durable immediately, ahead of autosave.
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
    if (localUpdated && localUpdated > remoteUpdated && hasMeaningfulSessionContent(localSession)) return;
    appliedRemoteSessionRef.current = remoteSessionMarker;
    currentSessionRef.current = remoteSession;
    applySessionSnapshot(remoteSession);
  }, [remoteSession]);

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
      const persistedUrl = String(node?.persistedUrl || '');
      if (url.startsWith('/studio-api/history/') || url.startsWith('/studio-api/generation-jobs/')) return url;
      return '';
    };
    if (canvasPerformanceMode) return;
    const protectedNodes = canvasNodes
      .map((node) => ({ node, assetUrl: protectedAssetUrl(node) }))
      .filter((item) => item.assetUrl)
      .slice(0, CANVAS_PROTECTED_ASSET_RESOLVE_LIMIT);
    if (!protectedNodes.length || !isAuthenticated) return;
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

  function focusCanvasOnNodes(nodes = canvasNodes, preferredId = selectedCanvasNodeId) {
    focusCanvasOnNodesBase(nodes, preferredId);
  }


  function appendCanvasNodes(urls, { kind = 'image', parentId = '', promptText = '', title = '生成结果', downloadMeta, replaceBatchId = '', persistedUrls = [], workflow = null } = {}) {
    if (!urls.length) return;
    const activeDownloadMeta = downloadMeta || resultBatchMeta;
    setCanvasNodes((current) => {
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
      setSelectedCanvasNodeId(nextNodes[0]?.id || '');
      const nextCanvasNodes = [...retained, ...nextNodes];
      canvasNodesRef.current = nextCanvasNodes;
      commitCurrentSessionPatch({
        canvasNodes: nextCanvasNodes,
        selectedCanvasNodeId: nextNodes[0]?.id || selectedCanvasNodeId,
        generationQueue: generationQueueRef.current
      });
      return nextCanvasNodes;
    });
  }

  async function attachServerJobResult(historyClient, job, { silent = false } = {}) {
    const persistedUrls = Array.isArray(job?.resultUrls) ? job.resultUrls.filter(Boolean) : [];
    if (!job?.id || !persistedUrls.length || recoveredJobIdsRef.current.has(job.id)) return false;
    const currentNodes = Array.isArray(canvasNodesRef.current) ? canvasNodesRef.current : [];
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
    appendCanvasNodes(displayUrls, {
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
      title: '生成结果',
      replaceBatchId: job.id,
      persistedUrls
    });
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

  function syncRemoteGenerationJob(job) {
    if (!job?.id) return;
    if (job.sessionId && job.sessionId !== sessionId) return;
    commitGenerationQueue(upsertRemoteGenerationJobTask(generationQueueRef.current, job, {
      defaultModel: IMAGE_MODELS[0],
      fallbackSummary: '服务端任务'
    }));
  }

  function clearRemoteGenerationJob(jobId, status = 'done') {
    if (!jobId) return;
    commitGenerationQueue(markRemoteGenerationJobTask(generationQueueRef.current, jobId, status));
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

  async function selectedCanvasReferenceFiles(node = selectedCanvasNode) {
    if (!node || node.kind === 'video' || !node.url) return [];
    try {
      const file = await imageUrlToFile(node.url, `canvas-${node.canvasIndex || 1}.png`);
      return [file];
    } catch (error) {
      throw new Error('选中的画布图片无法作为参考图读取，请重新选择图片节点或从历史图库里打开。');
    }
  }

  async function copyCanvasNodePrompt(node) {
    const text = node?.prompt?.trim();
    if (!text) return;
    await navigator.clipboard.writeText(text);
    setStatus('success');
    setMessage(t('statusMessages.nodePromptCopied', '#{index} 的提示词已复制。', { index: node.canvasIndex || '' }));
    window.setTimeout(() => setStatus('idle'), 1200);
  }

  async function setCanvasNodeAsReference(node) {
    if (!node || node.kind === 'video' || !node.url) return;
    try {
      const file = await imageUrlToFile(node.url, `canvas-${node.canvasIndex || 1}.png`);
      setReferenceItems([createReferenceItem(file, 'identity')]);
      setSelectedCanvasNodeId(node.id);
      setMode('edit');
      updateLayoutSections({ references: true, bottomComposer: true });
      setStatus('success');
      setMessage(t('statusMessages.nodeReferenceSet', '#{index} 已设为本轮参考图。', { index: node.canvasIndex || '' }));
      window.setTimeout(() => setStatus('idle'), 1200);
    } catch (error) {
      setStatus('error');
      setMessage(error?.message || t('statusMessages.nodeReferenceFailed', '这张图暂时无法设为参考图。'));
    }
  }

  function previewCanvasNode(node) {
    if (!node?.url) return;
    if (node.kind === 'video') {
      setPreviewVideo({
        url: node.url,
        index: Math.max(0, (node.canvasIndex || 1) - 1),
        downloadMeta: node.downloadMeta || null
      });
      return;
    }
    setPreviewImage({
      url: node.url,
      index: Math.max(0, (node.canvasIndex || 1) - 1),
      downloadMeta: node.downloadMeta || null
    });
  }

  function deleteCanvasNode(node) {
    if (!node?.id) return;
    const deletedIds = new Set([node.id]);
      setCanvasNodes((current) => {
        let changed = true;
        while (changed) {
        changed = false;
        for (const item of current) {
          if (!deletedIds.has(item.id) && deletedIds.has(item.parentId)) {
            deletedIds.add(item.id);
            changed = true;
          }
        }
      }
      return current.filter((item) => !deletedIds.has(item.id));
    });
    setCanvasCustomLinks((current) => current.filter((link) => !deletedIds.has(link.fromId) && !deletedIds.has(link.toId)));
    setCanvasLinkDraft((current) => current && deletedIds.has(current.fromId) ? null : current);
    if (deletedIds.has(selectedCanvasNodeId)) setSelectedCanvasNodeId('');
    if (deletedIds.has(canvasEditorNodeId)) closeCanvasEditor();
    setStatus('success');
    setMessage(t('statusMessages.nodeDeleted', '#{index} 已从当前画布移除。', { index: node.canvasIndex || '' }));
    window.setTimeout(() => setStatus('idle'), 1200);
  }

  function openCanvasEditor(node, nextMode = 'image') {
    if (!node) return;
    setSelectedCanvasNodeId(node.id);
    setCanvasEditorNodeId(node.id);
    setCanvasEditorMode(nextMode);
    setCanvasEditorPrompt('');
    setMode(nextMode);
    updateLayoutSections({
      bottomComposer: false,
      references: nextMode === 'mask'
    });
    setStatus('idle');
    setMessage('');
  }

  function closeCanvasEditor() {
    setCanvasEditorNodeId('');
    setCanvasEditorPrompt('');
  }

  function generateFromCanvasEditor(node, modeOverride = canvasEditorMode) {
    if (!node) return;
    const nextPrompt = canvasEditorPrompt.trim();
    const normalizedMode = modeOverride === 'video' ? 'video' : modeOverride === 'mask' ? 'mask' : modeOverride === 'edit' ? 'edit' : 'image';
    const continuationPlan = normalizedMode === 'image' || normalizedMode === 'video'
      ? buildCanvasContinuationPlan(node, nextPrompt, { mode: normalizedMode })
      : null;
    const generationPrompt = continuationPlan
      ? continuationPlan.generationPrompt
      : nextPrompt;
    setSelectedCanvasNodeId(node.id);
    setMode(normalizedMode);
    if (normalizedMode === 'mask') {
      updateLayoutSections({ references: true, bottomComposer: false });
      setPrompt(generationPrompt);
      if (!maskEditorRef.current?.exportMask?.()) {
        setStatus('idle');
        setMessage(t('statusMessages.maskPaintRequired', '先在 Mask 面板涂抹需要重绘的区域，再回到这张图点生成。'));
        return;
      }
    }
    setPrompt(generationPrompt);
    setPendingCanvasGenerate({
      nodeId: node.id,
      mode: normalizedMode,
      prompt: generationPrompt,
      rawPrompt: nextPrompt,
      workflow: continuationPlan?.workflow || null,
      referenceItems: [],
      referencesOpen: normalizedMode !== 'image',
      selectedCanvasNodeSnapshot: { ...node },
      requestId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    });
  }

  // Node-level quick reroll: re-run a node's own prompt to get a fresh variant,
  // optionally at a different aspect. Unlike generateFromCanvasEditor this adds
  // no new lineage step (empty instruction inherits the node's prompt as-is);
  // it just produces another take. Aspect changes go through setAspect first,
  // so we stage the request and let a pending-effect fire the confirm once the
  // size params have actually synced — mirroring the pendingCanvasGenerate flow.
  function rerollCanvasNode(node, { aspect: nextAspect } = {}) {
    if (!node || node.kind === 'video') return;
    const plan = buildCanvasContinuationPlan(node, '', { mode: 'image' });
    const generationPrompt = plan.generationPrompt || node.generationPrompt || node.prompt || '';
    if (!generationPrompt) {
      setStatus('error');
      setMessage(t('statusMessages.rerollNoPrompt', '这张图没有可复用的提示词，无法重出。'));
      window.setTimeout(() => setStatus('idle'), 1600);
      return;
    }
    const resolvedAspect = nextAspect
      ? normalizeAspect(nextAspect, sizeFromAspect(nextAspect, customSize))
      : aspect;
    const resolvedSize = sizeFromAspect(resolvedAspect, customSize);
    closeCanvasEditor();
    setSelectedCanvasNodeId(node.id);
    setMode('image');
    if (nextAspect && resolvedAspect !== 'custom') {
      setAspect(resolvedAspect);
      setCustomSize(resolvedSize);
    }
    setPrompt(generationPrompt);
    setPendingCanvasReroll({
      nodeId: node.id,
      prompt: generationPrompt,
      rawPrompt: '',
      workflow: plan.workflow || node.workflow || null,
      aspect: resolvedAspect,
      size: resolvedSize,
      selectedCanvasNodeSnapshot: { ...node },
      requestId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    });
  }

  function generateMaskFromPanel() {
    if (!selectedCanvasNode) {
      setStatus('error');
      setMessage(t('statusMessages.maskSelectNode', '请先选中一张画布图片，再用 Mask 继续生成。'));
      return;
    }
    setCanvasEditorMode('mask');
    setCanvasEditorNodeId(selectedCanvasNode.id);
    generateFromCanvasEditor(selectedCanvasNode, 'mask');
  }

  function changeCanvasEditorMode(nextMode) {
    setCanvasEditorMode(nextMode);
    setMode(nextMode);
    updateLayoutSections({
      references: nextMode === 'mask',
      bottomComposer: false
    });
    setStatus('idle');
    setMessage('');
  }

  function selectCanvasNode(node) {
    setSelectedCanvasNodeId(node.id);
    setCanvasEditorNodeId(node.id);
    setCanvasEditorMode('image');
    setCanvasEditorPrompt('');
    const nextPrompt = node.prompt ? `继续优化 #${node.canvasIndex || ''}：` : '';
    setPrompt(nextPrompt);
    updateLayoutSections({ bottomComposer: true });
    setMode((current) => current === 'video' ? 'video' : 'image');
    setStatus('idle');
    setMessage('');
  }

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

  function casePromptKey(item) {
    if (!item) return '';
    return `${item.kind || 'case'}:${item.id ?? item.title ?? item.promptPreview ?? ''}`;
  }

  function applySelectedCasePrompt(item, nextPrompt) {
    const key = casePromptKey(item);
    const value = nextPrompt || '';
    appliedCasePromptRef.current = { key, prompt: value };
  }

  useEffect(() => {
    if (activeWorkspace === 'video') {
      setMode('video');
      return;
    }
    if (mode === 'video') setMode('image');
  }, [activeWorkspace]);

  useEffect(() => {
    if (!selectedCase) return;
    if (selectedCase.kind === 'video-inspiration') {
      setMode('video');
      setVideoAspect(normalizeVideoAspect(selectedCase.videoAspect || selectedCase.videoAspectRatio));
      setVideoDuration(normalizeVideoDuration(selectedCase.videoDuration || selectedCase.duration));
      setVideoFps(normalizeVideoFps(selectedCase.videoFps || selectedCase.fps));
      setVideoMotion(normalizeVideoMotion(selectedCase.videoMotion));
      setVideoStyle(normalizeVideoStyle(selectedCase.videoStyle));
      setVideoQuality(normalizeVideoQuality(selectedCase.videoQuality));
      setPromptSuggestion(null);
      setPreviewImage(null);
      setVideoResults([]);
      setVideoTask(null);
      if (!selectedCase.prompt && selectedCase.id && onResolveCase) {
        const requestId = resolvingCaseRef.current.id + 1;
        resolvingCaseRef.current = { id: requestId };
        setCaseResolving(true);
        applySelectedCasePrompt(selectedCase, '');
        setNegativePrompt('');
        onResolveCase(selectedCase)
          .then((resolvedCase) => {
            if (resolvingCaseRef.current.id !== requestId || !resolvedCase) return;
            applySelectedCasePrompt(selectedCase, resolvedCase.prompt || '');
            setNegativePrompt(resolvedCase.negativePrompt || '');
            updateLayoutSections({ bottomComposer: true });
          })
          .catch((error) => {
            if (resolvingCaseRef.current.id !== requestId) return;
            setStatus('error');
            setMessage(error?.message || '视频灵感读取失败。');
          })
          .finally(() => {
            if (resolvingCaseRef.current.id === requestId) setCaseResolving(false);
          });
        return;
      }
      applySelectedCasePrompt(selectedCase, selectedCase.prompt || '');
      setNegativePrompt(selectedCase.negativePrompt || '');
      if (selectedCase.prompt) updateLayoutSections({ bottomComposer: true });
      return;
    }
    if (!selectedCase.prompt && selectedCase.id && onResolveCase) {
      const requestId = resolvingCaseRef.current.id + 1;
      resolvingCaseRef.current = { id: requestId };
      setCaseResolving(true);
      applySelectedCasePrompt(selectedCase, selectedCase.promptPreview || '');
      onResolveCase(selectedCase)
        .then((resolvedCase) => {
          if (resolvingCaseRef.current.id !== requestId || !resolvedCase) return;
          applySelectedCasePrompt(selectedCase, resolvedCase.prompt || resolvedCase.promptPreview || '');
          updateLayoutSections({
            bottomComposer: true,
            references: Boolean(templatePreviewImage(resolvedCase || selectedCase))
          });
          setPromptSuggestion(null);
          setPreviewImage(null);
        })
        .catch((error) => {
          if (resolvingCaseRef.current.id !== requestId) return;
          setStatus('error');
          setMessage(error?.message || '模板详情读取失败。');
        })
        .finally(() => {
          if (resolvingCaseRef.current.id === requestId) setCaseResolving(false);
        });
      return;
    }
    if (draftRef.current?.prompt) {
      setMode(draftRef.current.mode || 'image');
      appliedCasePromptRef.current = { key: '', prompt: '' };
      setPrompt(draftRef.current.prompt);
      setModel(draftRef.current.model || IMAGE_MODELS[0]);
      const nextSize = normalizeSize(draftRef.current.size || '1024x1024');
      setAspect(normalizeAspect(draftRef.current.aspect || draftRef.current.aspectRatio, nextSize));
      setCustomSize(normalizeSize(draftRef.current.customSize || nextSize));
      setQuality(normalizeQuality(draftRef.current.quality));
      setResolutionTier(normalizeResolutionTier(draftRef.current.resolutionTier));
      setOutputFormat(normalizeOutputFormat(draftRef.current.outputFormat));
      setModeration(normalizeModeration(draftRef.current.moderation));
      setCount(normalizeCount(draftRef.current.count));
      setVideoModel(draftRef.current.videoModel || VIDEO_MODELS[0]);
      setVideoAspect(normalizeVideoAspect(draftRef.current.videoAspect || draftRef.current.videoAspectRatio));
      setVideoDuration(normalizeVideoDuration(draftRef.current.videoDuration || draftRef.current.duration));
      setVideoFps(normalizeVideoFps(draftRef.current.videoFps || draftRef.current.fps));
      setVideoMotion(normalizeVideoMotion(draftRef.current.videoMotion));
      setVideoStyle(normalizeVideoStyle(draftRef.current.videoStyle));
      setVideoQuality(normalizeVideoQuality(draftRef.current.videoQuality));
      setNegativePrompt(draftRef.current.negativePrompt || '');
      updateLayoutSections({ bottomComposer: true });
      draftRef.current = null;
      clearDraft();
      return;
    }
    applySelectedCasePrompt(selectedCase, selectedCase?.prompt || selectedCase?.promptPreview || '');
    if (selectedCase?.prompt || selectedCase?.promptPreview) {
      updateLayoutSections({
        bottomComposer: true,
        references: Boolean(templatePreviewImage(selectedCase))
      });
    }
    setPromptSuggestion(null);
    setPreviewImage(null);
  }, [selectedCase]);

  useEffect(() => {
    if (!appendTemplateRequest?.prompt) return;
    setPrompt(appendTemplateRequest.prompt.trim());
    updateLayoutSections({ bottomComposer: true, composerFolded: false });
    setStatus('success');
    setMessage(t('statusMessages.templateLoaded', '已载入独立提示词，可继续编辑。'));
    window.setTimeout(() => setStatus('idle'), 1200);
    onAppendTemplateConsumed?.(appendTemplateRequest.id);
  }, [appendTemplateRequest?.id]);

  useEffect(() => {
    const previews = referenceItems.map((item) => filePreviewUrl(item.file));
    setReferencePreviews(previews);
    return () => previews.forEach((url) => URL.revokeObjectURL(url));
  }, [referenceItems]);

  useEffect(() => () => {
    if (maskExportUrl) URL.revokeObjectURL(maskExportUrl);
  }, [maskExportUrl]);

  useEffect(() => {
    const previews = videoReferenceFiles.map(filePreviewUrl);
    setVideoReferencePreviews(previews);
    return () => previews.forEach((url) => URL.revokeObjectURL(url));
  }, [videoReferenceFiles]);

  function appendReferenceImages(files) {
    const nextFiles = supportedReferenceFiles(files, IMAGE_REFERENCE_LIMIT);
    if (!nextFiles.length) {
      setStatus('error');
      setMessage(t('statusMessages.referenceUnsupported', '只支持 PNG / JPG / WebP 参考图。'));
      return;
    }
    if (mode === 'image') setMode('edit');
    setReferenceItems((current) => [
      ...current,
      ...nextFiles.map((file, index) => createReferenceItem(file, current.length + index === 0 ? 'identity' : 'style'))
    ].slice(0, IMAGE_REFERENCE_LIMIT));
    setStatus('idle');
    setMessage('');
    const pngFile = nextFiles.find((file) => /\.png$/i.test(file?.name || '') || file?.type === 'image/png');
    if (pngFile?.arrayBuffer) {
      pngFile.arrayBuffer()
        .then((buffer) => extractPngMetadata(new Uint8Array(buffer)))
        .then((meta) => {
          if (meta && (meta.prompt || meta.model || meta.aspect || meta.size || meta.quality || meta.resolutionTier)) {
            setDetectedPngMeta({ fileName: pngFile.name, ...meta });
          }
        })
        .catch(() => {});
    }
  }

  function applyDetectedPngMeta() {
    if (!detectedPngMeta) return;
    if (detectedPngMeta.prompt) setPrompt(detectedPngMeta.prompt);
    if (detectedPngMeta.aspect) {
      const normalizedAspect = normalizeAspect(detectedPngMeta.aspect, customSize);
      setAspect(normalizedAspect);
      const matched = imageAspectOptions.find((item) => item.value === normalizedAspect);
      if (matched?.size) setCustomSize(matched.size);
    }
    if (detectedPngMeta.size) setCustomSize(normalizeSize(detectedPngMeta.size));
    if (detectedPngMeta.quality) setQuality(normalizeQuality(detectedPngMeta.quality));
    if (detectedPngMeta.resolutionTier) setResolutionTier(normalizeResolutionTier(detectedPngMeta.resolutionTier));
    setDetectedPngMeta(null);
    setStatus('success');
    setMessage(t('references.pngMetaApplied', '已导入图片内嵌的提示词与创作参数。'));
  }

  function appendVideoReferenceImage(files) {
    const nextFiles = supportedReferenceFiles(files, 1);
    if (!nextFiles.length) {
      setStatus('error');
      setMessage(t('statusMessages.referenceUnsupported', '只支持 PNG / JPG / WebP 参考图。'));
      return;
    }
    setVideoReferenceFiles(nextFiles);
    setStatus('idle');
    setMessage('');
  }

  function referencePasteFiles(event) {
    const files = supportedReferenceFiles(event.clipboardData?.files, IMAGE_REFERENCE_LIMIT);
    if (!files.length) return;
    event.preventDefault();
    appendReferenceImages(files);
  }

  function videoReferencePasteFiles(event) {
    const files = supportedReferenceFiles(event.clipboardData?.files, 1);
    if (!files.length) return;
    event.preventDefault();
    appendVideoReferenceImage(files);
  }

  function removeReferenceImage(index) {
    setReferenceItems((current) => current.filter((_, itemIndex) => itemIndex !== index));
    if (referenceItems.length <= 1 && mode === 'edit') setMode('image');
  }

  function clearReferenceImages() {
    setReferenceItems([]);
    if (mode === 'edit') setMode('image');
    if (maskExportUrl) {
      URL.revokeObjectURL(maskExportUrl);
      setMaskExportUrl('');
    }
  }

  function handleMaskExportReady(url) {
    if (maskExportUrl) URL.revokeObjectURL(maskExportUrl);
    setMaskExportUrl(url);
    setStatus('success');
    setMessage(t('statusMessages.maskExported', 'Mask 已导出，可用于本次局部重绘。'));
    window.setTimeout(() => setStatus('idle'), 1400);
  }

  function moveReferenceImage(index, direction) {
    setReferenceItems((current) => {
      const nextIndex = index + direction;
      if (nextIndex < 0 || nextIndex >= current.length) return current;
      const next = [...current];
      [next[index], next[nextIndex]] = [next[nextIndex], next[index]];
      return next;
    });
  }

  function updateReferenceRole(index, role) {
    setReferenceItems((current) => current.map((item, itemIndex) => (
      itemIndex === index ? { ...item, role } : item
    )));
  }

  function removeVideoReferenceImage() {
    setVideoReferenceFiles([]);
  }

  useEffect(() => {
    function handleWindowPaste(event) {
      const target = event.target;
      if (target?.closest?.('textarea, input:not([type="file"]), [contenteditable="true"]')) return;
      if (mode === 'edit' || mode === 'mask') {
        const files = supportedReferenceFiles(event.clipboardData?.files, IMAGE_REFERENCE_LIMIT);
        if (!files.length) return;
        event.preventDefault();
        appendReferenceImages(files);
      }
      if (mode === 'video') {
        const files = supportedReferenceFiles(event.clipboardData?.files, 1);
        if (!files.length) return;
        event.preventDefault();
        appendVideoReferenceImage(files);
      }
    }
    window.addEventListener('paste', handleWindowPaste);
    return () => window.removeEventListener('paste', handleWindowPaste);
  }, [mode]);

  useEffect(() => {
    if (!selectedHistory) return;
    if (activeWorkspace !== 'history') {
      setMode(activeWorkspace === 'video' ? 'video' : selectedHistory.mode === 'mask' ? 'mask' : selectedHistory.mode === 'edit' ? 'edit' : 'image');
    }
    const selectedResultItems = historyResultItems(selectedHistory);
    const primaryPrompt = selectedResultItems[0]?.generationPrompt || selectedResultItems[0]?.prompt || selectedHistory.prompt || '';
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

  useEffect(() => {
    if (!focusSignal || !canvasNodes.length) return;
    focusCanvasOnNodes(canvasNodes, selectedCanvasNodeId);
  }, [focusSignal]);

  useEffect(() => {
    if (firstRunRequest?.generate === false && firstRunRequest.mode !== 'video' && imageModelOptions.some((item) => item.id === firstRunRequest.model)) {
      setModel(firstRunRequest.model);
      return;
    }
    if (!imageModelOptions.some((item) => item.id === model)) {
      setModel(imageModelOptions[0]?.id || (usesPlatformProvider ? '' : IMAGE_MODELS[0]));
    }
  }, [modelOptions?.image, usesPlatformProvider, mode]);

  useEffect(() => {
    if (usesPlatformProvider) {
      if (firstRunRequest?.generate === false && firstRunRequest.mode === 'video' && videoModelOptions.some((item) => item.id === firstRunRequest.model)) {
        setVideoModel(firstRunRequest.model);
        return;
      }
      if (!videoModelOptions.some((item) => item.id === videoModel)) setVideoModel(videoModelOptions[0]?.id || '');
      return;
    }
    if (syncedVideoModelOptions.length && !syncedVideoModelOptions.some((item) => item.id === videoModel)) {
      setVideoModel(syncedVideoModelOptions[0].id);
    }
  }, [modelOptions?.video, usesPlatformProvider]);

  useEffect(() => () => {
    generationRef.current.controller?.abort();
    for (const context of generationContextsRef.current.values()) {
      context.active = false;
      context.controller?.abort();
    }
    generationContextsRef.current.clear();
  }, []);

  useEffect(() => {
    if (!pendingCanvasGenerate) return;
    if (selectedCanvasNodeId !== pendingCanvasGenerate.nodeId) return;
    if (mode !== pendingCanvasGenerate.mode) return;
    if (prompt !== pendingCanvasGenerate.prompt) return;
    setPendingCanvasGenerate(null);
    closeCanvasEditor();
    openGenerationConfirm({
      mode: pendingCanvasGenerate.mode,
      prompt: pendingCanvasGenerate.prompt,
      rawPrompt: pendingCanvasGenerate.rawPrompt,
      workflow: pendingCanvasGenerate.workflow,
      referenceItems: pendingCanvasGenerate.referenceItems,
      referencesOpen: pendingCanvasGenerate.referencesOpen,
      selectedCanvasNodeId: pendingCanvasGenerate.nodeId,
      selectedCanvasNodeSnapshot: pendingCanvasGenerate.selectedCanvasNodeSnapshot
    });
  }, [pendingCanvasGenerate?.requestId, selectedCanvasNodeId, mode, prompt]);

  // Fire the confirm dialog for a staged node reroll once selection, prompt,
  // and (when the reroll changed the aspect) the size params have all synced.
  // Gating on `size` too is what separates this from pendingCanvasGenerate:
  // a "reroll at 16:9" must not open the confirm until setAspect/setCustomSize
  // have propagated, otherwise the task would capture the old dimensions.
  useEffect(() => {
    if (!pendingCanvasReroll) return;
    if (selectedCanvasNodeId !== pendingCanvasReroll.nodeId) return;
    if (mode !== 'image') return;
    if (prompt !== pendingCanvasReroll.prompt) return;
    if (sizeFromAspect(aspect, customSize) !== pendingCanvasReroll.size) return;
    setPendingCanvasReroll(null);
    openGenerationConfirm({
      mode: 'image',
      prompt: pendingCanvasReroll.prompt,
      rawPrompt: pendingCanvasReroll.rawPrompt,
      workflow: pendingCanvasReroll.workflow,
      referenceItems: [],
      referencesOpen: false,
      selectedCanvasNodeId: pendingCanvasReroll.nodeId,
      selectedCanvasNodeSnapshot: pendingCanvasReroll.selectedCanvasNodeSnapshot
    });
  }, [pendingCanvasReroll?.requestId, selectedCanvasNodeId, mode, prompt, aspect, customSize]);

  useEffect(() => {
    if (!pendingSuggestionGenerate) return;
    if (prompt !== pendingSuggestionGenerate.prompt) return;
    setPendingSuggestionGenerate(null);
    openGenerationConfirm();
  }, [pendingSuggestionGenerate?.requestId, prompt]);

  function applyCreativeRecipe(recipe) {
    if (!recipe) return;
    setMode((current) => current === 'video' ? current : current);
    const nextSize = normalizeSize(recipe.size);
    setAspect(normalizeAspect(recipe.aspect, nextSize));
    setCustomSize(nextSize);
    setQuality(normalizeQuality(recipe.quality));
    setResolutionTier(normalizeResolutionTier(recipe.resolutionTier));
    setActiveRecipeId(recipe.id);
    setPrompt((current) => {
      const base = stripCreativeRecipePrompt(current);
      if (!base) return recipe.prompt;
      if (base.includes(recipe.prompt)) return base;
      return `${base}\n\n${CREATIVE_RECIPE_PREFIX}${recipe.prompt}`;
    });
    setStatus('idle');
    setMessage('');
  }

  async function applyPromptPreset(item) {
    if (!item?.id) return;
    if (!isAuthenticated) {
      onRequireLogin();
      return;
    }
    setCaseResolving(true);
    try {
      const historyClient = createHistoryClient({ session: loadSession() });
      const preset = await historyClient.getPromptPreset(item.id);
      if (preset?.prompt) {
        setPrompt(preset.prompt);
        updateLayoutSections({ bottomComposer: true });
      }
    } catch (error) {
      setStatus('error');
      setMessage(error?.message || '快捷提示词读取失败。');
    } finally {
      setCaseResolving(false);
    }
  }

  async function copyPrompt() {
    await navigator.clipboard.writeText(prompt);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1400);
  }

  async function optimizeCurrentPrompt() {
    // Use the same prompt-composition path the generator uses, so that
    // optimizing while a canvas node is selected (and the composer is
    // empty) optimizes the node's prompt instead of erroring out. The
    // previous implementation only read `prompt.trim()`, which made the
    // "optimize" button unusable from the canvas-continuation flow even
    // though the error message promised it would work.
    const currentPrompt = composedGenerationPrompt().trim();
    if (!currentPrompt) {
      setStatus('error');
      setMessage(caseResolving
        ? t('statusMessages.templateLoading', '模板提示词正在读取，请稍后。')
        : t('statusMessages.promptRequired', '请先填写提示词，或先选中一个画布节点继续。'));
      return;
    }
    if (caseResolving) {
      setStatus('error');
      setMessage(t('statusMessages.templateLoading', '模板提示词正在读取，请稍后。'));
      return;
    }
    if (optimizingPrompt) return;
    if (usesGatewayAccount(promptAssistantSettings) && !isAuthenticated) {
      saveDraft({
        caseId: selectedCase?.id || null,
        mode,
        prompt: currentPrompt,
        model,
        ...draftParameters(),
        ...videoDraftParameters()
      });
      onRequireLogin();
      return;
    }
    const providerRequest = resolveProviderRequest(promptAssistantSettings, apiKey);
    if (promptAssistantSettings.apiKeySource === 'platform') {
      setMessage('平台供应商暂不支持提示词助手。');
      return;
    }
    if (!providerRequest.apiKey || !providerRequest.gatewayBaseUrl) {
      setStatus('error');
      setMessage(providerSetupMessage(promptAssistantSettings, providerRequest, t));
      onOpenSettings();
      return;
    }
    setOptimizingPrompt(true);
    setStatus('loading');
    setMessage(t('statusMessages.optimizingPrompt', '正在优化提示词'));
    try {
      const result = await promptAssistantClient.optimizePrompt({
        ...providerRequest,
        model: promptAssistantSettings.responsesModel,
        prompt: currentPrompt,
        instruction: promptInstruction.trim(),
        size,
        aspectRatio: aspect,
        quality,
        resolutionTier: RESOLUTION_TIER_LABELS[resolutionTier] || resolutionTier,
        onPartial: (text) => {
          const parsed = parseOptimizedPrompt(text);
          if (parsed) setPromptSuggestion(parsed);
          setMessage(t('statusMessages.receivingSuggestion', '正在接收优化建议'));
        }
      });
      setPromptSuggestion(parseOptimizedPrompt(result.prompt));
      setStatus('success');
      setMessage(t('statusMessages.suggestionReady', '已生成优化建议，可合并或替换。'));
      window.setTimeout(() => setStatus('idle'), 1200);
    } catch (error) {
      setStatus('error');
      setMessage(error?.message || t('statusMessages.optimizeFailed', '优化失败'));
    } finally {
      setOptimizingPrompt(false);
    }
  }

  async function sendAssistantMessage() {
    const userText = assistantUserInstruction();
    if (!userText) {
      setStatus('error');
      setMessage(t('statusMessages.assistantInputRequired', '请先输入你想让 AI 帮你整理的创作想法。'));
      return;
    }
    if (caseResolving) {
      setStatus('error');
      setMessage(t('statusMessages.templateLoading', '模板提示词正在读取，请稍后。'));
      return;
    }
    if (optimizingPrompt) return;
    if (usesGatewayAccount(promptAssistantSettings) && !isAuthenticated) {
      saveDraft({
        caseId: selectedCase?.id || null,
        mode,
        prompt: userText,
        model,
        ...draftParameters(),
        ...videoDraftParameters()
      });
      onRequireLogin();
      return;
    }
    const providerRequest = resolveProviderRequest(promptAssistantSettings, apiKey);
    if (!providerRequest.apiKey || !providerRequest.gatewayBaseUrl) {
      setStatus('error');
      setMessage(providerSetupMessage(promptAssistantSettings, providerRequest, t));
      onOpenSettings();
      return;
    }

    const userMessage = {
      id: `user-${Date.now()}`,
      role: 'user',
      content: userText
    };
    const pendingMessage = {
      id: `assistant-${Date.now()}`,
      role: 'assistant',
      content: t('statusMessages.assistantPending', '正在整理创作提示词...'),
      pending: true
    };
    const nextMessages = [...assistantMessages, userMessage];
    setAssistantMessages([...nextMessages, pendingMessage]);
    setOptimizingPrompt(true);
    setStatus('loading');
    setMessage(t('statusMessages.assistantCalling', '正在调用对话模型'));
    try {
      const result = await promptAssistantClient.chatPromptAssistant({
        ...providerRequest,
        model: promptAssistantSettings.responsesModel,
        prompt: selectedCanvasNode ? userText : composedGenerationPrompt(),
        basePrompt: wantsPromptRewrite(userText) ? '' : assistantBasePrompt(),
        userInstruction: userText,
        selectedCanvasLabel: selectedCanvasNode ? `#${selectedCanvasNode.canvasIndex || ''}` : '',
        messages: nextMessages.map((item) => ({ role: item.role, content: item.content })),
        size,
        aspectRatio: aspect,
        quality,
        resolutionTier: RESOLUTION_TIER_LABELS[resolutionTier] || resolutionTier,
        onPartial: (text) => {
          const parsed = parseAssistantReply(text);
          setAssistantMessages((current) => current.map((item) => item.id === pendingMessage.id ? {
            ...item,
            content: parsed?.reply || text || t('statusMessages.assistantPending', '正在整理创作提示词...'),
            pending: true
          } : item));
        }
      });
      const parsed = parseAssistantReply(result.text);
      if (parsed?.finalPrompt) {
        setPromptSuggestion({
          finalPrompt: parsed.finalPrompt,
          raw: result.text
        });
      }
      setAssistantMessages((current) => current.map((item) => item.id === pendingMessage.id ? {
        ...item,
        content: parsed?.reply || result.text,
        finalPrompt: parsed?.finalPrompt || '',
        pending: false
      } : item));
      setStatus('success');
      setMessage(parsed?.finalPrompt
        ? t('statusMessages.assistantReady', '已整理为可生成提示词。')
        : t('statusMessages.assistantReplied', '助手已回复。'));
      window.setTimeout(() => setStatus('idle'), 1200);
    } catch (error) {
      setAssistantMessages((current) => current.map((item) => item.id === pendingMessage.id ? {
        ...item,
        content: error?.message || t('statusMessages.assistantFailed', '对话模型调用失败'),
        pending: false,
        failed: true
      } : item));
      setStatus('error');
      setMessage(error?.message || t('statusMessages.assistantFailed', '对话模型调用失败'));
    } finally {
      setOptimizingPrompt(false);
    }
  }

  function mergeSuggestion() {
    const nextPrompt = promptSuggestion?.finalPrompt || promptSuggestion?.raw || '';
    if (!nextPrompt) return;
    setPrompt(`${prompt.trim()}\n\n${t('statusMessages.suggestionMergePrefix', '补充优化：')}\n${nextPrompt}`.trim());
    setPromptSuggestion(null);
  }

  function replaceSuggestion() {
    const nextPrompt = promptSuggestion?.finalPrompt || promptSuggestion?.raw || '';
    if (!nextPrompt) return;
    setPrompt(nextPrompt);
    setPromptSuggestion(null);
  }

  async function copySuggestion() {
    const nextPrompt = promptSuggestion?.finalPrompt || promptSuggestion?.raw || '';
    if (!nextPrompt) return;
    await navigator.clipboard.writeText(nextPrompt);
    setStatus('success');
    setMessage(t('statusMessages.suggestionCopied', '优化建议已复制。'));
    window.setTimeout(() => setStatus('idle'), 1200);
  }

  function useSuggestionForGenerate() {
    const nextPrompt = promptSuggestion?.finalPrompt || promptSuggestion?.raw || '';
    if (!nextPrompt) return;
    setPrompt(nextPrompt);
    setPromptSuggestion(null);
    setPendingSuggestionGenerate({
      prompt: nextPrompt,
      requestId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    });
  }

  async function videoReferenceDataUrl() {
    const file = videoReferenceFiles[0];
    if (!file) return '';
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('REFERENCE_IMAGE_READ_FAILED'));
      reader.readAsDataURL(file);
    });
  }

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
      setProgress((current) => ({
        ...current,
        stage: 'failed',
        percent: 0
      }));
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

  async function generationFilesForJob(files) {
    return generationFilesForJobPure(files, IMAGE_REFERENCE_LIMIT);
  }


  function syncServerJobTiming(job) {
    if (!job?.timing || typeof job.timing !== 'object') return;
    setTiming((current) => serverJobTimingPatch(job, current));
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
      const options = operation === 'video' ? modelOptions?.video : modelOptions?.image;
      const selected = options?.find((item) => item.id === (operation === 'video' ? activeVideoModel : activeModel));
      if (!platformModelSupports(selected, operation) || selected.platformProviderId !== providerSettings.platformProviderId) {
        setStatus('error');
        setMessage('当前平台模型不支持此操作或已下架，请刷新模型后重试。');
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
      providerId: activeMode === 'video'
        ? activeVideoModel
        : activeModel,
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
      setMessage(t('errors.timeout', '等待时间过长，这次页面已结束等待。上游可能仍在处理，请稍后查看历史图库后再决定是否重试。'));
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
      spec: activeMode === 'video' ? `${activeVideoAspect} · ${activeVideoDuration}s · ${activeVideoFps}fps` : `${normalizedActiveSize} · ${normalizedActiveQuality} · ${RESOLUTION_TIER_LABELS[normalizedActiveResolutionTier] || normalizedActiveResolutionTier}`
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
          const jobImages = await generationFilesForJob(activeVideoInputFiles, 1);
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
              summary: job.prompt || basePrompt || '服务端视频任务'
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
          throw new Error('视频任务已完成，但没有返回视频地址。');
        }
        setResults([]);
        setVideoResults(urls);
        appendCanvasNodes(urls, {
          kind: 'video',
          parentId: lineageParentId,
          promptText: basePrompt,
          workflow: activeWorkflow,
          downloadMeta: generationMeta,
          title: '视频结果'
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
          usageSummary: payloadUsageSummary(payload.raw || payload),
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
      // Attach per-reference role guidance only when uploaded references are
      // actually part of the request. Canvas continuation references carry no
      // user-assigned role, so we key the hint off the rail's activeReferenceItems.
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
          const jobImages = shouldUseImageEdits ? await generationFilesForJob(editReferenceFiles) : [];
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
              summary: job.prompt || basePrompt || '服务端生成任务'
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
        usageSummary: payloadUsageSummary(payload),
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
    ? '生成结果 1'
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
    if (task) enqueueIndependentImageBatch(task);
  };
  const adjustGenerationParams = () => {
    closeGenerationConfirm();
    openBottomParamShelf();
  };
  const handleGenerateAction = () => {
    if (skipSingleConfirm && !needsReviewBeforeRetry && mode !== 'video' && countValue === 1) {
      const task = buildGenerationTask();
      if (validateGenerationTask(task)) enqueueIndependentImageBatch(task);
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
  async function handleReversePromptFromReference() {
    if (reversingPrompt) return;
    const primaryFile = referenceItems[0]?.file || videoReferenceFiles[0] || null;
    const fallbackUrl = selectedCanvasNode?.kind !== 'video' ? selectedCanvasNode?.url : '';
    if (!primaryFile && !fallbackUrl) {
      setStatus('error');
      setMessage(t('composer.reversePromptNeedReference', '请先上传一张参考图，或先选中画布上的参考节点。'));
      return;
    }
    if (usesGatewayAccount(promptAssistantSettings) && !isAuthenticated) {
      onRequireLogin();
      return;
    }
    const providerRequest = resolveProviderRequest(promptAssistantSettings, apiKey);
    if (promptAssistantSettings.apiKeySource === 'platform') {
      setMessage('平台供应商暂不支持提示词助手。');
      return;
    }
    if (!providerRequest.apiKey || !providerRequest.gatewayBaseUrl) {
      setStatus('error');
      setMessage(providerSetupMessage(promptAssistantSettings, providerRequest, t));
      onOpenSettings();
      return;
    }
    setReversingPrompt(true);
    setStatus('loading');
    setMessage(t('composer.reversePromptRunning', '正在分析参考图并反推提示词...'));
    try {
      const imageDataUrl = primaryFile
        ? await readFileAsDataUrl(primaryFile)
        : (fallbackUrl.startsWith('data:') ? fallbackUrl : await readFileAsDataUrl(await imageUrlToFile(fallbackUrl, 'reverse-source.png')));
      const result = await promptAssistantClient.reversePromptFromImage({
        ...providerRequest,
        model: promptAssistantSettings.responsesModel,
        imageDataUrl,
        language: (document.documentElement.lang || 'zh').startsWith('en') ? 'en' : 'zh'
      });
      if (result?.prompt) {
        setPrompt(result.prompt);
        setStatus('success');
        setMessage(t('composer.reversePromptDone', '已根据参考图反推并填入提示词，可继续微调后生成。'));
      } else {
        setStatus('error');
        setMessage(t('composer.reversePromptEmpty', '未能从图片识别出有效提示词，请换一张或手动描述。'));
      }
    } catch (error) {
      setStatus('error');
      setMessage(error?.message || t('composer.reversePromptFailed', '图片反推提示词失败，请检查对话模型是否支持视觉输入。'));
    } finally {
      setReversingPrompt(false);
    }
  }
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
  const composerContextTitle = selectedCanvasNode
    ? t('composer.contextContinue', '基于 #{index} 继续创作', { index: selectedCanvasNode.canvasIndex || '' })
    : selectedCase?.title
      ? t('composer.contextTemplate', '来自模板：{title}', { title: selectedCase.title })
      : t('composer.contextNew', '新的创作会话');
  const composerContextMeta = selectedCanvasNode
    ? composerUsesEditRoute
      ? t('composer.contextUsesReference', '当前会把选中图片作为参考图')
      : t('composer.contextLineageOnly', '当前只继承提示词和画布关系')
    : mode === 'video'
      ? t('composer.contextVideo', '视频参数在底部参数栏设置')
      : t('composer.title', '把想法说出来，先整理，再生成');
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
    setCopied(true);
    setStatus('success');
    setMessage(t('statusMessages.promptCopied', '提示词已复制。'));
    window.setTimeout(() => {
      setCopied(false);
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

  const applyWorkflowAnchorsToPrompt = (anchorText) => {
    const clean = String(anchorText || '').trim();
    if (!clean) return;
    setPrompt((current) => {
      const existing = String(current || '').trim();
      if (!existing) return clean;
      if (existing.includes(clean)) return existing;
      return `${clean}\n\n${existing}`;
    });
    setStatus('success');
    setMessage(t('workflow.anchorsApplied', '已将角色/场景连贯性锚点套用到提示词。'));
  };

  const prepareWorkflowImageBatch = (anchorText = '') => {
    setSelectedCanvasNodeId('');
    setMode('image');
    if (anchorText) applyWorkflowAnchorsToPrompt(anchorText);
    setCount(clampCountForProvider(4, currentImageProvider, normalizeCount));
    updateLayoutSections({
      bottomComposer: true,
      composerFolded: false,
      composerParameters: false
    });
    setStatus('idle');
    setMessage(t('workflow.imageBatchReady', '已切到批量图片设置，填写提示词后可一次生成多张关键帧。'));
  };
  const enqueueWorkflowVideoBatch = (nodes) => {
    const targets = (Array.isArray(nodes) ? nodes : []).filter((node) => node?.kind !== 'video' && node?.url);
    if (!targets.length) return;
    const anchorPrefix = [consistencyAnchors.character, consistencyAnchors.scene, consistencyAnchors.style].map((item) => String(item || '').trim()).filter(Boolean).join(' · ');
    const baseInstruction = t('workflow.defaultVideoInstruction', '基于这个关键帧生成连贯镜头，保持人物、场景、光线和构图一致。');
    const instruction = anchorPrefix ? `${anchorPrefix}。${baseInstruction}` : baseInstruction;
    const batchId = createGenerationTaskId();
    let accepted = 0;
    targets.forEach((node, index) => {
      const plan = buildCanvasContinuationPlan(node, instruction, { mode: 'video' });
      const task = buildGenerationTask({
        mode: 'video',
        prompt: plan.generationPrompt,
        rawPrompt: instruction,
        workflow: plan.workflow,
        selectedCanvasNodeId: node.id,
        selectedCanvasNodeSnapshot: { ...node },
        videoReferenceFiles: [],
        batchId,
        batchIndex: index,
        batchTotal: targets.length
      });
      if (enqueueGenerationTask(task)) accepted += 1;
    });
    if (accepted) {
      setMode('video');
      setMessage(t('workflow.batchQueued', '已提交 {count} 个图生视频任务。', { count: accepted }));
    }
  };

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
          workflowCanvasActive ? (
          <CanvasPlane
            canvasView={canvasView}
            canvasNodes={canvasNodes}
            selectedCanvasNode={selectedCanvasNode}
            setCanvasZoom={setCanvasZoom}
            resetCanvasView={resetCanvasView}
            frameCanvasNodes={frameCanvasNodes}
            renderedCanvasEdges={renderedCanvasEdges}
            canvasLinkPreview={canvasLinkPreview}
            selectedCanvasNodeId={selectedCanvasNodeId}
            canvasLinkDraft={canvasLinkDraft}
            canvasPerformanceMode={canvasPerformanceMode}
            resolveCanvasEdgeLineageClass={resolveCanvasEdgeLineageClass}
            outputFormat={outputFormat}
            currentDownloadMeta={currentDownloadMeta}
            visibleCanvasNodeIds={visibleCanvasNodeIds}
            childNodeIds={childNodeIds}
            parentNodeIds={parentNodeIds}
            linkedNodeIds={linkedNodeIds}
            canvasEditorNodeId={canvasEditorNodeId}
            canvasEditorPrompt={canvasEditorPrompt}
            canvasEditorMode={canvasEditorMode}
            status={status}
            generationActionClass={generationActionClass}
            generationActionDisabled={generationActionDisabled}
            generationActionLabel={generationActionLabel}
            startCanvasNodeDrag={startCanvasNodeDrag}
            startCanvasNodeResize={startCanvasNodeResize}
            finishCanvasLink={finishCanvasLink}
            startCanvasLink={startCanvasLink}
            handleCanvasNodeMediaClick={handleCanvasNodeMediaClick}
            openCanvasEditor={openCanvasEditor}
            closeCanvasEditor={closeCanvasEditor}
            setCanvasEditorPrompt={setCanvasEditorPrompt}
            changeCanvasEditorMode={changeCanvasEditorMode}
            previewCanvasNode={previewCanvasNode}
            handleShareResult={handleShareResult}
            setCanvasNodeAsReference={setCanvasNodeAsReference}
            copyCanvasNodePrompt={copyCanvasNodePrompt}
            deleteCanvasNode={deleteCanvasNode}
            generateFromCanvasEditor={generateFromCanvasEditor}
            rerollCanvasNode={rerollCanvasNode}
            imageAspectOptions={imageAspectOptions}
            primaryVideoResult={primaryVideoResult}
            mode={mode}
            openBottomParamShelf={openBottomParamShelf}
            workPreviewImage={workPreviewImage}
            workPreviewFallback={workPreviewFallback}
            previewAlt={previewAlt}
            hasPrimaryResult={hasPrimaryResult}
            selectedCase={selectedCase}
            t={t}
          />
          ) : (
            <React.Suspense fallback={null}>
              <WorkflowStoryboard
                nodes={canvasNodes}
                queueItems={activeGenerationQueueItems}
                selectedNodeId={selectedCanvasNodeId}
                videoModel={videoModel}
                videoAspect={videoAspect}
                videoDuration={`${videoDuration}s`}
                t={t}
                onSelect={(node) => setSelectedCanvasNodeId(node.id)}
                onPreview={previewCanvasNode}
                onContinue={(node) => openWorkflowComposerForNode(node)}
                onPrepareVideo={(node) => openWorkflowComposerForNode(node, 'video')}
                onStartImageBatch={prepareWorkflowImageBatch}
                onBatchVideo={enqueueWorkflowVideoBatch}
                consistencyAnchors={consistencyAnchors}
                onConsistencyAnchorsChange={setConsistencyAnchors}
                onApplyAnchorsToPrompt={applyWorkflowAnchorsToPrompt}
              />
            </React.Suspense>
          )
        ) : (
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
        )}
      </div>
      {workspaceFlowMode === 'canvas' ? (
        <>
          <RightContextPanel
            layoutSections={layoutSections}
            toggleLayoutSection={toggleLayoutSection}
            mode={mode}
            referenceFiles={referenceFiles}
            videoReferenceFiles={videoReferenceFiles}
            referenceSideCount={referenceSideCount}
            referenceSideLimit={referenceSideLimit}
            sidePromptText={sidePromptText}
            sidePromptSource={sidePromptSource}
            maskEditorRef={maskEditorRef}
            maskSourceFile={maskSourceFile}
            maskSourcePreview={maskSourcePreview}
            setReferenceItems={setReferenceItems}
            maskExportUrl={maskExportUrl}
            setMaskExportUrl={setMaskExportUrl}
            setStatus={setStatus}
            setMessage={setMessage}
            clearReferenceImages={clearReferenceImages}
            handleMaskExportReady={handleMaskExportReady}
            selectedCanvasNode={selectedCanvasNode}
            generateMaskFromPanel={generateMaskFromPanel}
            status={status}
            videoDropActive={videoDropActive}
            setVideoDropActive={setVideoDropActive}
            appendVideoReferenceImage={appendVideoReferenceImage}
            videoReferencePasteFiles={videoReferencePasteFiles}
            videoReferencePreviews={videoReferencePreviews}
            setPreviewImage={setPreviewImage}
            videoModel={videoModel}
            model={model}
            prompt={prompt}
            removeVideoReferenceImage={removeVideoReferenceImage}
            referencePreviews={referencePreviews}
            selectedLibraryReferenceThumb={selectedLibraryReferenceThumb}
            selectedLibraryReferenceFull={selectedLibraryReferenceFull}
            selectedLibraryReferenceFallback={selectedLibraryReferenceFallback}
            selectedLibraryReferenceTitle={selectedLibraryReferenceTitle}
            selectedCase={selectedCase}
            referenceDropActive={referenceDropActive}
            setReferenceDropActive={setReferenceDropActive}
            appendReferenceImages={appendReferenceImages}
            referencePasteFiles={referencePasteFiles}
            referenceItems={referenceItems}
            updateReferenceRole={updateReferenceRole}
            moveReferenceImage={moveReferenceImage}
            removeReferenceImage={removeReferenceImage}
            copySidePrompt={copySidePrompt}
            promptSuggestion={promptSuggestion}
            replaceSuggestion={replaceSuggestion}
            useSuggestionForGenerate={useSuggestionForGenerate}
            t={t}
          />
          <DeskParameterDrawer
            activeWorkspace={activeWorkspace}
            availableDeskModes={availableDeskModes}
            mode={mode}
            setMode={setMode}
            deskModeLabel={deskModeLabel}
            selectedCase={selectedCase}
            categoryLabel={categoryLabel}
            visiblePromptPresets={visiblePromptPresets}
            applyPromptPreset={applyPromptPreset}
            caseResolving={caseResolving}
            activeRecipeId={activeRecipeId}
            applyCreativeRecipe={applyCreativeRecipe}
            layoutSections={layoutSections}
            toggleLayoutSection={toggleLayoutSection}
            referenceFiles={referenceFiles}
            videoReferenceFiles={videoReferenceFiles}
            composerRouteLabel={composerRouteLabel}
            hasVideoModels={hasVideoModels}
            videoModel={videoModel}
            setVideoModel={setVideoModel}
            videoModelOptions={videoModelOptions}
            videoDuration={videoDuration}
            setVideoDuration={setVideoDuration}
            videoAspect={videoAspect}
            setVideoAspect={setVideoAspect}
            videoFps={videoFps}
            setVideoFps={setVideoFps}
            videoSize={videoSize}
            videoMotion={videoMotion}
            setVideoMotion={setVideoMotion}
            videoMotionLabel={videoMotionLabel}
            videoStyle={videoStyle}
            setVideoStyle={setVideoStyle}
            videoStyleLabel={videoStyleLabel}
            videoQuality={videoQuality}
            setVideoQuality={setVideoQuality}
            negativePrompt={negativePrompt}
            setNegativePrompt={setNegativePrompt}
            model={model}
            setModel={setModel}
            imageModelOptions={imageModelOptions}
            countValue={countValue}
            setCount={setCount}
            imageCountRange={imageCountRange}
            currentImageProvider={currentImageProvider}
            aspect={aspect}
            setAspect={setAspect}
            imageAspectOptions={imageAspectOptions}
            aspectLabel={aspectLabel}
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
            outputFormat={outputFormat}
            setOutputFormat={setOutputFormat}
            imageOutputFormatOptions={imageOutputFormatOptions}
            moderation={moderation}
            setModeration={setModeration}
            moderationLabel={moderationLabel}
            size={size}
            usesPlatformProvider={usesPlatformProvider}
            modelsStatus={modelsStatus}
            activeVideoModelInfo={activeVideoModelInfo}
            activeModelInfo={activeModelInfo}
            videoTask={videoTask}
            usageSummary={usageSummary}
            optimizeCurrentPrompt={optimizeCurrentPrompt}
            optimizingPrompt={optimizingPrompt}
            handleGenerateAction={handleGenerateAction}
            generationActionClass={generationActionClass}
            generationActionDisabled={generationActionDisabled}
            generationActionIcon={generationActionIcon}
            generationActionLabel={generationActionLabel}
            progress={progress}
            status={status}
            timing={timing}
            message={message}
            isGenerating={isGenerating}
            stopGeneration={stopGeneration}
            t={t}
          />
      <section className={`resultStage ${hasPrimaryResult ? 'hasResult' : ''}`}>
        <div className="resultStageHead">
          <strong>{mode === 'video' ? t('canvas.videoResult', '视频结果') : t('composer.resultTitle', '生成结果')}</strong>
          <span>{hasPrimaryResult ? t('composer.resultCount', '共 {count} 张', { count: mode === 'video' ? videoResults.length : results.length }) : t('composer.pending', '待生成')}</span>
        </div>
        {mode === 'video' ? (
          <VideoResultGrid urls={videoResults} downloadMeta={currentDownloadMeta} onPreview={(url, index) => setPreviewVideo({ url, index })} onShare={handleShareResult} t={t} />
        ) : (
          <ResultGrid
            urls={results}
            outputFormat={outputFormat}
            downloadMeta={currentDownloadMeta}
            generatingCount={isGenerating ? Math.max(1, countValue) : 0}
            compareAvailable={Boolean(compareBeforeUrl)}
            onCompare={openCompareForResult}
            onExtendToCanvas={handleExtendResultToCanvas}
            onPreview={(url, index) => setPreviewImage({ url, index })}
            onShare={handleShareResult}
            t={t}
          />
        )}
      </section>
      <BottomComposerPanel
        composerFolded={composerFolded}
        composerRouteLabel={workspaceFlowMode === 'single' ? composerRouteLabel : ''}
        composerThreadHasContent={composerThreadHasContent}
        hasLiveStatus={workspaceFlowMode === 'single' && composerGenerationVisible}
        hasLineage={Boolean(selectedCanvasNode)}
        hasReferences={layoutSections.references}
        isOpen={layoutSections.bottomComposer}
        onClose={foldComposerPanel}
        onFoldToggle={toggleComposerFold}
        onOpen={openComposerPanel}
        paramsExpanded={layoutSections.composerParameters !== false}
        selectedCanvasNode={selectedCanvasNode}
        t={t}
      >
        {workspaceFlowMode === 'single' && layoutSections.bottomComposer && !composerFolded && composerGenerationVisible ? (
          <ComposerLiveStatus
            progress={progress}
            status={status}
            message={message}
            timing={timing}
            modelLabel={mode === 'video' ? videoModel : model}
            routeLabel={composerRouteLabel}
            isGenerating={isGenerating}
            onStop={stopGeneration}
            onRetry={openRegenerateDialog}
            now={composerNow}
            stallNoticeMs={GENERATION_STALL_NOTICE_MS}
            t={t}
          />
        ) : null}
        {layoutSections.bottomComposer && !composerFolded && composerThreadHasContent ? (
          <ComposerThread
            ref={composerThreadRef}
            messages={assistantMessages}
            onUseFinalPrompt={setPrompt}
            t={t}
          />
        ) : null}
        <ComposerPromptRow
          assistantDisabled={status === 'loading' || optimizingPrompt || caseResolving}
          generationActionClass={generationActionClass}
          generationActionDisabled={generationActionDisabled}
          generationActionIcon={compactGenerationActionIcon}
          generationActionLabel={generationActionLabel}
          isDroppingReference={referenceDropActive || videoDropActive}
          optimizingPrompt={optimizingPrompt}
          onAssistantAction={sendAssistantMessage}
          onChange={(event) => setPrompt(event.target.value)}
          onDragEnter={handleComposerReferenceDragEnter}
          onDragLeave={handleComposerReferenceDragLeave}
          onDragOver={handleComposerReferenceDragOver}
          onDrop={handleComposerReferenceDrop}
          onFocus={handleComposerPromptFocus}
          onGenerateAction={handleGenerateAction}
          onKeyDown={handleComposerPromptKeyDown}
          onPaste={handleComposerPromptPaste}
          placeholder={composerPromptPlaceholder}
          prompt={prompt}
          t={t}
        />
        {layoutSections.bottomComposer && !composerFolded ? (
          <ComposerParamShelf
            activeWorkspace={activeWorkspace}
            aspect={aspect}
            aspectLabel={aspectLabel}
            countValue={countValue}
            deskModeLabel={deskModeLabel}
            deskModes={availableDeskModes}
            hasVideoModels={hasVideoModels}
            imageAspectOptions={imageAspectOptions}
            imageCountRange={imageCountRange}
            imageCountSuffix={imageCountSuffix}
             imageModelOptions={imageModelOptions}
             imageQualityOptions={imageQualityOptions}
             imageResolutionTierOptions={imageResolutionTierOptions}
             layoutSections={layoutSections}
             mode={mode}
             model={model}
             providerProfiles={providerProfiles}
             activeProviderProfileId={activeProviderProfileId}
             onProviderChange={onSelectProvider}
             onAspectChange={setAspect}
            onCountChange={(value) => setCount(clampCountForProvider(value, currentImageProvider, normalizeCount))}
            onModeChange={setMode}
            onModelChange={setModel}
            onQualityChange={setQuality}
            onResolutionTierChange={setResolutionTier}
            onVideoAspectChange={setVideoAspect}
            onVideoDurationChange={setVideoDuration}
            onVideoModelChange={setVideoModel}
            quality={quality}
            qualityLabel={qualityLabel}
            resolutionTier={resolutionTier}
            resolutionTierLabel={resolutionTierLabel}
            resolutionTierLabels={RESOLUTION_TIER_LABELS}
            setCustomSize={setCustomSize}
            t={t}
            toggleLayoutSection={toggleLayoutSection}
            updateLayoutSections={updateLayoutSections}
            videoAspect={videoAspect}
            videoAspectOptions={VIDEO_ASPECT_OPTIONS}
            videoDuration={videoDuration}
            videoDurations={VIDEO_DURATIONS}
            videoModel={videoModel}
            videoModelOptions={videoModelOptions}
          />
        ) : null}
      </BottomComposerPanel>
        </>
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
