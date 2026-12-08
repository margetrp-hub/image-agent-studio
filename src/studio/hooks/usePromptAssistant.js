import { useEffect, useRef, useState } from 'react';
import { resolveProviderRequest } from '../generation/modelSync.js';
import { saveDraft } from '../storage/draftStorage.js';
import { parseAssistantReply, parseOptimizedPrompt } from '../util/assistantReply.js';
import { wantsPromptRewrite } from '../util/formatters.js';
import { RESOLUTION_TIER_LABELS } from '../util/resultFiles.js';
import { usesGatewayAccount } from '../util/providerSettings.js';
import { imageUrlToFile, providerSetupMessage, readFileAsDataUrl } from '../util/studioHelpers.js';
import { pushStudioToast } from '../util/toastBus.js';

export function usePromptAssistant({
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
}) {
  const [optimizingPrompt, setOptimizingPrompt] = useState(false);
  const [reversingPrompt, setReversingPrompt] = useState(false);
  const successResetTimerRef = useRef(null);

  const clearSuccessResetTimer = () => {
    if (successResetTimerRef.current) {
      window.clearTimeout(successResetTimerRef.current);
      successResetTimerRef.current = null;
    }
  };

  const scheduleSuccessIdleReset = () => {
    clearSuccessResetTimer();
    successResetTimerRef.current = window.setTimeout(() => {
      successResetTimerRef.current = null;
      setStatus((current) => (current === 'success' ? 'idle' : current));
    }, 1200);
  };

  useEffect(() => () => {
    clearSuccessResetTimer();
  }, []);

  async function optimizeCurrentPrompt() {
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
      setStatus('error');
      setMessage(t('statusMessages.assistantPlatformUnsupported', '平台供应商暂不支持提示词助手，请前往「设置 → 助手配置（独立）」配置助手供应商。'));
      onOpenSettings();
      return;
    }
    if (!providerRequest.apiKey || !providerRequest.gatewayBaseUrl) {
      setStatus('error');
      setMessage(providerSetupMessage(promptAssistantSettings, providerRequest, t));
      onOpenSettings();
      return;
    }
    clearSuccessResetTimer();
    setOptimizingPrompt(true);
    setStatus('loading');
    setMessage(t('statusMessages.optimizingPrompt', '正在优化提示词'));
    try {
      const result = await promptAssistantClient.optimizePrompt({
        ...providerRequest,
        model: promptAssistantSettings.responsesModel,
        prompt: currentPrompt,
        instruction: '',
        size,
        aspectRatio: aspect,
        quality,
        resolutionTier: RESOLUTION_TIER_LABELS[resolutionTier] || resolutionTier,
        language: (typeof document !== 'undefined' && (document.documentElement.lang || 'zh').startsWith('en')) ? 'en' : 'zh',
        onPartial: (text) => {
          const parsed = parseOptimizedPrompt(text);
          if (parsed) setPromptSuggestion(parsed);
          setMessage(t('statusMessages.receivingSuggestion', '正在接收优化建议'));
        }
      });
      setPromptSuggestion(parseOptimizedPrompt(result.prompt));
      setStatus('success');
      setMessage(t('statusMessages.suggestionReady', '已生成优化建议，可合并或替换。'));
      scheduleSuccessIdleReset();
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
    if (promptAssistantSettings.apiKeySource === 'platform') {
      setStatus('error');
      setMessage(t('statusMessages.assistantPlatformUnsupported', '平台供应商暂不支持提示词助手，请前往「设置 → 助手配置（独立）」配置助手供应商。'));
      onOpenSettings();
      return;
    }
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
    clearSuccessResetTimer();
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
        language: (typeof document !== 'undefined' && (document.documentElement.lang || 'zh').startsWith('en')) ? 'en' : 'zh',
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
      scheduleSuccessIdleReset();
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

  function replaceSuggestion() {
    const nextPrompt = promptSuggestion?.finalPrompt || promptSuggestion?.raw || '';
    if (!nextPrompt) return;
    const prevPrompt = String(assistantBasePrompt || '');
    setPrompt(nextPrompt);
    setPromptSuggestion(null);
    if (prevPrompt && prevPrompt !== nextPrompt) {
      pushStudioToast({
        title: t('autoTune.promptApplied', '已采纳调优提示词。'),
        variant: 'success',
        action: {
          label: t('toast.undo', '撤销'),
          onClick: () => setPrompt(prevPrompt)
        }
      });
    }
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
      setStatus('error');
      setMessage(t('statusMessages.assistantPlatformUnsupported', '平台供应商暂不支持提示词助手，请前往「设置 → 助手配置（独立）」配置助手供应商。'));
      onOpenSettings();
      return;
    }
    if (!providerRequest.apiKey || !providerRequest.gatewayBaseUrl) {
      setStatus('error');
      setMessage(providerSetupMessage(promptAssistantSettings, providerRequest, t));
      onOpenSettings();
      return;
    }
    clearSuccessResetTimer();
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
        const prevPrompt = String(assistantBasePrompt || '');
        setPrompt(result.prompt);
        setStatus('success');
        const doneMsg = t('composer.reversePromptDone', '已根据参考图反推并填入提示词，可继续微调后生成。');
        setMessage(doneMsg);
        if (prevPrompt && prevPrompt !== result.prompt) {
          pushStudioToast({
            title: doneMsg,
            variant: 'success',
            action: {
              label: t('toast.undo', '撤销'),
              onClick: () => setPrompt(prevPrompt)
            }
          });
        }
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

  return {
    optimizingPrompt,
    reversingPrompt,
    optimizeCurrentPrompt,
    sendAssistantMessage,
    replaceSuggestion,
    useSuggestionForGenerate,
    handleReversePromptFromReference
  };
}
