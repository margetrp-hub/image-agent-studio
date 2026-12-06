import { useEffect, useRef, useState } from 'react';
import { loadSession } from '../../aiGatewayClient';
import { buildCanvasContinuationPlan } from '../generation/promptComposition.js';
import { createHistoryClient } from '../runtime/clients.js';
import { IMAGE_MODELS, VIDEO_MODELS } from '../runtime/studioShared.js';
import { clearDraft } from '../storage/draftStorage.js';
import { clampCountForProvider } from '../providers/index.js';
import { createGenerationTaskId } from '../util/generationJobs.js';
import {
  normalizeAspect,
  normalizeCount,
  normalizeModeration,
  normalizeOutputFormat,
  normalizeQuality,
  normalizeResolutionTier,
  normalizeSize,
  sizeFromAspect
} from '../util/imageOptions.js';
import { recipeDisplayPrompt, stripCreativeRecipePrompt } from '../util/recipes.js';
import { connectionReady } from '../util/studioHelpers.js';
import { templatePreviewImage } from '../util/templates.js';
import {
  normalizeVideoAspect,
  normalizeVideoDuration,
  normalizeVideoFps,
  normalizeVideoMotion,
  normalizeVideoQuality,
  normalizeVideoStyle
} from '../util/videoOptions.js';

function casePromptKey(item) {
  if (!item) return '';
  return `${item.kind || 'case'}:${item.id ?? item.title ?? item.promptPreview ?? ''}`;
}

/**
 * Synchronizes template/preset/first-run selection, provider model alignment,
 * staged canvas reroll triggers, and storyboard workflow batch actions.
 */
export function useDeskTemplateAndCaseSync({
  props,
  state,
  actions,
  derived
}) {
  const {
    activeWorkspace, selectedCase, appendTemplateRequest, onAppendTemplateConsumed,
    firstRunRequest, onFirstRunRequestConsumed, onResolveCase,
    providerSettings, apiKey, isAuthenticated, modelOptions, onRequireLogin, language, t
  } = props;
  const {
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
  } = state;
  const {
    buildGenerationTask, enqueueGenerationTask, enqueueIndependentImageBatch,
    openGenerationConfirm, closeCanvasEditor
  } = actions;
  const {
    usesPlatformProvider, imageModelOptions, syncedVideoModelOptions,
    videoModelOptions, currentImageProvider
  } = derived;

  const handledFirstRunRequestRef = useRef('');
  const resolvingCaseRef = useRef({ id: 0 });
  const appliedCasePromptRef = useRef({ key: '', prompt: '' });
  const [pendingFirstRunRequest, setPendingFirstRunRequest] = useState(null);

  const syncActionsRef = useRef({});
  const templateStatusTimerRef = useRef(null);

  useEffect(() => () => {
    if (templateStatusTimerRef.current) {
      window.clearTimeout(templateStatusTimerRef.current);
      templateStatusTimerRef.current = null;
    }
  }, []);
  syncActionsRef.current = {
    onAppendTemplateConsumed, onFirstRunRequestConsumed, onResolveCase,
    buildGenerationTask, enqueueGenerationTask, enqueueIndependentImageBatch,
    openGenerationConfirm, closeCanvasEditor, onRequireLogin, updateLayoutSections,
    setMode, setPrompt, setModel, setAspect, setCustomSize, setQuality, setResolutionTier,
    setOutputFormat, setModeration, setCount, setVideoModel, setVideoAspect, setVideoDuration,
    setVideoFps, setVideoMotion, setVideoStyle, setVideoQuality, setNegativePrompt,
    setSelectedCanvasNodeId, setCaseResolving, setPromptSuggestion, setPreviewImage,
    setVideoResults, setVideoTask, setStatus, setMessage,
    setPendingCanvasGenerate, setPendingCanvasReroll, setPendingSuggestionGenerate, t
  };

  function applySelectedCasePrompt(item, nextPrompt) {
    const key = casePromptKey(item);
    const value = nextPrompt || '';
    appliedCasePromptRef.current = { key, prompt: value };
  }

  useEffect(() => {
    const requestId = String(firstRunRequest?.id || '');
    if (!requestId || handledFirstRunRequestRef.current === requestId) return;
    const act = syncActionsRef.current;
    setPendingFirstRunRequest(firstRunRequest.generate === false ? null : firstRunRequest);
    act.setMode(firstRunRequest.mode || 'image');
    act.setPrompt(firstRunRequest.prompt || '');
    act.setModel(firstRunRequest.model || providerSettings.imageGenerationModel || IMAGE_MODELS[0]);
    if (firstRunRequest.mode === 'video') act.setVideoModel(firstRunRequest.model);
    act.setCount(1);
    act.setSelectedCanvasNodeId('');
    act.updateLayoutSections({
      flowMode: 'single',
      bottomComposer: true,
      composerFolded: false,
      composerParameters: false
    });
    if (firstRunRequest.generate === false) {
      handledFirstRunRequestRef.current = requestId;
      act.onFirstRunRequestConsumed?.(requestId);
    }
  }, [firstRunRequest, providerSettings.imageGenerationModel]);

  useEffect(() => {
    const requestId = String(pendingFirstRunRequest?.id || '');
    if (!requestId || handledFirstRunRequestRef.current === requestId) return;
    if (workspaceFlowMode !== 'single' || mode !== 'image') return;
    if (prompt !== pendingFirstRunRequest.prompt || model !== pendingFirstRunRequest.model) return;
    if (!connectionReady(providerSettings, apiKey, isAuthenticated)) return;
    const act = syncActionsRef.current;
    handledFirstRunRequestRef.current = requestId;
    const task = act.buildGenerationTask({
      mode: 'image',
      prompt: pendingFirstRunRequest.prompt,
      rawPrompt: pendingFirstRunRequest.prompt,
      model: pendingFirstRunRequest.model,
      count: 1,
      referenceItems: [],
      selectedCanvasNodeId: ''
    });
    setPendingFirstRunRequest(null);
    act.onFirstRunRequestConsumed?.(requestId);
    act.enqueueIndependentImageBatch(task);
  }, [
    pendingFirstRunRequest,
    workspaceFlowMode,
    mode,
    prompt,
    model,
    providerSettings,
    apiKey,
    isAuthenticated
  ]);

  useEffect(() => {
    const act = syncActionsRef.current;
    if (activeWorkspace === 'video') {
      act.setMode('video');
      return;
    }
    if (mode === 'video') act.setMode('image');
  }, [activeWorkspace, mode]);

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
  }, [selectedCase, draftRef, onResolveCase, setMode, setVideoAspect, setVideoDuration, setVideoFps, setVideoMotion, setVideoStyle, setVideoQuality, setPromptSuggestion, setPreviewImage, setVideoResults, setVideoTask, setCaseResolving, setNegativePrompt, updateLayoutSections, setStatus, setMessage, setPrompt, setModel, setAspect, setCustomSize, setQuality, setResolutionTier, setOutputFormat, setModeration, setCount, setVideoModel, t]);

  useEffect(() => {
    if (!appendTemplateRequest?.prompt) return;
    const act = syncActionsRef.current;
    act.setPrompt(appendTemplateRequest.prompt.trim());
    act.updateLayoutSections({ bottomComposer: true, composerFolded: false });
    act.setStatus('success');
    act.setMessage(act.t('statusMessages.templateLoaded', '已载入独立提示词，可继续编辑。'));
    if (templateStatusTimerRef.current) {
      window.clearTimeout(templateStatusTimerRef.current);
    }
    templateStatusTimerRef.current = window.setTimeout(() => {
      templateStatusTimerRef.current = null;
      syncActionsRef.current.setStatus?.((current) => (current === 'success' ? 'idle' : current));
    }, 1200);
    act.onAppendTemplateConsumed?.(appendTemplateRequest.id);
  }, [appendTemplateRequest]);

  useEffect(() => {
    const act = syncActionsRef.current;
    if (firstRunRequest?.generate === false && firstRunRequest.mode !== 'video' && imageModelOptions.some((item) => item.id === firstRunRequest.model)) {
      act.setModel(firstRunRequest.model);
      return;
    }
    if (!imageModelOptions.some((item) => item.id === model)) {
      act.setModel(imageModelOptions[0]?.id || (usesPlatformProvider ? '' : IMAGE_MODELS[0]));
    }
  }, [modelOptions?.image, usesPlatformProvider, mode, model, imageModelOptions, firstRunRequest]);

  useEffect(() => {
    const act = syncActionsRef.current;
    if (usesPlatformProvider) {
      if (firstRunRequest?.generate === false && firstRunRequest.mode === 'video' && videoModelOptions.some((item) => item.id === firstRunRequest.model)) {
        act.setVideoModel(firstRunRequest.model);
        return;
      }
      if (!videoModelOptions.some((item) => item.id === videoModel)) act.setVideoModel(videoModelOptions[0]?.id || '');
      return;
    }
    if (syncedVideoModelOptions.length && !syncedVideoModelOptions.some((item) => item.id === videoModel)) {
      act.setVideoModel(syncedVideoModelOptions[0].id);
    }
  }, [modelOptions?.video, usesPlatformProvider, videoModel, videoModelOptions, syncedVideoModelOptions, firstRunRequest]);

  useEffect(() => {
    if (!pendingCanvasGenerate) return;
    if (selectedCanvasNodeId !== pendingCanvasGenerate.nodeId) return;
    if (mode !== pendingCanvasGenerate.mode) return;
    if (prompt !== pendingCanvasGenerate.prompt) return;
    const act = syncActionsRef.current;
    act.setPendingCanvasGenerate(null);
    act.closeCanvasEditor();
    act.openGenerationConfirm({
      mode: pendingCanvasGenerate.mode,
      prompt: pendingCanvasGenerate.prompt,
      rawPrompt: pendingCanvasGenerate.rawPrompt,
      workflow: pendingCanvasGenerate.workflow,
      referenceItems: pendingCanvasGenerate.referenceItems,
      referencesOpen: pendingCanvasGenerate.referencesOpen,
      selectedCanvasNodeId: pendingCanvasGenerate.nodeId,
      selectedCanvasNodeSnapshot: pendingCanvasGenerate.selectedCanvasNodeSnapshot
    });
  }, [pendingCanvasGenerate, selectedCanvasNodeId, mode, prompt]);

  useEffect(() => {
    if (!pendingCanvasReroll) return;
    if (selectedCanvasNodeId !== pendingCanvasReroll.nodeId) return;
    if (mode !== 'image') return;
    if (prompt !== pendingCanvasReroll.prompt) return;
    if (sizeFromAspect(aspect, customSize) !== pendingCanvasReroll.size) return;
    const act = syncActionsRef.current;
    act.setPendingCanvasReroll(null);
    act.openGenerationConfirm({
      mode: 'image',
      prompt: pendingCanvasReroll.prompt,
      rawPrompt: pendingCanvasReroll.rawPrompt,
      workflow: pendingCanvasReroll.workflow,
      referenceItems: [],
      referencesOpen: false,
      selectedCanvasNodeId: pendingCanvasReroll.nodeId,
      selectedCanvasNodeSnapshot: pendingCanvasReroll.selectedCanvasNodeSnapshot
    });
  }, [pendingCanvasReroll, selectedCanvasNodeId, mode, prompt, aspect, customSize]);

  useEffect(() => {
    if (!pendingSuggestionGenerate) return;
    if (prompt !== pendingSuggestionGenerate.prompt) return;
    const act = syncActionsRef.current;
    act.setPendingSuggestionGenerate(null);
    act.openGenerationConfirm();
  }, [pendingSuggestionGenerate, prompt]);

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

  function applyWorkflowAnchorsToPrompt(anchorText) {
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
  }

  function prepareWorkflowImageBatch(anchorText = '') {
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
  }

  function enqueueWorkflowVideoBatch(nodes) {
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
  }

  return {
    applySelectedCasePrompt,
    applyCreativeRecipe,
    applyPromptPreset,
    applyWorkflowAnchorsToPrompt,
    prepareWorkflowImageBatch,
    enqueueWorkflowVideoBatch
  };
}
