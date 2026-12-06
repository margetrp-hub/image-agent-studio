import {
  extractChatCompletionText,
  normalizeResponsesModel,
  readChatCompletionStream,
  readJsonResponse
} from './gatewayHelpers.js';
import { parseCritiqueResponse } from '../util/autoTune.js';

function resolvePromptRequestTarget(providerSettings, apiKey, gatewayBaseUrl, clientGatewayBaseUrl, gatewayProxy) {
  if (gatewayProxy) {
    return { apiKey, gatewayBaseUrl: gatewayBaseUrl || clientGatewayBaseUrl };
  }
  if (providerSettings.apiKeySource === 'manual') {
    return { apiKey, gatewayBaseUrl, providerType: providerSettings.providerId, apiKeySource: 'manual' };
  }
  if (providerSettings.apiKeySource === 'linked') {
    return { providerConnectionId: providerSettings.providerProfileId, providerType: providerSettings.providerId, apiKeySource: 'linked' };
  }
  return {};
}

function isEnglishLocale(language = '') {
  const resolved = String(language || (typeof document !== 'undefined' ? document.documentElement?.lang : '') || 'zh-CN');
  return resolved.toLowerCase().startsWith('en');
}

export function createPromptAssistantMethods({
  standalone = false,
  gatewayProxy = false,
  envPromptOptimizerModel = '',
  envResponsesModel = 'gpt-5.5',
  normalizeGatewayBaseUrl
}) {
  return {
    async optimizePrompt({ apiKey, prompt, instruction = '', size = '', aspectRatio = '', quality = '', resolutionTier = '', language = '', gatewayBaseUrl, model, onPartial, signal }) {
      if (this.providerSettings.apiKeySource === 'platform') throw new Error('PLATFORM_PROMPT_UNSUPPORTED');
      const isEn = isEnglishLocale(language);
      if (standalone || gatewayProxy) {
        const providerRequest = resolvePromptRequestTarget(this.providerSettings, apiKey, gatewayBaseUrl, this.gatewayBaseUrl, gatewayProxy);
        const result = await this.request('/prompt/optimize', {
          method: 'POST',
          signal,
          body: JSON.stringify({ prompt, instruction, size, aspectRatio, quality, resolutionTier, language: isEn ? 'en' : 'zh', model, ...providerRequest })
        });
        const normalized = result?.prompt ? result : (result?.data || result);
        if (!normalized?.prompt) throw new Error('PROMPT_OPTIMIZER_RETURNED_EMPTY');
        onPartial?.(normalized.prompt);
        return normalized;
      }
      const resolvedGatewayBaseUrl = normalizeGatewayBaseUrl(gatewayBaseUrl || this.gatewayBaseUrl);
      const optimizerModel = normalizeResponsesModel(model || envPromptOptimizerModel || this.providerSettings.responsesModel || envResponsesModel);
      const inputLines = [`${isEn ? 'Original prompt' : '原始提示词'}:\n${String(prompt || '').trim()}`];
      if (String(instruction || '').trim()) {
        inputLines.push(`${isEn ? 'Refinement request' : '修改要求'}:\n${String(instruction || '').trim()}`);
      }
      const extra = [];
      if (aspectRatio) extra.push(`${isEn ? 'Aspect' : '比例'} ${aspectRatio}`);
      if (size) extra.push(`${isEn ? 'Size' : '尺寸'} ${size}`);
      if (resolutionTier) extra.push(`${isEn ? 'Target resolution' : '输出清晰度目标'} ${resolutionTier}`);
      if (quality) extra.push(`${isEn ? 'Quality' : '质量'} ${quality}`);
      if (extra.length) {
        inputLines.push(`${isEn ? 'Current settings' : '当前参数'}: ${extra.join(isEn ? ', ' : '，')}`);
      }

      const systemPrompt = isEn
        ? [
          'You are a structured visual prompt editor.',
          'Preserve the user intent without dropping stated subjects, products, people, text, or constraints.',
          'Break down suggestions into clear JSON fields for selective merging.',
          'Output valid JSON only without Markdown code fences.',
          'JSON keys must be: subject, scene, composition, style, lighting, details, textRules, constraints, finalPrompt.',
          'Write all fields clearly in English.'
        ].join(' ')
        : [
          '你是中文图像提示词整理师。',
          '请保留原始意图，不要删掉用户给出的主体、产品、人物、文字和限制。',
          '把优化建议拆成清晰字段，便于用户选择合并。',
          '只输出 JSON，不要输出 Markdown。',
          'JSON 字段必须是：subject, scene, composition, style, lighting, details, textRules, constraints, finalPrompt。',
          '所有字段内容使用中文；finalPrompt 可以保留必要英文专有名词、模型名和品牌名。'
        ].join('');

      const response = await fetch(`${resolvedGatewayBaseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          model: optimizerModel,
          messages: [
            {
              role: 'system',
              content: systemPrompt
            },
            {
              role: 'user',
              content: inputLines.join('\n\n')
            }
          ],
          temperature: 0.5,
          max_tokens: 700,
          stream: true
        }),
        ...(signal ? { signal } : {})
      });

      if (!response.ok) {
        await readJsonResponse(response);
      }

      const contentType = response.headers.get('content-type') || '';
      const text = contentType.includes('text/event-stream') && response.body
        ? await readChatCompletionStream(response, onPartial, signal)
        : extractChatCompletionText(await readJsonResponse(response));

      if (!text) {
        throw new Error('PROMPT_OPTIMIZER_RETURNED_EMPTY');
      }
      return {
        prompt: text,
        model: optimizerModel,
        raw: text
      };
    },

    async chatPromptAssistant({ apiKey, prompt, basePrompt = '', userInstruction = '', selectedCanvasLabel = '', messages = [], size = '', aspectRatio = '', quality = '', resolutionTier = '', language = '', gatewayBaseUrl, model, onPartial, signal }) {
      if (this.providerSettings.apiKeySource === 'platform') throw new Error('PLATFORM_PROMPT_UNSUPPORTED');
      const isEn = isEnglishLocale(language);
      if (standalone || gatewayProxy) {
        const providerRequest = resolvePromptRequestTarget(this.providerSettings, apiKey, gatewayBaseUrl, this.gatewayBaseUrl, gatewayProxy);
        const result = await this.request('/prompt/assistant', {
          method: 'POST',
          signal,
          body: JSON.stringify({
            prompt,
            basePrompt,
            userInstruction,
            selectedCanvasLabel,
            messages,
            size,
            aspectRatio,
            quality,
            resolutionTier,
            language: isEn ? 'en' : 'zh',
            model,
            ...providerRequest
          })
        });
        const normalized = result?.text ? result : (result?.data || result);
        if (!normalized?.text) throw new Error('PROMPT_ASSISTANT_RETURNED_EMPTY');
        onPartial?.(normalized.text);
        return normalized;
      }
      const resolvedGatewayBaseUrl = normalizeGatewayBaseUrl(gatewayBaseUrl || this.gatewayBaseUrl);
      const assistantModel = normalizeResponsesModel(model || envPromptOptimizerModel || this.providerSettings.responsesModel || envResponsesModel);
      const context = [
        basePrompt ? `${isEn ? 'Selected canvas base prompt (context only, optional)' : '当前选中的画布基础提示词（仅作为上下文，不是必须保留）'}:\n${String(basePrompt).trim()}` : '',
        userInstruction ? `${isEn ? 'Latest user direction (highest priority)' : '用户最新创作方向（最高优先级）'}:\n${String(userInstruction).trim()}` : '',
        !basePrompt && prompt ? `${isEn ? 'Current working prompt' : '当前可生成提示词'}:\n${String(prompt).trim()}` : '',
        selectedCanvasLabel ? `${isEn ? 'Selected canvas node' : '当前画布'}: ${String(selectedCanvasLabel).trim()}` : '',
        aspectRatio || size || resolutionTier || quality
          ? `${isEn ? 'Current parameters' : '当前生图参数'}: ${[
            aspectRatio ? `${isEn ? 'Aspect' : '比例'} ${aspectRatio}` : '',
            size ? `${isEn ? 'Size' : '尺寸'} ${size}` : '',
            resolutionTier ? `${isEn ? 'Resolution' : '清晰度'} ${resolutionTier}` : '',
            quality ? `${isEn ? 'Quality' : '质量'} ${quality}` : ''
          ].filter(Boolean).join(isEn ? ', ' : '，')}`
          : ''
      ].filter(Boolean).join('\n\n');
      const safeMessages = (Array.isArray(messages) ? messages : [])
        .slice(-8)
        .map((item) => ({
          role: item.role === 'assistant' ? 'assistant' : 'user',
          content: String(item.content || '').slice(0, 4000)
        }))
        .filter((item) => item.content.trim());

      const assistantSystemPrompt = isEn
        ? [
          'You are a prompt copilot in an AI image & video creation workstation.',
          'Chat concisely with the user to clarify intent, fill visual details, and produce generation-ready prompts.',
          'Never generate images yourself or pretend an image was generated.',
          'The user latest message always wins. Remove any negated elements immediately without reverting to old details.',
          'Determine edit scope: local tweak preserves non-conflicting elements; variation shifts scene/composition; rewrite starts fresh from latest intent.',
          'Treat basePrompt as context only; drop conflicting details.',
          'If enough info is present, include a ready-to-run finalPrompt. Output raw JSON only without Markdown fences.',
          'JSON keys must be: reply, finalPrompt. reply is a concise English response; finalPrompt is the prompt.'
        ].join(' ')
        : [
          '你是图片和视频创作工作台里的中文提示词助手。',
          '你和用户对话，帮助澄清想法、补全画面要素、整理可直接用于生成的提示词。',
          '不要直接生成图片，也不要假装已经生成图片。',
          '用户最新消息优先级最高。如果用户说“不是、不要、去掉、改成、替换、删除”，必须移除被否定的元素，不能再绕回旧设定。',
          '先判断方向：局部修改=保留未冲突的主体和风格；衍生=保留部分视觉语言但允许更换主体、场景或构图；重写=只按用户最新要求重新整理。',
          '基础提示词只作为上下文。不要为了延续而强行保留和用户最新要求冲突的主体、材质、场景、文字或限制。',
          '如果用户只是在聊天澄清，你可以简短追问；如果信息已足够，给出可直接生图的 finalPrompt。',
          '只输出 JSON，不要输出 Markdown。',
          'JSON 字段必须是：reply, finalPrompt。',
          'reply 是给用户看的简短中文回复；finalPrompt 是整理后的可生成提示词。'
        ].join('');

      const response = await fetch(`${resolvedGatewayBaseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          model: assistantModel,
          messages: [
            {
              role: 'system',
              content: assistantSystemPrompt
            },
            ...(context ? [{ role: 'user', content: context }] : []),
            ...safeMessages
          ],
          temperature: 0.6,
          max_tokens: 900,
          stream: true
        }),
        ...(signal ? { signal } : {})
      });

      if (!response.ok) {
        await readJsonResponse(response);
      }

      const contentType = response.headers.get('content-type') || '';
      const text = contentType.includes('text/event-stream') && response.body
        ? await readChatCompletionStream(response, onPartial, signal)
        : extractChatCompletionText(await readJsonResponse(response));

      if (!text) {
        throw new Error('PROMPT_ASSISTANT_RETURNED_EMPTY');
      }
      return {
        text,
        model: assistantModel
      };
    },

    async reversePromptFromImage({ apiKey, imageDataUrl = '', imageUrl = '', hint = '', language = 'zh', gatewayBaseUrl, model, signal } = {}) {
      if (this.providerSettings.apiKeySource === 'platform') throw new Error('PLATFORM_PROMPT_UNSUPPORTED');
      const resolvedImage = String(imageDataUrl || imageUrl || '').trim();
      if (!resolvedImage) throw new Error('IMAGE_REQUIRED');
      if (standalone || gatewayProxy) {
        const providerRequest = resolvePromptRequestTarget(this.providerSettings, apiKey, gatewayBaseUrl, this.gatewayBaseUrl, gatewayProxy);
        const result = await this.request('/prompt/reverse', {
          method: 'POST',
          signal,
          body: JSON.stringify({
            imageDataUrl: imageDataUrl || '',
            imageUrl: imageUrl || '',
            hint,
            language,
            model,
            ...providerRequest
          })
        });
        const prompt = String(result?.prompt || result?.text || '').trim();
        if (!prompt) throw new Error('PROMPT_REVERSE_RETURNED_EMPTY');
        return { prompt, text: prompt, model: result?.model || model || '' };
      }
      const resolvedGatewayBaseUrl = normalizeGatewayBaseUrl(gatewayBaseUrl || this.gatewayBaseUrl);
      const reverseModel = normalizeResponsesModel(model || envPromptOptimizerModel || this.providerSettings.responsesModel || envResponsesModel);
      const response = await fetch(`${resolvedGatewayBaseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          model: reverseModel,
          messages: [
            {
              role: 'system',
              content: language.startsWith('en')
                ? 'Inspect the image and return ONLY one detailed English generation prompt with no preamble or markdown fences.'
                : '你是资深图像提示词逆向分析师。请仔细观察参考图中的主体、姿态、构图、镜头、光线、色彩与质感，仅输出一段可直接用于生成的高质量提示词，不要任何额外说明或代码块。'
            },
            {
              role: 'user',
              content: [
                {
                  type: 'text',
                  text: isEnglishLocale(language)
                    ? (hint ? `Additional hint: ${hint}` : 'Reverse-engineer a detailed high-quality generation prompt from this reference image.')
                    : (hint ? `补充要求：${hint}` : '请反推还原这张图片的高质量生成提示词。')
                },
                { type: 'image_url', image_url: { url: resolvedImage } }
              ]
            }
          ],
          temperature: 0.5,
          max_tokens: 700,
          stream: false
        }),
        ...(signal ? { signal } : {})
      });
      const text = extractChatCompletionText(await readJsonResponse(response));
      if (!text) throw new Error('PROMPT_REVERSE_RETURNED_EMPTY');
      return { prompt: text, text, model: reverseModel };
    },

    async critiqueGeneratedImage({
      apiKey,
      imageDataUrl = '',
      imageUrl = '',
      prompt = '',
      requirements = '',
      targetScore = 85,
      round = 1,
      maxRounds = 3,
      aspectRatio = '',
      size = '',
      quality = '',
      resolutionTier = '',
      language = '',
      gatewayBaseUrl,
      model,
      signal
    } = {}) {
      if (this.providerSettings.apiKeySource === 'platform') throw new Error('PLATFORM_PROMPT_UNSUPPORTED');
      const resolvedImage = String(imageDataUrl || imageUrl || '').trim();
      if (!resolvedImage) throw new Error('IMAGE_REQUIRED');
      const isEn = isEnglishLocale(language);

      if (standalone || gatewayProxy) {
        const providerRequest = resolvePromptRequestTarget(this.providerSettings, apiKey, gatewayBaseUrl, this.gatewayBaseUrl, gatewayProxy);
        const result = await this.request('/prompt/critique', {
          method: 'POST',
          signal,
          body: JSON.stringify({
            imageDataUrl: imageDataUrl || '',
            imageUrl: imageUrl || '',
            prompt,
            requirements,
            targetScore,
            round,
            maxRounds,
            aspectRatio,
            size,
            quality,
            resolutionTier,
            language: isEn ? 'en' : 'zh',
            model,
            ...providerRequest
          })
        });
        const normalized = result?.critique || (result?.score !== undefined || result?.tunedPrompt || result?.text ? result : (result?.data || result));
        const hasPayload = normalized && (
          normalized.score !== undefined
          || normalized.tunedPrompt
          || normalized.summary
          || normalized.text
          || normalized.raw
        );
        if (!hasPayload) throw new Error('PROMPT_CRITIQUE_RETURNED_EMPTY');
        const parsed = parseCritiqueResponse(normalized, { targetScore });
        return {
          ...parsed,
          model: normalized?.model || parsed.model || model || ''
        };
      }

      const resolvedGatewayBaseUrl = normalizeGatewayBaseUrl(gatewayBaseUrl || this.gatewayBaseUrl);
      const critiqueModel = normalizeResponsesModel(model || envPromptOptimizerModel || this.providerSettings.responsesModel || envResponsesModel);
      const systemPrompt = isEn
        ? [
          'You are a strict AI image quality reviewer and prompt engineer.',
          `Evaluate the generated image against the prompt and acceptance criteria (target score: ${targetScore}/100, round ${round}/${maxRounds}).`,
          'Return valid JSON ONLY without Markdown fences.',
          'Required JSON keys: score (integer 0-100), passed (boolean, true when score >= targetScore and criteria met), summary (concise verdict), issues (array of short strings), suggestions (array of short strings), tunedPrompt (complete improved prompt ready for next generation), paramPatch (object with optional quality: "low" | "medium" | "high").'
        ].join(' ')
        : [
          '你是严格的 AI 图像审片官与提示词调优工程师。',
          `请对照原始提示词与验收要求评估当前生成图（达标分数 ${targetScore}/100，第 ${round}/${maxRounds} 轮）。`,
          '只输出合法 JSON，不要输出 Markdown 代码块。',
          'JSON 必须包含字段：score（0-100 整数）、passed（布尔值，达到要求且 >= targetScore 时为 true）、summary（简短总评）、issues（问题数组）、suggestions（改进建议数组）、tunedPrompt（可直接用于下一轮生图的完整优化提示词）、paramPatch（对象，仅可按需包含 quality: "low" | "medium" | "high"）。'
        ].join('');

      const infoLines = [
        `${isEn ? 'Original prompt' : '原始提示词'}:\n${String(prompt || '').trim()}`,
        requirements ? `${isEn ? 'Acceptance criteria' : '验收要求'}:\n${String(requirements).trim()}` : '',
        aspectRatio || size || quality || resolutionTier
          ? `${isEn ? 'Parameters' : '当前参数'}: ${[aspectRatio, size, quality, resolutionTier].filter(Boolean).join(', ')}`
          : ''
      ].filter(Boolean).join('\n\n');

      const requestCritiqueCompletion = async (userContent) => fetch(`${resolvedGatewayBaseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          model: critiqueModel,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userContent }
          ],
          temperature: 0.3,
          max_tokens: 900,
          stream: false
        }),
        ...(signal ? { signal } : {})
      });

      let response = await requestCritiqueCompletion([
        { type: 'text', text: infoLines || (isEn ? 'Evaluate this generated image.' : '请评估这张生成图并给出优化提示词。') },
        { type: 'image_url', image_url: { url: resolvedImage } }
      ]);

      if (!response.ok && [400, 415, 422].includes(response.status)) {
        const textOnlyFallback = [
          infoLines,
          isEn
            ? 'Note: Multimodal image attachment was rejected by upstream; evaluate prompt weaknesses and provide a stronger tunedPrompt.'
            : '注意：上游当前不支持图片附件输入，请仅依据上述提示词、参数与验收要求诊断潜在问题并给出更稳健的 tunedPrompt。'
        ].filter(Boolean).join('\n\n');
        response = await requestCritiqueCompletion(textOnlyFallback);
      }

      const text = extractChatCompletionText(await readJsonResponse(response));
      if (!text) throw new Error('PROMPT_CRITIQUE_RETURNED_EMPTY');
      const parsed = parseCritiqueResponse(text, { targetScore });
      return {
        ...parsed,
        model: critiqueModel
      };
    }
  };
}
