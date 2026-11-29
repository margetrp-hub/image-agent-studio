import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Command, KeyRound, Menu, Redo2, Sparkles } from 'lucide-react';
import {
  loadSession
} from '../../aiGatewayClient';
import {
  categoryLabel,
  collectStateBlobUrls,
  connectionReady,
  imageUrlToFile,
  providerSetupMessage,
  revokeBlobUrls
} from '../util/studioHelpers.js';
import { SingleGenerationWorkspace } from './SingleGenerationWorkspace.jsx';
import { StudioErrorBoundary } from './StudioErrorBoundary.jsx';
import { StudioDeskOverlays } from './StudioModalHost.jsx';
import { WorkbenchModeSwitch, WorkflowModeSwitch, WorkflowViewSwitch } from './workbenchSwitches.jsx';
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
import { ComposerLiveStatus } from './generationStatus.jsx';
import { providerLabel } from '../util/providerSettings.js';
import { templatePreviewImage, templateReferenceFullImage, templateReferenceThumb, templateThumbnail } from '../util/templates.js';
import { useCanvasNodes } from '../hooks/useCanvasNodes.js';
import { useCanvasView } from '../hooks/useCanvasView.js';
import { useCanvasInteraction } from '../hooks/useCanvasInteraction.js';
import { useGenerationQueue } from '../hooks/useGenerationQueue.js';
import { platformModelSupports, platformPriceLabel } from '../providers/platformCatalog.js';
import { buildCanvasContinuationPlan, composeCanvasContinuationPrompt } from '../generation/promptComposition.js';
import { resolveProviderRequest } from '../generation/modelSync.js';
import { modelBillingLabel, modelBillingUnitLabel } from '../util/billing.js';
import {
  endpointForGenerationTask,
  imageGenerationRouteForMode
} from '../generation/executor.js';
import { canvasEdgeLineageClass, canvasFitViewForNodes, nodeHeight, nodeWidth } from '../util/canvasGeometry.js';
import {
  CANVAS_NODE_HEIGHT,
  CANVAS_NODE_HORIZONTAL_GAP,
  CANVAS_NODE_VERTICAL_GAP,
  CANVAS_NODE_WIDTH,
  CANVAS_PERFORMANCE_EDGE_THRESHOLD,
  CANVAS_PERFORMANCE_NODE_THRESHOLD,
  CANVAS_PROTECTED_ASSET_RESOLVE_LIMIT,
  CANVAS_VIRTUALIZATION_MARGIN
} from '../util/canvasConstants.js';
import { RESOLUTION_TIER_LABELS } from '../util/resultFiles.js';
import { prepareCommunityInspirationDraft } from '../util/share.js';
import {
  CURRENT_PROJECT_QUEUE_STATUSES,
  GENERATION_CONCURRENCY,
  GENERATION_QUEUE_LIMIT,
  GENERATION_STALL_NOTICE_MS,
  activeGenerationQueueCount,
  createGenerationTaskId,
  generationErrorMessage,
  hasRestorableLocalQueueTask
} from '../util/generationJobs.js';
import { recipeDisplayPrompt, stripCreativeRecipePrompt } from '../util/recipes.js';
import { clearDraft, loadDraft } from '../storage/draftStorage.js';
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
import { createHistoryClient } from '../runtime/clients.js';
import { useSessionAutosave } from '../hooks/useSessionAutosave.js';
import { useDeskSessionSync } from '../hooks/useDeskSessionSync.js';
import { useDeskReferences } from '../hooks/useDeskReferences.js';
import { usePromptAssistant } from '../hooks/usePromptAssistant.js';
import { useCanvasNodeActions } from '../hooks/useCanvasNodeActions.js';
import { useDeskGenerationEngine } from '../hooks/useDeskGenerationEngine.js';
import {
  DESK_MODES,
  IMAGE_MODELS,
  PROMPT_PRESETS,
  VIDEO_MODELS,
  hasRestorableServerGeneration,
  loadCurrentSession,
  saveCurrentSession,
  serializeAssistantMessage,
  serializeGenerationQueueItem,
  serializePromptSuggestion,
  sessionSnapshotComparePayload
} from '../runtime/studioShared.js';

const WorkflowStoryboard = React.lazy(() => import('./workflowStoryboard.jsx').then((module) => ({
  default: module.WorkflowStoryboard
})));
const RightContextPanel = React.lazy(() => import('./RightContextPanel.jsx').then((module) => ({
  default: module.RightContextPanel
})));
const DeskParameterDrawer = React.lazy(() => import('./DeskParameterDrawer.jsx').then((module) => ({
  default: module.DeskParameterDrawer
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

  const { commitCurrentSessionPatch, commitGenerationQueue } = useDeskSessionSync({
    sessionId,
    activeWorkspace,
    remoteSession,
    selectedHistory,
    sessionAutosave,
    currentSessionRef,
    appliedRemoteSessionRef,
    lastSessionSnapshotPayloadRef,
    generationQueueRef,
    onSessionSnapshot,
    applySessionSnapshot,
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
    videoModel,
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
  });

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


  function appendCanvasNodes(urls, { kind = 'image', parentId = '', promptText = '', title = t('statusMessages.resultTitle', '生成结果'), downloadMeta, replaceBatchId = '', persistedUrls = [], workflow = null } = {}) {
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
            setMessage(error?.message || t('statusMessages.videoInspirationLoadFailed', '视频灵感读取失败。'));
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
          setMessage(error?.message || t('statusMessages.templateLoadFailed', '模板详情读取失败。'));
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
    const nextSize = normalizeSize(recipe.size);
    setAspect(normalizeAspect(recipe.aspect, nextSize));
    setCustomSize(nextSize);
    setQuality(normalizeQuality(recipe.quality));
    setResolutionTier(normalizeResolutionTier(recipe.resolutionTier));
    setActiveRecipeId(recipe.id);
    const recipePrompt = recipeDisplayPrompt(recipe, language);
    const recipePrefix = t('recipes.prefix', '配方增强：');
    setPrompt((current) => {
      const base = stripCreativeRecipePrompt(current);
      if (!base) return recipePrompt;
      if (base.includes(recipePrompt)) return base;
      return `${base}\n\n${recipePrefix}${recipePrompt}`;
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
      setMessage(error?.message || t('statusMessages.presetLoadFailed', '快捷提示词读取失败。'));
    } finally {
      setCaseResolving(false);
    }
  }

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
            <StudioErrorBoundary scope="panel" t={t}>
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
            </StudioErrorBoundary>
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
          <StudioErrorBoundary scope="panel" t={t}>
            <React.Suspense fallback={null}>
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
            </React.Suspense>
          </StudioErrorBoundary>
          <StudioErrorBoundary scope="panel" t={t}>
            <React.Suspense fallback={null}>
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
            </React.Suspense>
          </StudioErrorBoundary>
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
