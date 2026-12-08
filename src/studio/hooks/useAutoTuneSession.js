import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { loadSession } from '../../aiGatewayClient.js';
import { resolveProviderRequest } from '../generation/modelSync.js';
import { createHistoryClient } from '../runtime/clients.js';
import { isProtectedStudioAsset } from '../util/assets.js';
import {
  AUTO_TUNE_FOCUS_TAGS,
  buildCritiqueRequirementsText,
  compressImageUrlForCritique,
  decideNextAutoRunStep,
  loadAutoTunePrefs,
  normalizeAutoTuneConfig,
  pickLatestCanvasContinuationNode,
  saveAutoTunePrefs
} from '../util/autoTune.js';
import { usesGatewayAccount } from '../util/providerSettings.js';
import { RESOLUTION_TIER_LABELS } from '../util/resultFiles.js';
import { connectionReady, providerSetupMessage } from '../util/studioHelpers.js';
import { pushStudioToast } from '../util/toastBus.js';

function currentLocaleCode() {
  if (typeof document !== 'undefined') {
    const lang = String(document.documentElement?.lang || '').toLowerCase();
    if (lang.startsWith('en')) return 'en';
  }
  return 'zh';
}

/**
 * Manages continuous generation and AI critique auto-tune loops,
 * single-step result critique, prompt/parameter patching, and circuit breakers.
 */
export function useAutoTuneSession({
  sessionId = '',
  workspaceFlowMode = 'canvas',
  canvasNodesRef = null,
  mode,
  prompt,
  aspect,
  size,
  quality,
  resolutionTier,
  imageQualityOptions = [],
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
  enqueueGeneration,
  t
}) {
  const [config, setConfig] = useState(() => normalizeAutoTuneConfig({
    ...loadAutoTunePrefs(),
    mode: 'off'
  }));
  const [isLoopRunning, setIsLoopRunning] = useState(false);
  const [isCritiquing, setIsCritiquing] = useState(false);
  const [currentRound, setCurrentRound] = useState(0);
  const [phase, setPhase] = useState('idle');
  const [statusMessage, setStatusMessage] = useState('');
  const [latestCritique, setLatestCritique] = useState(null);
  const [history, setHistory] = useState([]);
  const [critiqueError, setCritiqueError] = useState('');

  const runSeqRef = useRef(0);
  const roundCounterRef = useRef(0);
  const stoppedAtRef = useRef(0);
  const nextTimerRef = useRef(null);
  const critiqueAbortRef = useRef(null);
  const prevSessionIdRef = useRef(sessionId);

  const configRef = useRef(config);
  configRef.current = config;

  const platformBlocked = Boolean(promptAssistantSettings?.apiKeySource === 'platform');
  const videoBlocked = mode === 'video';
  const canAutoTune = !platformBlocked && !videoBlocked;

  const runtimeRef = useRef({});
  runtimeRef.current = {
    sessionId,
    workspaceFlowMode,
    canvasNodesRef,
    mode,
    prompt,
    aspect,
    size,
    quality,
    resolutionTier,
    imageQualityOptions,
    platformBlocked,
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
    enqueueGeneration,
    t
  };

  const abortPendingCycle = useCallback(() => {
    runSeqRef.current += 1;
    if (nextTimerRef.current) {
      window.clearTimeout(nextTimerRef.current);
      nextTimerRef.current = null;
    }
    if (critiqueAbortRef.current) {
      critiqueAbortRef.current.abort();
      critiqueAbortRef.current = null;
    }
  }, []);

  useEffect(() => () => {
    abortPendingCycle();
  }, [abortPendingCycle]);

  useEffect(() => {
    saveAutoTunePrefs(config);
  }, [config.maxRounds, config.targetScore, config.focusTags, config.autoApplyQuality]);

  useEffect(() => {
    if (prevSessionIdRef.current === sessionId) return;
    prevSessionIdRef.current = sessionId;
    abortPendingCycle();
    roundCounterRef.current = 0;
    stoppedAtRef.current = 0;
    setIsLoopRunning(false);
    setIsCritiquing(false);
    setCurrentRound(0);
    setPhase('idle');
    setStatusMessage('');
    setLatestCritique(null);
    setHistory([]);
    setCritiqueError('');
  }, [sessionId, abortPendingCycle]);

  useEffect(() => {
    if (videoBlocked && configRef.current.mode !== 'off') {
      abortPendingCycle();
      setConfig((prev) => ({ ...prev, mode: 'off' }));
      setIsLoopRunning(false);
      setIsCritiquing(false);
      setPhase('idle');
      setStatusMessage(runtimeRef.current.t('autoTune.videoUnsupported', '视频模式暂不支持自动连续与 AI 审片。'));
    } else if (platformBlocked && configRef.current.mode === 'auto-tune') {
      abortPendingCycle();
      setConfig((prev) => ({ ...prev, mode: 'off' }));
      setIsLoopRunning(false);
      setIsCritiquing(false);
      setPhase('idle');
      setStatusMessage(runtimeRef.current.t('autoTune.platformUnsupported', '平台供应商暂不支持 AI 审片调优，请前往「设置 → 助手配置（独立）」配置助手供应商，或使用连续工作模式。'));
    }
  }, [videoBlocked, platformBlocked, abortPendingCycle]);

  const setAutoTuneMode = useCallback((nextMode) => {
    const rt = runtimeRef.current;
    const normalized = ['off', 'continuous', 'auto-tune'].includes(nextMode) ? nextMode : 'off';
    if (normalized !== 'off' && rt.mode === 'video') {
      setStatusMessage(rt.t('autoTune.videoUnsupported', '视频模式暂不支持自动连续与 AI 审片。'));
      return;
    }
    if (normalized === 'auto-tune' && rt.platformBlocked) {
      const msg = rt.t('autoTune.platformUnsupported', '平台供应商暂不支持 AI 审片调优，请前往「设置 → 助手配置（独立）」配置助手供应商，或使用连续工作模式。');
      setStatusMessage(msg);
      setCritiqueError(msg);
      rt.setStatus?.('error');
      rt.setMessage?.(msg);
      rt.onOpenSettings?.();
      return;
    }
    abortPendingCycle();
    roundCounterRef.current = 0;
    stoppedAtRef.current = 0;
    setIsLoopRunning(false);
    setIsCritiquing(false);
    setCritiqueError('');
    setCurrentRound(0);
    setPhase('idle');
    setStatusMessage('');
    setConfig((prev) => ({ ...prev, mode: normalized }));
  }, [abortPendingCycle]);

  const setMaxRounds = useCallback((value) => {
    setConfig((prev) => normalizeAutoTuneConfig({ ...prev, maxRounds: value }));
  }, []);

  const setTargetScore = useCallback((value) => {
    setConfig((prev) => normalizeAutoTuneConfig({ ...prev, targetScore: value }));
  }, []);

  const setRequirements = useCallback((value) => {
    setConfig((prev) => normalizeAutoTuneConfig({ ...prev, requirements: value }));
  }, []);

  const toggleFocusTag = useCallback((tag) => {
    if (!AUTO_TUNE_FOCUS_TAGS.includes(tag)) return;
    setConfig((prev) => {
      const exists = prev.focusTags.includes(tag);
      const nextTags = exists ? prev.focusTags.filter((item) => item !== tag) : [...prev.focusTags, tag];
      return normalizeAutoTuneConfig({ ...prev, focusTags: nextTags });
    });
  }, []);

  const setAutoApplyQuality = useCallback((value) => {
    setConfig((prev) => normalizeAutoTuneConfig({ ...prev, autoApplyQuality: Boolean(value) }));
  }, []);

  const stopAutoRun = useCallback(() => {
    const rt = runtimeRef.current;
    abortPendingCycle();
    stoppedAtRef.current = Date.now();
    roundCounterRef.current = 0;
    setIsLoopRunning(false);
    setIsCritiquing(false);
    setPhase('stopped');
    setStatusMessage(rt.t('autoTune.stoppedHint', '已停止连续任务。'));
  }, [abortPendingCycle]);

  const dismissCritique = useCallback(() => {
    setLatestCritique(null);
    setCritiqueError('');
  }, []);

  const buildTagLabels = (translate) => ({
    clarity: translate('autoTune.tags.clarity', '清晰度'),
    composition: translate('autoTune.tags.composition', '构图'),
    hands: translate('autoTune.tags.hands', '手部细节'),
    text: translate('autoTune.tags.text', '文字准确'),
    lighting: translate('autoTune.tags.lighting', '光影层次'),
    color: translate('autoTune.tags.color', '色彩质感')
  });

  const buildCanvasContinuationOverrides = () => {
    const rt = runtimeRef.current;
    if (rt.workspaceFlowMode !== 'canvas') return {};
    const latestNode = pickLatestCanvasContinuationNode(rt.canvasNodesRef?.current);
    if (!latestNode?.id) return {};
    return {
      selectedCanvasNodeId: latestNode.id,
      selectedCanvasNodeSnapshot: { ...latestNode }
    };
  };

  const runSingleCritique = useCallback(async ({
    url,
    basePrompt,
    round = 1,
    maxRounds = 3,
    meta = {},
    signal
  }) => {
    const rt = runtimeRef.current;
    const cfg = configRef.current;
    const matchingNode = Array.isArray(rt.canvasNodesRef?.current)
      ? [...rt.canvasNodesRef.current].reverse().find((node) => node?.url === url || node?.persistedUrl === url)
      : null;
    const fallbackUrls = [
      ...(Array.isArray(meta?.fallbackUrls) ? meta.fallbackUrls : []),
      matchingNode?.persistedUrl,
      matchingNode?.fallbackUrl,
      matchingNode?.url
    ].filter(Boolean);
    const historyClient = createHistoryClient({ session: loadSession() });
    const compressedUrl = await compressImageUrlForCritique(url, {
      fallbackUrls,
      resolveProtectedUrl: (candidate) => (
        isProtectedStudioAsset(candidate) ? historyClient.resolveAssetUrl(candidate) : candidate
      )
    });
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const isDataImage = /^data:image\/[a-z0-9.+-]+;base64,/i.test(compressedUrl);
    const isHttpImage = /^https?:\/\//i.test(compressedUrl);
    if (!isDataImage && !isHttpImage) {
      throw new Error(rt.t('autoTune.imageUnreadable', '当前图片资源已失效或无法读取，请重新生成或从历史图库重新打开后再试。'));
    }
    const providerRequest = resolveProviderRequest(rt.promptAssistantSettings, rt.apiKey);
    const requirementsText = buildCritiqueRequirementsText({
      requirements: cfg.requirements,
      focusTags: cfg.focusTags,
      tagLabels: buildTagLabels(rt.t)
    });
    const resTier = meta?.resolutionTier || rt.resolutionTier;
    const result = await rt.promptAssistantClient.critiqueGeneratedImage({
      ...providerRequest,
      model: rt.promptAssistantSettings.responsesModel,
      imageDataUrl: isDataImage ? compressedUrl : '',
      imageUrl: isHttpImage ? compressedUrl : '',
      prompt: basePrompt,
      requirements: requirementsText,
      targetScore: cfg.targetScore,
      round,
      maxRounds,
      aspectRatio: meta?.aspectRatio || rt.aspect,
      size: meta?.size || rt.size,
      quality: meta?.quality || rt.quality,
      resolutionTier: RESOLUTION_TIER_LABELS[resTier] || resTier || '',
      language: currentLocaleCode(),
      signal
    });
    return {
      ...result,
      round,
      imageUrl: url,
      basePrompt,
      timestamp: Date.now()
    };
  }, []);

  const onImageRoundFailed = useCallback(({ reason = 'failed' } = {}) => {
    if (!isLoopRunning && configRef.current.mode === 'off') return;
    abortPendingCycle();
    setIsLoopRunning(false);
    setIsCritiquing(false);
    setPhase(reason === 'stopped' ? 'stopped' : 'error');
    if (reason === 'stopped') {
      setStatusMessage(runtimeRef.current.t('autoTune.stoppedHint', '已停止连续任务。'));
    }
  }, [isLoopRunning, abortPendingCycle]);

  const onImageRoundComplete = useCallback(async ({
    urls = [],
    basePrompt = '',
    generationMeta = {},
    roundMode = 'image',
    fromAutoTune = false,
    task = null
  } = {}) => {
    const rt = runtimeRef.current;
    const cfg = configRef.current;
    if (cfg.mode === 'off' || roundMode === 'video' || !Array.isArray(urls) || !urls.length) return;
    if (generationMeta?.batchTotal > 1 && (Number(generationMeta.batchIndex || 0) + 1) < generationMeta.batchTotal) {
      return;
    }

    const isAutoTuneContinuation = Boolean(fromAutoTune || task?.fromAutoTune);
    const taskCreatedAt = Date.parse(generationMeta?.createdAt || '') || 0;
    if (!isAutoTuneContinuation && stoppedAtRef.current && taskCreatedAt && taskCreatedAt <= stoppedAtRef.current) {
      return;
    }
    if (!isAutoTuneContinuation) {
      roundCounterRef.current = 1;
      stoppedAtRef.current = 0;
      setHistory([]);
    }
    const activeSeq = runSeqRef.current;
    const roundNum = Math.max(1, Number(task?.autoTuneRound || 0) || roundCounterRef.current || 1);
    roundCounterRef.current = roundNum;
    setCurrentRound(roundNum);

    if (cfg.mode === 'continuous') {
      const decision = decideNextAutoRunStep({
        mode: 'continuous',
        round: roundNum,
        maxRounds: cfg.maxRounds,
        basePrompt
      });
      if (decision.action !== 'continue') {
        setIsLoopRunning(false);
        setPhase('converged');
        setStatusMessage(rt.t('autoTune.continuousDone', '连续生成已完成（共 {count} 轮）。', { count: roundNum }));
        return;
      }
      setIsLoopRunning(true);
      setPhase('scheduled');
      setStatusMessage(rt.t('autoTune.schedulingNext', '第 {round}/{max} 轮已完成，即将继续下一轮...', {
        round: roundNum,
        max: cfg.maxRounds
      }));
      nextTimerRef.current = window.setTimeout(() => {
        nextTimerRef.current = null;
        if (runSeqRef.current !== activeSeq || configRef.current.mode !== 'continuous') return;
        roundCounterRef.current = decision.nextRound;
        setCurrentRound(decision.nextRound);
        setPhase('generating');
        const enqueued = rt.enqueueGeneration?.({
          prompt: decision.nextPrompt,
          rawPrompt: decision.nextPrompt,
          preservePrompt: true,
          fromAutoTune: true,
          autoTuneRound: decision.nextRound,
          ...buildCanvasContinuationOverrides()
        });
        if (!enqueued) {
          setIsLoopRunning(false);
          setPhase('error');
        }
      }, 500);
      return;
    }

    if (cfg.mode === 'auto-tune') {
      if (rt.platformBlocked) {
        const msg = rt.t('autoTune.platformUnsupported', '平台供应商暂不支持 AI 审片调优，请前往「设置 → 助手配置（独立）」配置助手供应商，或使用连续工作模式。');
        setIsLoopRunning(false);
        setPhase('error');
        setCritiqueError(msg);
        rt.setStatus?.('error');
        rt.setMessage?.(msg);
        rt.onOpenSettings?.();
        return;
      }
      if (usesGatewayAccount(rt.promptAssistantSettings) && !rt.isAuthenticated) {
        setIsLoopRunning(false);
        setPhase('error');
        rt.onRequireLogin?.();
        return;
      }
      const providerRequest = resolveProviderRequest(rt.promptAssistantSettings, rt.apiKey);
      if (!connectionReady(rt.promptAssistantSettings, rt.apiKey, rt.isAuthenticated)) {
        setIsLoopRunning(false);
        setPhase('error');
        setCritiqueError(providerSetupMessage(rt.promptAssistantSettings, providerRequest, rt.t));
        return;
      }

      const controller = new AbortController();
      critiqueAbortRef.current = controller;
      setIsLoopRunning(true);
      setIsCritiquing(true);
      setCritiqueError('');
      setPhase('critiquing');
      setStatusMessage(rt.t('autoTune.critiquingRound', '正在对第 {round} 轮结果进行 AI 审片...', { round: roundNum }));

      try {
        const critiqueRecord = await runSingleCritique({
          url: urls[0],
          basePrompt,
          round: roundNum,
          maxRounds: cfg.maxRounds,
          meta: generationMeta,
          signal: controller.signal
        });
        if (runSeqRef.current !== activeSeq || controller.signal.aborted) return;

        critiqueAbortRef.current = null;
        setIsCritiquing(false);
        setLatestCritique(critiqueRecord);
        setHistory((prev) => [...prev, critiqueRecord].slice(-8));

        const decision = decideNextAutoRunStep({
          mode: 'auto-tune',
          round: roundNum,
          maxRounds: cfg.maxRounds,
          targetScore: cfg.targetScore,
          critique: critiqueRecord,
          basePrompt,
          autoApplyQuality: cfg.autoApplyQuality,
          allowedQualities: rt.imageQualityOptions
        });

        if (decision.action !== 'continue') {
          setIsLoopRunning(false);
          if (decision.reason === 'target_reached') {
            setPhase('converged');
            setStatusMessage(rt.t('autoTune.targetReached', '第 {round} 轮已达标（{score} 分），自动调优完成！', {
              round: roundNum,
              score: critiqueRecord.score
            }));
          } else {
            setPhase('stopped');
            setStatusMessage(rt.t('autoTune.maxRoundsReached', '已达到最大调优轮数（{max} 轮），当前得分 {score} 分。', {
              max: cfg.maxRounds,
              score: critiqueRecord.score
            }));
          }
          return;
        }

        rt.setPrompt?.(decision.nextPrompt);
        if (decision.paramPatch?.quality) {
          rt.setQuality?.(decision.paramPatch.quality);
        }
        setPhase('scheduled');
        setStatusMessage(rt.t('autoTune.schedulingTunedNext', '第 {round} 轮得分 {score}，已优化提示词，即将生成第 {next} 轮...', {
          round: roundNum,
          score: critiqueRecord.score,
          next: decision.nextRound
        }));

        nextTimerRef.current = window.setTimeout(() => {
          nextTimerRef.current = null;
          if (runSeqRef.current !== activeSeq || configRef.current.mode !== 'auto-tune') return;
          roundCounterRef.current = decision.nextRound;
          setCurrentRound(decision.nextRound);
          setPhase('generating');
          const enqueued = rt.enqueueGeneration?.({
            prompt: decision.nextPrompt,
            rawPrompt: decision.nextPrompt,
            preservePrompt: true,
            fromAutoTune: true,
            autoTuneRound: decision.nextRound,
            ...buildCanvasContinuationOverrides(),
            ...(decision.paramPatch || {})
          });
          if (!enqueued) {
            setIsLoopRunning(false);
            setPhase('error');
          }
        }, 500);
      } catch (error) {
        if (error?.name === 'AbortError' || runSeqRef.current !== activeSeq) return;
        critiqueAbortRef.current = null;
        setIsCritiquing(false);
        setIsLoopRunning(false);
        setPhase('error');
        setCritiqueError(error?.message || rt.t('autoTune.critiqueFailed', 'AI 审片失败，已停止自动调优。'));
      }
    }
  }, [runSingleCritique]);

  const critiqueResult = useCallback(async (url, _index = 0, meta = {}) => {
    const rt = runtimeRef.current;
    const targetUrl = String(url || meta?.fallbackUrls?.[0] || '').trim();
    if (!targetUrl) {
      setStatusMessage(rt.t('autoTune.noImageToCritique', '暂无可审片的生成图片。'));
      return null;
    }
    if (isCritiquing) return null;
    if (rt.platformBlocked) {
      const msg = rt.t('autoTune.platformUnsupported', '平台供应商暂不支持 AI 审片调优，请前往「设置 → 助手配置（独立）」配置助手供应商，或使用连续工作模式。');
      setCritiqueError(msg);
      setStatusMessage(msg);
      rt.setStatus?.('error');
      rt.setMessage?.(msg);
      rt.onOpenSettings?.();
      return null;
    }
    if (usesGatewayAccount(rt.promptAssistantSettings) && !rt.isAuthenticated) {
      rt.onRequireLogin?.();
      return null;
    }
    const providerRequest = resolveProviderRequest(rt.promptAssistantSettings, rt.apiKey);
    if (!connectionReady(rt.promptAssistantSettings, rt.apiKey, rt.isAuthenticated)) {
      const setupMsg = providerSetupMessage(rt.promptAssistantSettings, providerRequest, rt.t);
      setCritiqueError(setupMsg);
      rt.setStatus?.('error');
      rt.setMessage?.(setupMsg);
      rt.onOpenSettings?.();
      return null;
    }

    abortPendingCycle();
    const activeSeq = runSeqRef.current;
    const controller = new AbortController();
    critiqueAbortRef.current = controller;
    setIsCritiquing(true);
    setCritiqueError('');
    setPhase('critiquing');
    setStatusMessage(rt.t('autoTune.critiquing', 'AI 审片中...'));

    try {
      const targetPrompt = String(meta?.generationPrompt || meta?.prompt || rt.prompt || '').trim();
      const critiqueRecord = await runSingleCritique({
        url: targetUrl,
        basePrompt: targetPrompt,
        round: Math.max(1, currentRound || 1),
        maxRounds: configRef.current.maxRounds,
        meta,
        signal: controller.signal
      });
      if (runSeqRef.current !== activeSeq || controller.signal.aborted) return null;
      critiqueAbortRef.current = null;
      setIsCritiquing(false);
      setLatestCritique(critiqueRecord);
      setHistory((prev) => [...prev, critiqueRecord].slice(-8));
      setPhase(critiqueRecord.passed ? 'converged' : 'idle');
      setStatusMessage(rt.t('autoTune.critiqueDone', 'AI 审片完成，得分 {score} 分。', { score: critiqueRecord.score }));
      return critiqueRecord;
    } catch (error) {
      if (error?.name === 'AbortError' || runSeqRef.current !== activeSeq) return null;
      critiqueAbortRef.current = null;
      setIsCritiquing(false);
      setPhase('error');
      const errMsg = error?.message || rt.t('autoTune.critiqueFailed', 'AI 审片失败，已停止自动调优。');
      setCritiqueError(errMsg);
      return null;
    }
  }, [isCritiquing, currentRound, abortPendingCycle, runSingleCritique]);

  const applyLatestTunedPrompt = useCallback((andRegenerate = false) => {
    const rt = runtimeRef.current;
    const cfg = configRef.current;
    const nextPrompt = String(latestCritique?.tunedPrompt || '').trim();
    if (!nextPrompt) return;
    const prevPrompt = String(rt.prompt ?? '');
    const prevQuality = rt.quality;
    rt.setPrompt?.(nextPrompt);
    let patch = null;
    if (cfg.autoApplyQuality && latestCritique?.paramPatch?.quality) {
      const candidate = String(latestCritique.paramPatch.quality).trim().toLowerCase();
      if (!rt.imageQualityOptions?.length || rt.imageQualityOptions.includes(candidate)) {
        rt.setQuality?.(candidate);
        patch = { quality: candidate };
      }
    }
    const appliedMsg = rt.t('autoTune.promptApplied', '已采纳调优提示词。');
    setStatusMessage(appliedMsg);
    pushStudioToast({
      title: appliedMsg,
      variant: 'success',
      action: prevPrompt && prevPrompt !== nextPrompt
        ? {
          label: rt.t('toast.undo', '撤销'),
          onClick: () => {
            rt.setPrompt?.(prevPrompt);
            if (patch && prevQuality) rt.setQuality?.(prevQuality);
          }
        }
        : null
    });
    if (andRegenerate) {
      rt.enqueueGeneration?.({
        prompt: nextPrompt,
        rawPrompt: nextPrompt,
        preservePrompt: true,
        ...(patch || {})
      });
    }
  }, [latestCritique]);

  return useMemo(() => ({
    mode: config.mode,
    setMode: setAutoTuneMode,
    maxRounds: config.maxRounds,
    setMaxRounds,
    targetScore: config.targetScore,
    setTargetScore,
    requirements: config.requirements,
    setRequirements,
    focusTags: config.focusTags,
    toggleFocusTag,
    autoApplyQuality: config.autoApplyQuality,
    setAutoApplyQuality,
    enabled: config.mode !== 'off',
    isLoopRunning,
    isCritiquing,
    currentRound,
    phase,
    statusMessage,
    latestCritique,
    history,
    critiqueError,
    canAutoTune,
    platformBlocked,
    videoBlocked,
    stopAutoRun,
    critiqueResult,
    applyLatestTunedPrompt,
    dismissCritique,
    onImageRoundComplete,
    onImageRoundFailed
  }), [
    config,
    setAutoTuneMode,
    setMaxRounds,
    setTargetScore,
    setRequirements,
    toggleFocusTag,
    setAutoApplyQuality,
    isLoopRunning,
    isCritiquing,
    currentRound,
    phase,
    statusMessage,
    latestCritique,
    history,
    critiqueError,
    canAutoTune,
    platformBlocked,
    videoBlocked,
    stopAutoRun,
    critiqueResult,
    applyLatestTunedPrompt,
    dismissCritique,
    onImageRoundComplete,
    onImageRoundFailed
  ]);
}
