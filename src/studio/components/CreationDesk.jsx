import React, { useEffect, useRef } from 'react';
import { KeyRound, LogIn, Menu } from 'lucide-react';
import { STUDIO_STANDALONE } from '../../aiGatewayClient.js';
import { SingleGenerationWorkspace } from './SingleGenerationWorkspace.jsx';
import { StudioErrorBoundary } from './StudioErrorBoundary.jsx';
import { StudioDeskOverlays } from './StudioModalHost.jsx';
import { DeskCanvasPanels, DeskCanvasStage } from './DeskCanvasPanels.jsx';
import { WorkbenchModeSwitch, WorkflowModeSwitch, WorkflowViewSwitch } from './workbenchSwitches.jsx';
import { CommandKButton } from './CommandKButton.jsx';
import { TopUtilityActions } from './TopUtilityActions.jsx';
import { Tooltip } from '../../ui/index.js';
import { GenerationQueueDock } from './generationQueue.jsx';
import { notifySessionSnapshotChange } from '../state/sessionApply.js';
import { composeCanvasContinuationPrompt } from '../generation/promptComposition.js';
import { generationErrorMessage, hasRestorableLocalQueueTask } from '../util/generationJobs.js';
import { useSessionAutosave } from '../hooks/useSessionAutosave.js';
import { useDeskSessionSync } from '../hooks/useDeskSessionSync.js';
import { useDeskReferences } from '../hooks/useDeskReferences.js';
import { usePromptAssistant } from '../hooks/usePromptAssistant.js';
import { useCanvasNodeActions } from '../hooks/useCanvasNodeActions.js';
import { useCanvasInteraction } from '../hooks/useCanvasInteraction.js';
import { useDeskGenerationEngine } from '../hooks/useDeskGenerationEngine.js';
import { useAutoTuneSession } from '../hooks/useAutoTuneSession.js';
import { useDeskSnapshotHelpers } from '../hooks/useDeskSnapshotHelpers.js';
import { useDeskTemplateAndCaseSync } from '../hooks/useDeskTemplateAndCaseSync.js';
import { useCreationDeskState } from '../hooks/useCreationDeskState.js';
import { useDeskViewModels } from '../hooks/useDeskViewModels.js';
import { unpackCreationDeskProps } from '../state/deskPropsContract.js';
import { saveCurrentSession, sessionSnapshotComparePayload } from '../runtime/studioShared.js';

export function CreationDesk({ sessionState, libraryState, providerState, onboardingState, deskActions }) {
  const unpackedProps = unpackCreationDeskProps({ sessionState, libraryState, providerState, onboardingState, deskActions });
  const {
    sessionId,
    activeWorkspace,
    selectedCase,
    selectedHistory,
    onResolveCase,
    apiKey,
    client,
    providerSettings,
    modelOptions,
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
    appendTemplateRequest,
    onAppendTemplateConsumed,
    firstRunRequest,
    onFirstRunRequestConsumed,
    focusSignal = 0,
    onOpenMobileRail,
    canClientGenerationFallback = false,
    theme = 'dark',
    appearance = null,
    currentLanguage = null,
    onAppearanceChange,
    onAppearanceReset,
    onThemeToggle,
    onLanguageToggle,
    onOpenFirstRun,
    language = 'zh-CN',
    t
  } = unpackedProps;

  const state = useCreationDeskState(unpackedProps);
  const {
    draftRef, currentSessionRef, sessionCreatedAtRef, generationRef, batchTaskResultsRef,
    maskEditorRef, composerThreadRef, lastSessionSnapshotPayloadRef, workPreviewRef,
    appliedRemoteSessionRef, commitCurrentSessionPatchRef,
    mode, setMode, prompt, setPrompt, model, setModel, aspect, setAspect,
    customSize, setCustomSize, quality, setQuality, resolutionTier, setResolutionTier,
    outputFormat, setOutputFormat, moderation, setModeration, countValue, setCount,
    videoModel, setVideoModel, videoAspect, setVideoAspect, videoDuration, setVideoDuration,
    videoFps, setVideoFps, videoMotion, setVideoMotion, videoStyle, setVideoStyle,
    videoQuality, setVideoQuality, negativePrompt, setNegativePrompt,
    videoReferenceFiles, setVideoReferenceFiles, setVideoReferencePreviews,
    status, setStatus, message, setMessage, results, setResults, videoResults, setVideoResults,
    resultBatchMeta, setResultBatchMeta, setVideoTask, setPreviewImage, setPreviewVideo,
    progress, setProgress, timing, setTiming, promptSuggestion, setPromptSuggestion,
    assistantMessages, setAssistantMessages, setActiveRecipeId, caseResolving, setCaseResolving,
    referenceItems, setReferenceItems, setReferencePreviews, setReferenceDropActive,
    setVideoDropActive, maskExportUrl, setMaskExportUrl, layoutSections, updateLayoutSections,
    showComposerForGeneration, workspaceFlowMode, workflowView, workflowCanvasActive,
    setRegenerateDialogOpen, setGenerationConfirmOpen, setGenerationConfirmTask,
    setCommandPaletteOpen, setConsistencyAnchors, maxConcurrency, setMaxConcurrency,
    maxConcurrencyRef, canvasView, setCanvasView, canvasViewport, setCanvasViewport,
    canvasDragRef, suppressCanvasClickRef, focusCanvasOnNodesBase, canvasNodes, setCanvasNodes,
    canvasNodesRef, canvasCustomLinks, setCanvasCustomLinks, selectedCanvasNodeId,
    setSelectedCanvasNodeId, canvasLinkDraft, setCanvasLinkDraft, canvasNodeMap, canvasEdges,
    canvasLinkPreview, selectedCanvasNode, canvasEditorNodeId, setCanvasEditorNodeId,
    canvasEditorPrompt, setCanvasEditorPrompt, canvasEditorMode, setCanvasEditorMode,
    pendingCanvasGenerate, setPendingCanvasGenerate, pendingCanvasReroll, setPendingCanvasReroll,
    pendingSuggestionGenerate, setPendingSuggestionGenerate, generationQueue, setGenerationQueue,
    generationQueueRef, generationQueueRunnerRef, generationQueueActiveCountRef,
    generationContextsRef, restoredQueueStartedRef, recoveredJobIdsRef,
    isReady, usesPlatformProvider, promptAssistantSettings, promptAssistantClient,
    currentImageProvider, currentGenerationPlan, currentEditPlan,
    imageAspectOptions, imageQualityOptions, imageModelOptions, syncedVideoModelOptions, videoModelOptions,
    hasSyncedVideoModels, consistencyAnchors
  } = state;

  const toggleLayoutSection = (key) => updateLayoutSections({ [key]: !layoutSections[key] });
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
  const switchWorkflowMode = (nextMode) => {
    if (nextMode !== workspaceFlowMode) updateLayoutSections({ flowMode: nextMode });
  };
  const switchWorkflowView = (nextView) => {
    if (nextView !== workflowView) updateLayoutSections({ workflowView: nextView });
  };
  const focusCanvasOnNodes = (nodes = canvasNodes, preferredId = selectedCanvasNodeId) => {
    focusCanvasOnNodesBase(nodes, preferredId);
  };
  const draftParameters = () => ({
    aspect, aspectRatio: aspect, customSize, size: state.size, quality, resolutionTier,
    outputFormat, moderation, count: countValue
  });
  const videoDraftParameters = () => ({
    videoModel, videoAspect, videoAspectRatio: videoAspect, videoDuration,
    duration: videoDuration, videoFps, fps: videoFps, videoMotion, videoStyle,
    videoQuality, negativePrompt
  });

  const sessionAutosave = useSessionAutosave((pending, publish) => {
    const snapshot = saveCurrentSession(pending);
    if (currentSessionRef.current === pending) currentSessionRef.current = snapshot;
    if (publish) {
      notifySessionSnapshotChange(snapshot, {
        encodePayload: sessionSnapshotComparePayload,
        lastEncodedRef: lastSessionSnapshotPayloadRef,
        onSessionSnapshot
      });
    }
  });

  const {
    addCanvasCustomLink,
    applyGenerationTaskSnapshot,
    applySessionSnapshot,
    frameCanvasNodes,
    appendCanvasNodes
  } = useDeskSnapshotHelpers({
    sessionContext: {
      sessionId, currentSessionRef, sessionCreatedAtRef, sessionAutosave, isAuthenticated,
      selectedCase, draftParameters, videoDraftParameters, generationQueue, generationQueueRef,
      commitCurrentSessionPatchRef
    },
    canvasState: {
      canvasPerformanceMode: state.canvasPerformanceMode, canvasNodes, canvasNodesRef,
      canvasNodeMap, canvasEdges, canvasCustomLinks, selectedCanvasNodeId,
      canvasEditorNodeId, canvasView, canvasViewport, workPreviewRef
    },
    draftState: {
      results, videoResults, resultBatchMeta, mode, prompt, model, aspect, customSize, quality,
      resolutionTier, outputFormat, moderation, countValue, videoModel, videoAspect,
      videoDuration, videoFps, videoMotion, videoStyle, videoQuality, negativePrompt,
      assistantMessages, promptSuggestion, status, message, progress, timing
    },
    setters: {
      setCanvasViewport, setCanvasNodes, setCanvasCustomLinks, setSelectedCanvasNodeId,
      setCanvasEditorNodeId, setCanvasLinkDraft, setCanvasView, setGenerationQueue,
      setMode, setPrompt, setModel, setAspect, setCustomSize, setQuality, setResolutionTier,
      setOutputFormat, setModeration, setCount, setVideoModel, setVideoAspect, setVideoDuration,
      setVideoFps, setVideoMotion, setVideoStyle, setVideoQuality, setNegativePrompt,
      setReferenceItems, setVideoReferenceFiles, setResults, setVideoResults, setResultBatchMeta,
      setAssistantMessages, setPromptSuggestion, setStatus, setMessage, setProgress, setTiming,
      updateLayoutSections
    },
    t
  });

  const { commitCurrentSessionPatch, commitGenerationQueue } = useDeskSessionSync({
    sessionContext: {
      sessionId, activeWorkspace, remoteSession, selectedHistory, sessionAutosave,
      videoModel, onSessionSnapshot, applySessionSnapshot
    },
    syncRefs: {
      currentSessionRef, appliedRemoteSessionRef, lastSessionSnapshotPayloadRef, generationQueueRef
    },
    setters: {
      setGenerationQueue, setMode, setPrompt, setModel, setAspect, setCustomSize, setQuality,
      setResolutionTier, setOutputFormat, setModeration, setCount, setVideoModel, setVideoAspect,
      setVideoDuration, setVideoFps, setVideoMotion, setVideoStyle, setVideoQuality,
      setNegativePrompt, setResults, setVideoResults, setResultBatchMeta, setCanvasNodes,
      setSelectedCanvasNodeId, setCanvasView, setStatus, setPromptSuggestion, setProgress, setMessage
    }
  });
  commitCurrentSessionPatchRef.current = commitCurrentSessionPatch;

  const canvasNodeActions = useCanvasNodeActions({
    selectedCanvasNode, selectedCanvasNodeId, canvasEditorNodeId, canvasEditorMode,
    canvasEditorPrompt, aspect, customSize, maskEditorRef, setSelectedCanvasNodeId,
    setCanvasEditorNodeId, setCanvasEditorMode, setCanvasEditorPrompt, setCanvasNodes,
    setCanvasCustomLinks, setCanvasLinkDraft, setReferenceItems, setMode, setPrompt,
    setAspect, setCustomSize, setPendingCanvasGenerate, setPendingCanvasReroll,
    setPreviewImage, setPreviewVideo, setStatus, setMessage, updateLayoutSections, t
  });

  const canvasInteraction = useCanvasInteraction({
    canvasView, setCanvasView, canvasNodes, setCanvasNodes, canvasNodeMap, canvasEdges,
    canvasCustomLinks, setCanvasCustomLinks, canvasLinkDraft, setCanvasLinkDraft,
    selectedCanvasNodeId, setSelectedCanvasNodeId, canvasDragRef, suppressCanvasClickRef,
    addCanvasCustomLink, selectCanvasNode: canvasNodeActions.selectCanvasNode, setStatus, setMessage, t
  });

  const deskReferences = useDeskReferences({
    mode, setMode, customSize, setAspect, setCustomSize, setQuality, setResolutionTier,
    setPrompt, setStatus, setMessage, imageAspectOptions, referenceItems, setReferenceItems,
    setReferencePreviews, videoReferenceFiles, setVideoReferenceFiles, setVideoReferencePreviews,
    maskExportUrl, setMaskExportUrl, detectedPngMeta: state.detectedPngMeta,
    setDetectedPngMeta: state.setDetectedPngMeta, t
  });

  const composedGenerationPrompt = () => {
    const currentPrompt = prompt.trim();
    if (!currentPrompt) return selectedCanvasNode?.prompt?.trim() || '';
    if (!selectedCanvasNode?.prompt) return currentPrompt;
    return composeCanvasContinuationPrompt(selectedCanvasNode, currentPrompt, { mode });
  };

  const promptAssistant = usePromptAssistant({
    promptAssistantClient, promptAssistantSettings, apiKey, isAuthenticated, selectedCase,
    selectedCanvasNode, mode, model, size: state.size, aspect, quality, resolutionTier,
    caseResolving, assistantMessages, setAssistantMessages, promptSuggestion, setPromptSuggestion,
    setPrompt, setStatus, setMessage, onRequireLogin, onOpenSettings, setPendingSuggestionGenerate,
    composedGenerationPrompt,
    assistantUserInstruction: () => prompt.trim(),
    assistantBasePrompt: () => selectedCanvasNode?.prompt?.trim() || '',
    draftParameters, videoDraftParameters, referenceItems, videoReferenceFiles, t
  });

  const enqueueGenerationRef = useRef(null);
  const autoTune = useAutoTuneSession({
    sessionId,
    workspaceFlowMode,
    canvasNodesRef,
    mode,
    prompt,
    aspect,
    size: state.size,
    quality,
    resolutionTier,
    imageQualityOptions,
    promptAssistantClient,
    promptAssistantSettings,
    apiKey,
    isAuthenticated,
    setPrompt,
    setQuality,
    setStatus,
    setMessage,
    onRequireLogin,
    onOpenSettings,
    enqueueGeneration: (overrides) => enqueueGenerationRef.current?.(overrides),
    t
  });

  const generationEngine = useDeskGenerationEngine({
    state: {
      sessionId, workspaceFlowMode, mode, prompt, model, aspect, customSize, size: state.size,
      quality, resolutionTier, outputFormat, moderation, countValue, videoModel, videoAspect,
      videoDuration, videoFps, videoMotion, videoStyle, videoQuality, negativePrompt,
      referenceItems, referenceFiles: referenceItems.map((item) => item.file), videoReferenceFiles,
      selectedCase, selectedCanvasNode, selectedCanvasNodeId, layoutSections, status, progress,
      caseResolving, autoRunActive: autoTune.enabled
    },
    providerRuntime: {
      providerSettings, apiKey, client, modelOptions, modelsStatus: unpackedProps.modelsStatus,
      hasSyncedVideoModels, usesPlatformProvider, isAuthenticated, remoteSessionReady, persistenceKey,
      canClientGenerationFallback, currentGenerationPlan, currentEditPlan
    },
    refs: {
      maskEditorRef, canvasNodesRef, generationRef, generationQueueRef, generationQueueRunnerRef,
      generationQueueActiveCountRef, generationContextsRef, recoveredJobIdsRef, batchTaskResultsRef,
      maxConcurrencyRef
    },
    callbacks: {
      setMaxConcurrency, commitGenerationQueue, applyGenerationTaskSnapshot, appendCanvasNodes,
      selectedCanvasReferenceFiles: canvasNodeActions.selectedCanvasReferenceFiles,
      composedGenerationPrompt, draftParameters, videoDraftParameters, showComposerForGeneration,
      setResults, setVideoResults, setResultBatchMeta, setVideoTask, setPrompt, setStatus,
      setProgress, setTiming, setMessage, onRequireLogin, onOpenSettings, onProfileRefresh, onHistoryAdd,
      onImageRoundComplete: autoTune.onImageRoundComplete,
      onImageRoundFailed: autoTune.onImageRoundFailed
    },
    t
  });
  enqueueGenerationRef.current = generationEngine.enqueueGeneration;

  const runRestoredQueueRef = useRef(generationEngine.runGenerationQueue);
  runRestoredQueueRef.current = generationEngine.runGenerationQueue;
  const focusNodesStateRef = useRef({ canvasNodes, selectedCanvasNodeId, focusCanvasOnNodes });
  focusNodesStateRef.current = { canvasNodes, selectedCanvasNodeId, focusCanvasOnNodes };

  useEffect(() => {
    if (restoredQueueStartedRef.current || !isReady) return;
    if (!hasRestorableLocalQueueTask(generationQueueRef.current)) return;
    restoredQueueStartedRef.current = true;
    setMessage(t('statusMessages.localQueueRestored', '已恢复刷新前的本地排队任务，正在继续执行。'));
    runRestoredQueueRef.current();
  }, [isReady, generationQueueRef, setMessage, t]);

  useEffect(() => {
    const thread = composerThreadRef.current;
    if (!layoutSections.bottomComposer || !thread) return;
    const frame = window.requestAnimationFrame(() => {
      thread.scrollTop = thread.scrollHeight;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [
    assistantMessages, promptSuggestion?.finalPrompt, promptSuggestion?.raw,
    status, progress.stage, generationQueue.length, layoutSections.bottomComposer, message,
    composerThreadRef
  ]);

  useEffect(() => {
    const current = focusNodesStateRef.current;
    if (!focusSignal || !current.canvasNodes.length) return;
    current.focusCanvasOnNodes(current.canvasNodes, current.selectedCanvasNodeId);
  }, [focusSignal]);

  useEffect(() => () => {
    generationRef.current.controller?.abort();
    for (const context of generationContextsRef.current.values()) {
      context.active = false;
      context.controller?.abort();
    }
    generationContextsRef.current.clear();
  }, [generationRef, generationContextsRef]);

  const openGenerationConfirm = (overrides = {}) => {
    const task = generationEngine.buildGenerationTask(overrides);
    if (!generationEngine.validateGenerationTask(task)) return;
    state.setGenerationConfirmTask(task);
    state.setGenerationConfirmOpen(true);
  };

  const templateCaseSync = useDeskTemplateAndCaseSync({
    props: {
      activeWorkspace, selectedCase, appendTemplateRequest, onAppendTemplateConsumed,
      firstRunRequest, onFirstRunRequestConsumed, onResolveCase,
      providerSettings, apiKey, isAuthenticated, modelOptions, onRequireLogin, language, t
    },
    state: {
      draftRef, mode, setMode, prompt, setPrompt, model, setModel, aspect, setAspect,
      customSize, setCustomSize, setQuality, setResolutionTier, setOutputFormat,
      setModeration, setCount, videoModel, setVideoModel, setVideoAspect, setVideoDuration,
      setVideoFps, setVideoMotion, setVideoStyle, setVideoQuality, setNegativePrompt,
      setSelectedCanvasNodeId, selectedCanvasNodeId, workspaceFlowMode, consistencyAnchors,
      setActiveRecipeId, setCaseResolving, setPromptSuggestion, setPreviewImage,
      setVideoResults, setVideoTask, setStatus, setMessage, updateLayoutSections,
      pendingCanvasGenerate, setPendingCanvasGenerate,
      pendingCanvasReroll, setPendingCanvasReroll,
      pendingSuggestionGenerate, setPendingSuggestionGenerate
    },
    actions: {
      buildGenerationTask: generationEngine.buildGenerationTask,
      enqueueGenerationTask: generationEngine.enqueueGenerationTask,
      enqueueIndependentImageBatch: generationEngine.enqueueIndependentImageBatch,
      openGenerationConfirm,
      closeCanvasEditor: canvasNodeActions.closeCanvasEditor
    },
    derived: {
      usesPlatformProvider, imageModelOptions, syncedVideoModelOptions,
      videoModelOptions, currentImageProvider
    }
  });

  const viewModels = useDeskViewModels({
    state: {
      ...state,
      autoTune,
      toggleLayoutSection,
      canvasPerformanceMode: state.canvasPerformanceMode
    },
    props: unpackedProps,
    actions: {
      switchWorkflowMode,
      switchWorkflowView,
      composerFolded,
      toggleComposerFold,
      foldComposerPanel,
      openComposerPanel,
      focusCanvasOnNodes,
      draftParameters,
      videoDraftParameters,
      frameCanvasNodes,
      ...generationEngine,
      ...promptAssistant,
      ...deskReferences,
      ...canvasNodeActions,
      ...canvasInteraction,
      ...templateCaseSync
    }
  });

  const deskClassName = `creationDesk ${
    workspaceFlowMode === 'single'
      ? 'singleFlowMode'
      : `canvasFlowMode ${workflowCanvasActive ? 'workflowCanvasMode' : 'workflowBoardMode'}`
  } ${layoutSections.references ? 'referencesOpen' : ''} ${
    layoutSections.bottomComposer ? 'composerOpen' : ''
  } ${viewModels.composerThreadHasContent ? 'composerHasThread' : ''} ${
    layoutSections.composerParameters === false ? 'composerParamsCollapsed' : ''
  } paramRailCollapsed ${composerFolded ? 'composerFolded' : ''}`;

  return (
    <section className={deskClassName}>
      <GenerationQueueDock
        items={workspaceFlowMode === 'single'
          ? viewModels.activeGenerationQueueItems.filter((item) => item.status !== 'done')
          : viewModels.activeGenerationQueueItems}
        t={t}
        formatError={generationErrorMessage}
        onAcknowledge={generationEngine.acknowledgeGenerationTask}
        onCancel={generationEngine.cancelGenerationTask}
        onRetry={generationEngine.retryGenerationTask}
        concurrency={maxConcurrency}
        maxConcurrency={maxConcurrency}
        onConcurrencyChange={generationEngine.handleConcurrencyChange}
        onClearCompleted={generationEngine.clearCompletedQueueTasks}
      />
      <div
        ref={workPreviewRef}
        className={`workPreview infiniteCanvas ${
          workspaceFlowMode === 'single'
            ? 'singleGenerationPreview'
            : workflowCanvasActive ? 'canvasGenerationPreview' : 'workflowBoardPreview'
        } ${viewModels.hasPrimaryResult ? 'hasResult' : ''} ${state.canvasPerformanceMode ? 'performanceMode' : ''}`}
        onPointerDown={workflowCanvasActive ? canvasInteraction.startCanvasPan : undefined}
        onPointerMove={workflowCanvasActive ? canvasInteraction.moveCanvasPan : undefined}
        onPointerUp={workflowCanvasActive ? canvasInteraction.endCanvasPan : undefined}
        onPointerCancel={workflowCanvasActive ? canvasInteraction.endCanvasPan : undefined}
        onWheel={workflowCanvasActive ? canvasInteraction.handleCanvasWheel : undefined}
      >
        <div className="workbenchTopControls">
          <div className="workbenchTopLeft">
            {onOpenMobileRail ? (
              <button type="button" className="mobileMenuButton" onClick={onOpenMobileRail} aria-label={t('topbar.menu', '导航菜单')}>
                <Menu size={18} />
              </button>
            ) : null}
            <WorkflowModeSwitch activeMode={workspaceFlowMode} onChange={switchWorkflowMode} t={t} />
            {workspaceFlowMode === 'canvas' ? (
              <WorkflowViewSwitch activeView={workflowView} onChange={switchWorkflowView} t={t} />
            ) : (
              <WorkbenchModeSwitch
                activeWorkspace={activeWorkspace === 'video' ? 'video' : 'image'}
                onChange={viewModels.switchWorkbenchMode}
                t={t}
              />
            )}
          </div>
          <div className="workbenchTopRight">
            <CommandKButton
              label={t('commandPalette.button', '命令')}
              onTrigger={() => setCommandPaletteOpen(true)}
            />
            <TopUtilityActions
              theme={theme}
              appearance={appearance}
              currentLanguage={currentLanguage}
              onOpenFirstRun={onOpenFirstRun}
              onLanguageToggle={onLanguageToggle}
              onThemeToggle={onThemeToggle}
              onAppearanceChange={onAppearanceChange}
              onAppearanceReset={onAppearanceReset}
              t={t}
            />
            <Tooltip side="bottom" content={t('settings.title', '设置')}>
              <button type="button" className="workbenchTopUtilityBtn isIconUtility isMobileOnlyUtility" data-action="top-settings" aria-label={t('settings.title', '设置')} onClick={onOpenSettings}>
                <KeyRound size={15} />
              </button>
            </Tooltip>
            {STUDIO_STANDALONE && !isAuthenticated ? (
              <Tooltip side="bottom" content={t('topbar.login', '登录')}>
                <button type="button" className="workbenchTopUtilityBtn isIconUtility isMobileOnlyUtility" data-action="top-login" aria-label={t('topbar.login', '登录')} onClick={() => onRequireLogin()}>
                  <LogIn size={15} />
                </button>
              </Tooltip>
            ) : null}
          </div>
        </div>
        {workspaceFlowMode === 'canvas' ? (
          <DeskCanvasStage
            workflowCanvasActive={workflowCanvasActive}
            t={t}
            canvasPlaneProps={viewModels.canvasPlaneProps}
            storyboardProps={viewModels.storyboardProps}
          />
        ) : (
          <StudioErrorBoundary scope="panel" t={t}>
            <SingleGenerationWorkspace {...viewModels.singleWorkspaceProps} />
          </StudioErrorBoundary>
        )}
      </div>
      {workspaceFlowMode === 'canvas' ? (
        <DeskCanvasPanels
          t={t}
          rightContextProps={viewModels.rightContextProps}
          parameterDrawerProps={viewModels.parameterDrawerProps}
          composerSectionProps={viewModels.composerSectionProps}
        />
      ) : null}
      <StudioDeskOverlays
        dialogState={{
          regenerateDialogOpen: viewModels.regenerateDialogOpen,
          setRegenerateDialogOpen
        }}
        paletteState={{
          commandPaletteOpen: viewModels.commandPaletteOpen,
          setCommandPaletteOpen,
          paletteCommands: viewModels.paletteCommands
        }}
        mediaPreviewState={{
          compareState: viewModels.compareState,
          setCompareState: viewModels.setCompareState,
          previewImage: viewModels.previewImage,
          setPreviewImage,
          previewVideo: viewModels.previewVideo,
          setPreviewVideo,
          outputFormat,
          currentDownloadMeta: state.currentDownloadMeta,
          handleShareResult: viewModels.handleShareResult
        }}
        confirmBundle={{
          generationConfirmOpen: viewModels.generationConfirmOpen,
          generationConfirmTask: viewModels.generationConfirmTask,
          regenerateProps: viewModels.regenerateProps,
          generationConfirmProps: viewModels.generationConfirmProps
        }}
        t={t}
      />
    </section>
  );
}
