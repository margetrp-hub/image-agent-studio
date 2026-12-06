import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { createServer } from 'vite';
import { buildDeskPanelProps } from './useDeskPanelProps.js';
import {
  CREATION_DESK_PROP_GROUPS,
  GALLERY_WORKSPACE_PROP_GROUPS,
  buildCreationDeskProps,
  buildGalleryWorkspaceProps,
  unpackCreationDeskProps,
  unpackGalleryWorkspaceProps
} from '../state/deskPropsContract.js';

const require = createRequire(import.meta.url);
const React = (await import(pathToFileURL(fs.realpathSync.native(require.resolve('react'))).href)).default;
const { renderToStaticMarkup } = await import(pathToFileURL(fs.realpathSync.native(require.resolve('react-dom/server'))).href);

function createFixture() {
  const noop = () => {};
  const state = {
    mode: 'image', setMode: noop, prompt: 'test', setPrompt: noop, model: 'gpt-image-2', setModel: noop,
    aspect: '1:1', setAspect: noop, customSize: 'auto', setCustomSize: noop, quality: 'medium', setQuality: noop,
    resolutionTier: '1k', setResolutionTier: noop, outputFormat: 'png', setOutputFormat: noop,
    moderation: 'auto', setModeration: noop, setCount: noop, videoModel: '', setVideoModel: noop,
    videoAspect: '16:9', setVideoAspect: noop, videoDuration: 5, setVideoDuration: noop, videoFps: 24,
    setVideoFps: noop, videoMotion: 'medium', setVideoMotion: noop, videoStyle: 'natural', setVideoStyle: noop,
    videoQuality: 'standard', setVideoQuality: noop, negativePrompt: '', setNegativePrompt: noop,
    videoReferenceFiles: [], videoReferencePreviews: [], status: 'idle', setStatus: noop,
    message: '', setMessage: noop, results: [], videoResults: [], videoTask: null,
    setPreviewImage: noop, setPreviewVideo: noop, progress: { stage: 'idle', percent: 0 },
    timing: {}, composerNow: Date.now(), promptSuggestion: null, assistantMessages: [],
    activeRecipeId: '', caseResolving: false, referenceItems: [], setReferenceItems: noop,
    referencePreviews: [], referenceDropActive: false, setReferenceDropActive: noop,
    videoDropActive: false, setVideoDropActive: noop, maskExportUrl: '', setMaskExportUrl: noop,
    layoutSections: { bottomComposer: true, references: false }, toggleLayoutSection: noop, updateLayoutSections: noop,
    workspaceFlowMode: 'canvas', singleAdvancedOpen: false, setSingleAdvancedOpen: noop,
    generationConfirmTask: null, detectedPngMeta: null, setDetectedPngMeta: noop,
    consistencyAnchors: {}, setConsistencyAnchors: noop, composerThreadRef: { current: null }, maskEditorRef: { current: null },
    canvasView: { x: 0, y: 0, zoom: 1 }, canvasNodes: [], canvasLinkPreview: null,
    selectedCanvasNodeId: '', setSelectedCanvasNodeId: noop, canvasLinkDraft: null,
    childNodeIds: new Set(), parentNodeIds: new Set(), linkedNodeIds: new Set(),
    selectedCanvasNode: null, canvasEditorNodeId: '', canvasEditorPrompt: '', setCanvasEditorPrompt: noop,
    canvasEditorMode: 'image', usesPlatformProvider: false, currentImageProvider: { id: 'openai-compatible' },
    imageAspectOptions: [], customSizeOptions: [], imageQualityOptions: [],
    imageResolutionTierOptions: [], imageOutputFormatOptions: [], imageCountRange: { min: 1, max: 4 },
    imageModelOptions: [], videoModelOptions: [], activeModelInfo: null, activeVideoModelInfo: null,
    hasVideoModels: false, availableDeskModes: ['image'], size: '1024x1024', countValue: 1,
    videoSize: '1280x720', currentDownloadMeta: {}, visiblePromptPresets: [],
    modelsStatus: 'idle', usageSummary: null, commandPaletteOpen: false,
    autoTune: { mode: 'off', critiqueResult: noop }
  };
  const derived = {
    referenceFiles: [], deskModeLabel: (v) => v, qualityLabel: (v) => v, aspectLabel: (v) => v.label,
    customSizeLabel: (v) => v.label, videoMotionLabel: (v) => v.label, videoStyleLabel: (v) => v.label,
    moderationLabel: (v) => v, resolutionTierLabel: (v) => v.label, imageCountSuffix: '张',
    canvasPerformanceMode: false, visibleCanvasNodeIds: new Set(), renderedCanvasEdges: [],
    resolveCanvasEdgeLineageClass: () => '', handleShareResult: noop, primaryVideoResult: '',
    hasPrimaryResult: false, workPreviewImage: '', workPreviewFallback: '', previewAlt: 'alt',
    isGenerating: false, generationActionDisabled: false, generationActionClass: '',
    generationActionLabel: 'Generate', generationActionIcon: null, compactGenerationActionIcon: null,
    openRegenerateDialog: noop, openBottomParamShelf: noop, closeGenerationConfirm: noop,
    confirmGenerationAction: noop, adjustGenerationParams: noop, handleGenerateAction: noop,
    compareBeforeUrl: '', openCompareForResult: noop, handleExtendResultToCanvas: noop,
    maskSourcePreview: '', maskSourceFile: null, selectedLibraryReferenceThumb: '',
    selectedLibraryReferenceFull: '', selectedLibraryReferenceFallback: '',
    selectedLibraryReferenceTitle: '', referenceSideCount: 0, referenceSideLimit: 4,
    composerRouteLabel: '/v1/images/generations', composerGenerationVisible: false,
    composerThreadHasContent: false, activeGenerationQueueItems: [],
    confirmTaskModelInfo: null, confirmTaskOutputLabel: '', confirmTaskCountLabel: '',
    confirmTaskReferenceLabel: '', confirmTaskQueueLabel: '', confirmTaskRouteLabel: '',
    confirmTaskPrimaryLabel: 'Generate', sidePromptText: '', sidePromptSource: '',
    copySidePrompt: noop, composerPromptPlaceholder: '', handleComposerReferenceDragEnter: noop,
    handleComposerReferenceDragOver: noop, handleComposerReferenceDragLeave: noop,
    handleComposerReferenceDrop: noop, handleComposerPromptPaste: noop,
    handleComposerPromptFocus: noop, handleComposerPromptKeyDown: noop,
    handleSinglePromptKeyDown: noop, isVideoSingleMode: false, critiqueCanvasNode: noop,
    openWorkflowComposerForNode: noop, categoryLabel: () => ''
  };
  return buildDeskPanelProps({
    state,
    props: {
      activeWorkspace: 'image', selectedCase: null, apiKey: '', providerSettings: {},
      providerProfiles: [], activeProviderProfileId: '', onSelectProvider: noop,
      onOpenSettings: noop, onOpenWorkspace: noop, skipSingleConfirm: false,
      setSkipSingleConfirm: noop, t: (_k, fallback) => fallback || _k
    },
    actions: {
      switchWorkflowMode: noop, composerFolded: false, toggleComposerFold: noop,
      foldComposerPanel: noop, openComposerPanel: noop, enqueueGeneration: noop,
      stopGeneration: noop, optimizeCurrentPrompt: noop, optimizingPrompt: false,
      sendAssistantMessage: noop, replaceSuggestion: noop, useSuggestionForGenerate: noop,
      handleReversePromptFromReference: noop, reversingPrompt: false, applyCreativeRecipe: noop,
      applyPromptPreset: noop, applyWorkflowAnchorsToPrompt: noop, prepareWorkflowImageBatch: noop,
      enqueueWorkflowVideoBatch: noop, appendReferenceImages: noop, applyDetectedPngMeta: noop,
      appendVideoReferenceImage: noop, referencePasteFiles: noop, videoReferencePasteFiles: noop,
      removeReferenceImage: noop, clearReferenceImages: noop, handleMaskExportReady: noop,
      moveReferenceImage: noop, updateReferenceRole: noop, removeVideoReferenceImage: noop,
      copyCanvasNodePrompt: noop, setCanvasNodeAsReference: noop, previewCanvasNode: noop,
      deleteCanvasNode: noop, openCanvasEditor: noop, closeCanvasEditor: noop,
      generateFromCanvasEditor: noop, rerollCanvasNode: noop, generateMaskFromPanel: noop,
      changeCanvasEditorMode: noop, setCanvasZoom: noop, resetCanvasView: noop,
      startCanvasNodeResize: noop, startCanvasNodeDrag: noop, startCanvasLink: noop,
      finishCanvasLink: noop, handleCanvasNodeMediaClick: noop,
      clearCompletedQueueTasks: noop, frameCanvasNodes: noop
    },
    derived
  });
}

test('buildCreationDeskProps enforces 5 orthogonal top-level domain groups and lossless unpack round-trip', () => {
  const noop = () => {};
  const t = (_k, fallback) => fallback || _k;
  const grouped = buildCreationDeskProps({
    sessionState: {
      sessionId: 'sess-1',
      activeWorkspace: 'image',
      remoteSession: null,
      remoteSessionReady: true,
      persistenceKey: 'pk-1',
      sessionSnapshot: null,
      promptPresets: [],
      focusSignal: 2,
      language: 'en-US',
      t
    },
    libraryState: {
      selectedCase: { id: 'case-1' },
      selectedHistory: null,
      appendTemplateRequest: { id: 'req-1' }
    },
    providerState: {
      apiKey: 'sk-demo',
      client: { kind: 'client' },
      assistantClient: null,
      assistantProviderSettings: {},
      providerSettings: { providerId: 'openai' },
      providerProfiles: [{ id: 'p1' }],
      activeProviderProfileId: 'p1',
      modelOptions: ['gpt-image-2'],
      modelsStatus: 'ready',
      usageSummary: { total: 5 },
      isAuthenticated: true,
      canClientGenerationFallback: true
    },
    onboardingState: {
      firstRunRequest: { id: 'first-1' }
    },
    deskActions: {
      onResolveCase: noop,
      onProviderChange: noop,
      onSelectProvider: noop,
      onRequireLogin: noop,
      onOpenSettings: noop,
      onOpenMissingConnection: noop,
      onProfileRefresh: noop,
      onHistoryAdd: noop,
      onSessionSnapshot: noop,
      onAppendTemplateConsumed: noop,
      onOpenWorkspace: noop,
      onFirstRunRequestConsumed: noop,
      onShareResult: noop,
      onOpenMobileRail: noop
    }
  });
  assert.deepEqual(Object.keys(grouped), [...CREATION_DESK_PROP_GROUPS]);
  const flat = unpackCreationDeskProps(grouped);
  assert.equal(flat.sessionId, 'sess-1');
  assert.equal(flat.selectedCase.id, 'case-1');
  assert.equal(flat.apiKey, 'sk-demo');
  assert.equal(flat.firstRunRequest.id, 'first-1');
  assert.equal(flat.onOpenSettings, noop);
  assert.equal(flat.focusSignal, 2);
  assert.equal(flat.canClientGenerationFallback, true);
  assert.equal(flat.language, 'en-US');
  assert.equal(flat.t, t);
});

test('buildGalleryWorkspaceProps enforces 4 orthogonal domain groups and unpack round-trip', () => {
  const noop = () => {};
  const t = (_k, fallback) => fallback || _k;
  const grouped = buildGalleryWorkspaceProps({
    viewState: { type: 'inspiration', query: 'prism', category: 'all', showFavoritesOnly: false, loading: false },
    catalogState: { cases: [{ id: 'c1' }], categoryGroups: [], selected: null, totalCaseCount: 1, videoInspirations: [], favoriteTemplates: [], licenseNotice: null },
    historyState: { historyItems: [], historyStatus: 'idle', historyHasMore: false, historyLoadingMore: false, selectedHistoryId: '' },
    galleryActions: {
      onSelect: noop, setQuery: noop, setCategory: noop, onSelectHistory: noop,
      onDeleteHistory: noop, onClearHistory: noop, onLoadMoreHistory: noop,
      onToggleFavoritesOnly: noop, onToggleTemplateFavorite: noop, onReactTemplate: noop,
      onAppendTemplate: noop, onOpenUpload: noop, onShareResult: noop,
      onOpenWorkspace: noop, onCloseHistoryDetail: noop, onOpenMobileRail: noop
    },
    t
  });
  assert.deepEqual(Object.keys(grouped), [...GALLERY_WORKSPACE_PROP_GROUPS, 't']);
  const flat = unpackGalleryWorkspaceProps(grouped);
  assert.equal(flat.type, 'inspiration');
  assert.equal(flat.query, 'prism');
  assert.equal(flat.cases.length, 1);
  assert.equal(flat.onSelect, noop);
  assert.equal(flat.t, t);
});

test('buildDeskPanelProps enforces strictly domain-grouped props on all 5 core panels without flat leakage', () => {
  const bundle = createFixture();
  assert.deepEqual(Object.keys(bundle.canvasPlaneProps).sort(), ['editorState', 'generationState', 'graphState', 'nodeActions', 'previewState', 'viewportState']);
  assert.deepEqual(Object.keys(bundle.rightContextProps).sort(), ['promptState', 'providerState', 'referenceState', 'resultState', 'uiState']);
  assert.deepEqual(Object.keys(bundle.parameterDrawerProps).sort(), ['generationState', 'paramState', 'promptState', 'providerState', 'referenceState', 'uiState']);
  assert.deepEqual(Object.keys(bundle.composerSectionProps).sort(), ['generationState', 'paramState', 'promptState', 'providerState', 'referenceState', 'resultState', 'uiState']);
  assert.deepEqual(Object.keys(bundle.singleWorkspaceProps).sort(), ['generationState', 'paramState', 'promptState', 'providerState', 'referenceState', 'resultState', 't']);
  assert.ok(bundle.singleWorkspaceProps.generationState.autoTune);
  assert.equal(typeof bundle.singleWorkspaceProps.resultState.onCritiqueResult, 'function');
  assert.ok(bundle.composerSectionProps.generationState.autoTune);
  assert.equal(typeof bundle.composerSectionProps.resultState.onCritiqueResult, 'function');
  assert.equal(typeof bundle.canvasPlaneProps.nodeActions.onCritiqueNode, 'function');
  assert.equal(typeof bundle.storyboardProps.onCritiqueNode, 'function');
});

test('CanvasPlane, SingleGenerationWorkspace, LeftRail, and CanvasNodeCard render real React DOM markup from grouped props without runtime errors', async () => {
  const server = await createServer({
    root: fs.realpathSync.native(process.cwd()),
    logLevel: 'silent',
    server: { middlewareMode: true },
    appType: 'custom'
  });
  try {
    const { CanvasPlane } = await server.ssrLoadModule('/src/studio/components/CanvasPlane.jsx');
    const { SingleGenerationWorkspace } = await server.ssrLoadModule('/src/studio/components/SingleGenerationWorkspace.jsx');
    const { LeftRail } = await server.ssrLoadModule('/src/studio/components/leftRail.jsx');
    const { CanvasNodeCard } = await server.ssrLoadModule('/src/studio/components/canvasNodeCard.jsx');
    const bundle = createFixture();
    const t = (_k, fallback) => fallback || _k;

    const canvasHtml = renderToStaticMarkup(
      React.createElement(CanvasPlane, { ...bundle.canvasPlaneProps, t })
    );
    assert(canvasHtml.includes('canvasViewToolbar'), 'CanvasPlane missing canvasViewToolbar');
    assert(canvasHtml.includes('canvasPlane'), 'CanvasPlane missing canvasPlane');

    const singleHtml = renderToStaticMarkup(
      React.createElement(SingleGenerationWorkspace, bundle.singleWorkspaceProps)
    );
    assert(singleHtml.includes('singleGenerationWorkspace'), 'SingleGenerationWorkspace missing root class');
    assert(singleHtml.includes('singleAdvancedToggle'), 'SingleGenerationWorkspace missing advanced toggle');

    const railHtml = renderToStaticMarkup(
      React.createElement(LeftRail, {
        workspaceState: { activeWorkspace: 'image', onWorkspaceChange: () => {}, onNewSession: () => {} },
        accountState: { accountLabel: 'tester', accountDetail: 'ready', accountCredits: null, isAdmin: false, onOpenSettings: () => {} },
        historyState: { currentProject: null, historyItems: [], selectedHistoryId: '', onSelectHistory: () => {}, onDeleteHistory: () => {} },
        shellState: { theme: 'dark', onThemeToggle: () => {}, collapsed: false, onToggleCollapse: () => {}, currentLanguage: { value: 'zh-CN', shortLabel: '中' }, onLanguageToggle: () => {} },
        t
      })
    );
    assert(railHtml.includes('templateRail'), 'LeftRail missing templateRail');
    assert(railHtml.includes('sideBrand'), 'LeftRail missing sideBrand');

    const nodeCardHtml = renderToStaticMarkup(
      React.createElement(CanvasNodeCard, {
        nodeState: {
          node: { id: 'n1', x: 0, y: 0, width: 320, height: 240, prompt: 'demo prompt', canvasIndex: 1, url: '' },
          outputFormat: 'png',
          currentDownloadMeta: {},
          selectedCanvasNodeId: 'n1',
          childNodeIds: new Set(),
          parentNodeIds: new Set(),
          linkedNodeIds: new Set(),
          canvasLinkDraft: null
        },
        viewState: { visibleCanvasNodeIds: new Set(['n1']), canvasZoom: 1, canvasPerformanceMode: false },
        editorState: { canvasEditorNodeId: '', canvasEditorPrompt: '', canvasEditorMode: 'image', status: 'idle', generationActionClass: '', generationActionDisabled: false, generationActionLabel: 'Generate', imageAspectOptions: [] },
        cardActions: {},
        t
      })
    );
    assert(nodeCardHtml.includes('graphNode'), 'CanvasNodeCard missing graphNode');

    const { GalleryWorkspacePanel } = await server.ssrLoadModule('/src/studio/components/galleryWorkspace.jsx');
    const galleryGrouped = buildGalleryWorkspaceProps({
      viewState: { type: 'inspiration', query: '', category: 'all', showFavoritesOnly: false, loading: false },
      catalogState: { cases: [], categoryGroups: [], selected: null, totalCaseCount: 0, videoInspirations: [], favoriteTemplates: [], licenseNotice: null },
      historyState: { historyItems: [], historyStatus: 'idle', historyHasMore: false, historyLoadingMore: false, selectedHistoryId: '' },
      galleryActions: {
        onSelect: () => {}, setQuery: () => {}, setCategory: () => {}, onSelectHistory: () => {},
        onDeleteHistory: () => {}, onClearHistory: () => {}, onLoadMoreHistory: () => {},
        onToggleFavoritesOnly: () => {}, onToggleTemplateFavorite: () => {}, onReactTemplate: () => {},
        onAppendTemplate: () => {}, onOpenUpload: () => {}, onShareResult: () => {},
        onOpenWorkspace: () => {}, onCloseHistoryDetail: () => {}, onOpenMobileRail: () => {}
      },
      t
    });
    const galleryHtml = renderToStaticMarkup(
      React.createElement(GalleryWorkspacePanel, galleryGrouped)
    );
    assert(galleryHtml.includes('galleryWorkspacePanel'), 'GalleryWorkspacePanel missing root class');
  } finally {
    await server.close();
  }
});
