import {
  createImageEditForm,
  createImagesGenerationBody,
  createResponsesImageBody,
  isDirectImageResponsesModel,
  resolveImageAdapterContext,
  resolveImageEditAdapterContext,
  responsesImageParams,
  selectImageEditModel,
  selectImageGenerationModel,
  shouldFallbackToImagesTransport
} from '../../gateway/index.js';
import {
  applyEndpointTemplate,
  base64ToDataUrl,
  extractResponsesImages,
  fileToDataUrl,
  imageAspectRatioFromSize,
  normalizePartialImageCount,
  readJsonResponse,
  readResponsesStream
} from './gatewayHelpers.js';

export function createImageGatewayMethods({
  standalone = false,
  envResponsesModel = 'gpt-5.5',
  envResponsesPartialImages = 2,
  gatewayEndpointUrl,
  normalizeGeminiGatewayBaseUrl
}) {
  return {
    async generateImageViaLegacy({ apiKey, model, prompt, size, quality, n, gatewayBaseUrl, endpoint = '/v1/images/generations', payloadFormat = 'images-json', onProgress, signal }) {
      if (standalone) throw new Error('STUDIO_SERVER_QUEUE_REQUIRED');
      const total = Math.max(1, Number(n || 1));
      const data = [];
      const payloads = [];
      const requestUrl = gatewayEndpointUrl(gatewayBaseUrl || this.gatewayBaseUrl, endpoint);
      onProgress?.({
        stage: 'request',
        completed: 0,
        total,
        percent: 12
      });
      for (let index = 0; index < total; index += 1) {
        const response = await fetch(requestUrl, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify(createImagesGenerationBody({ model, prompt, size, quality, payloadFormat })),
          ...(signal ? { signal } : {})
        });
        const payload = await readJsonResponse(response);
        payloads.push(payload);
        const items = Array.isArray(payload?.data) ? payload.data : [];
        if (!items.length) throw new Error('IMAGES_GENERATIONS_RETURNED_NO_IMAGES');
        data.push(...items);
        onProgress?.({
          stage: 'image',
          completed: Math.min(data.length, total),
          total,
          percent: Math.min(99, Math.max(12, Math.round((Math.min(data.length, total) / total) * 100)))
        });
      }
      onProgress?.({
        stage: 'completed',
        completed: data.length,
        total,
        percent: 100
      });
      return {
        ...(payloads[0] || {}),
        created: payloads.at(-1)?.created || payloads[0]?.created || Math.floor(Date.now() / 1000),
        data: data.slice(0, total),
        usage: payloads.find((payload) => payload?.usage)?.usage,
        responses: payloads
      };
    },

    async generateImageViaGemini({ apiKey, model, prompt, size, referenceImages = [], gatewayBaseUrl, endpoint = '/v1beta/models/{model}:generateContent', onProgress, signal }) {
      if (standalone) throw new Error('STUDIO_SERVER_QUEUE_REQUIRED');
      const requestUrl = `${normalizeGeminiGatewayBaseUrl(gatewayBaseUrl || this.gatewayBaseUrl)}${applyEndpointTemplate(endpoint, { model })}`;
      const parts = [{ text: prompt }];
      for (const file of (referenceImages || []).slice(0, 4)) {
        const dataUrl = await fileToDataUrl(file);
        const match = dataUrl.match(/^data:([^;,]+);base64,(.+)$/i);
        if (match) parts.push({ inlineData: { mimeType: match[1], data: match[2].replace(/\s+/g, '') } });
      }
      const generationConfig = { responseModalities: ['TEXT', 'IMAGE'] };
      const aspectRatio = imageAspectRatioFromSize(size);
      if (aspectRatio) generationConfig.imageConfig = { aspectRatio };
      onProgress?.({ stage: 'request', completed: 0, total: 1, percent: 12 });
      const response = await fetch(requestUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'X-Goog-Api-Key': apiKey,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ contents: [{ parts }], generationConfig }),
        ...(signal ? { signal } : {})
      });
      const payload = await readJsonResponse(response);
      const data = (payload?.candidates || []).flatMap((candidate) => (candidate?.content?.parts || [])
        .map((part) => part?.inlineData || part?.inline_data)
        .filter((inline) => inline?.data)
        .map((inline) => ({ b64_json: String(inline.data).replace(/\s+/g, '') })));
      if (!response.ok) throw Object.assign(new Error('GEMINI_IMAGE_REQUEST_FAILED'), { status: response.status, payload });
      if (!data.length) throw new Error('GEMINI_IMAGE_GENERATION_RETURNED_NO_IMAGES');
      onProgress?.({ stage: 'completed', completed: data.length, total: 1, percent: 100 });
      return { ...payload, data };
    },

    async generateImageViaResponses({ apiKey, model, prompt, size, quality, outputFormat, moderation, n, referenceImages = [], onPartial, onProgress, gatewayBaseUrl, responsesModel, partialImages, endpoint = '/v1/responses', signal }) {
      if (standalone) throw new Error('STUDIO_SERVER_QUEUE_REQUIRED');
      const count = Math.max(1, Number(n || 1));
      const selectedModel = String(model || '').trim();
      const directImageModel = isDirectImageResponsesModel(selectedModel);
      const responseModel = directImageModel
        ? selectedModel
        : String(selectedModel || responsesModel || this.providerSettings.responsesModel || envResponsesModel).trim();
      const partialImageCount = normalizePartialImageCount(partialImages ?? this.providerSettings.partialImages ?? envResponsesPartialImages);
      const requestUrl = gatewayEndpointUrl(gatewayBaseUrl || this.gatewayBaseUrl, endpoint);
      const resultFormat = outputFormat || 'png';
      const imageParams = responsesImageParams({ size, quality, outputFormat: resultFormat, moderation });
      const inputContent = [{ type: 'input_text', text: prompt }];
      for (const file of referenceImages.slice(0, 4)) {
        inputContent.push({ type: 'input_image', image_url: await fileToDataUrl(file) });
      }
      const input = inputContent.length > 1
        ? [{ role: 'user', content: inputContent }]
        : prompt;
      const data = [];

      for (let index = 0; index < count; index += 1) {
        const progressBase = Math.round((index / count) * 90);
        onProgress?.({
          stage: 'request',
          completed: data.length,
          total: count,
          percent: Math.max(5, progressBase)
        });
        const response = await fetch(requestUrl, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
            Accept: directImageModel ? 'application/json' : 'text/event-stream'
          },
          body: JSON.stringify(createResponsesImageBody({
            model: responseModel,
            input,
            directImageModel,
            partialImageCount,
            imageParams
          })),
          ...(signal ? { signal } : {})
        });

        if (!response.ok) {
          await readJsonResponse(response);
        }

        onProgress?.({
          stage: 'connected',
          completed: data.length,
          total: count,
          percent: Math.min(92, progressBase + 18)
        });

        const contentType = response.headers.get('content-type') || '';
        if (contentType.includes('text/event-stream') && response.body) {
          const partials = [];
          const { finalResponse, fallbackItem } = await readResponsesStream(response, ({ type, payload }) => {
            if (type !== 'response.image_generation_call.partial_image' && type !== 'response.output_image.delta' && type !== 'response.output_image.done') return;
            const base64 = payload?.partial_image_b64 || payload?.b64_json || payload?.image_base64 || payload?.delta || '';
            if (!base64) return;

            const partialIndex = Number.isFinite(Number(payload?.partial_image_index))
              ? Number(payload.partial_image_index)
              : partials.length;
            partials[partialIndex] = base64;
            const partialUrls = partials.filter(Boolean).map((item) => base64ToDataUrl(item, resultFormat));
            onPartial?.([...data.map((item) => base64ToDataUrl(item.b64_json, resultFormat)), ...partialUrls]);
            onProgress?.({
              stage: 'partial',
              completed: data.length,
              total: count,
              partials: partialUrls.length,
              percent: Math.min(96, progressBase + 35 + partialUrls.length * 12)
            });
          }, signal);

          const normalized = extractResponsesImages(finalResponse || {
            model: responseModel,
            output: fallbackItem ? [fallbackItem] : []
          });
          if (!normalized.data.length && fallbackItem?.result) {
            normalized.data.push({
              b64_json: fallbackItem.result,
              revised_prompt: fallbackItem.revised_prompt || ''
            });
          }
          if (!normalized.data.length && partials.filter(Boolean).length) {
            normalized.data.push({
              b64_json: partials.filter(Boolean).at(-1),
              revised_prompt: ''
            });
          }
          if (!normalized.data.length) {
            throw new Error('RESPONSES_IMAGE_GENERATION_RETURNED_NO_IMAGES');
          }

          data.push(...normalized.data);
          onPartial?.(data.map((item) => base64ToDataUrl(item.b64_json, resultFormat)));
          onProgress?.({
            stage: 'image',
            completed: Math.min(data.length, count),
            total: count,
            percent: Math.min(99, Math.round((Math.min(data.length, count) / count) * 100))
          });
          continue;
        }

        const payload = await readJsonResponse(response);
        const normalized = extractResponsesImages(payload);
        if (!normalized.data.length) {
          throw new Error('RESPONSES_IMAGE_GENERATION_RETURNED_NO_IMAGES');
        }
        data.push(...normalized.data);
        onPartial?.(data.map((item) => base64ToDataUrl(item.b64_json, resultFormat)));
        onProgress?.({
          stage: 'image',
          completed: Math.min(data.length, count),
          total: count,
          percent: Math.min(99, Math.round((Math.min(data.length, count) / count) * 100))
        });
      }

      onProgress?.({
        stage: 'completed',
        completed: data.length,
        total: count,
        percent: 100
      });

      return {
        route: 'responses',
        model: responseModel,
        outputFormat: resultFormat,
        data
      };
    },

    async generateImage({ apiKey, model, prompt, size, quality, outputFormat, moderation, n, referenceImages, onPartial, onProgress, route, gatewayBaseUrl, responsesModel, partialImages, signal }) {
      if (standalone) throw new Error('STUDIO_SERVER_QUEUE_REQUIRED');
      const { adapter, normalizedParameters, plan } = resolveImageAdapterContext({
        providerSettings: this.providerSettings,
        route,
        parameters: {
          size,
          quality,
          outputFormat,
          moderation,
          n
        }
      });
      const imageModel = selectImageGenerationModel({
        requestedModel: model,
        providerSettings: this.providerSettings,
        provider: adapter.provider
      });
      if (plan.transport === 'gemini-images') {
        return this.generateImageViaGemini({
          apiKey,
          model: imageModel,
          prompt,
          size: normalizedParameters.size,
          referenceImages,
          gatewayBaseUrl,
          endpoint: plan.endpoint,
          onProgress,
          signal
        });
      }
      if (plan.transport === 'responses') {
        try {
          return await this.generateImageViaResponses({
            apiKey,
            prompt,
            size: normalizedParameters.size,
            quality: normalizedParameters.quality,
            outputFormat: normalizedParameters.outputFormat,
            moderation: normalizedParameters.moderation,
            n: normalizedParameters.n,
            model: imageModel,
            referenceImages,
            onPartial,
            onProgress,
            gatewayBaseUrl,
            responsesModel,
            partialImages,
            endpoint: plan.endpoint,
            signal
          });
        } catch (error) {
          if (!plan.allowImagesFallback || !shouldFallbackToImagesTransport(error)) {
            throw error;
          }
        }
      }

      return this.generateImageViaLegacy({
        apiKey,
        model: imageModel,
        prompt,
        size: normalizedParameters.size,
        quality: normalizedParameters.quality,
        outputFormat: normalizedParameters.outputFormat,
        moderation: normalizedParameters.moderation,
        n: normalizedParameters.n,
        gatewayBaseUrl,
        endpoint: plan.endpoint,
        payloadFormat: plan.payloadFormat,
        onProgress,
        signal
      });
    },

    async editImage({ apiKey, model, prompt, size, quality, outputFormat, moderation, n, images, mask, gatewayBaseUrl, onProgress, signal }) {
      if (standalone) throw new Error('STUDIO_SERVER_QUEUE_REQUIRED');
      const { adapter, normalizedParameters, plan } = resolveImageEditAdapterContext({
        providerSettings: this.providerSettings,
        parameters: {
          size,
          quality,
          outputFormat,
          moderation,
          n
        }
      });
      onProgress?.({
        stage: 'request',
        completed: 0,
        total: normalizedParameters.n,
        percent: 12
      });
      const editModel = selectImageEditModel({
        requestedModel: model,
        providerSettings: this.providerSettings,
        provider: adapter.provider
      });
      if (plan.transport === 'gemini-images') {
        return this.generateImageViaGemini({
          apiKey,
          model: editModel,
          prompt,
          size: normalizedParameters.size,
          referenceImages: images,
          gatewayBaseUrl,
          endpoint: plan.endpoint,
          onProgress,
          signal
        });
      }
      const form = createImageEditForm({
        model: selectImageEditModel({
          requestedModel: model,
          providerSettings: this.providerSettings,
          provider: adapter.provider
        }),
        prompt,
        size: normalizedParameters.size,
        quality: normalizedParameters.quality,
        outputFormat: normalizedParameters.outputFormat,
        moderation: normalizedParameters.moderation,
        n: normalizedParameters.n,
        images,
        mask
      });
      const response = await fetch(gatewayEndpointUrl(gatewayBaseUrl || this.gatewayBaseUrl, plan.endpoint), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`
        },
        body: form,
        ...(signal ? { signal } : {})
      });
      const payload = await readJsonResponse(response);
      onProgress?.({
        stage: 'completed',
        completed: Array.isArray(payload?.data) ? payload.data.length : normalizedParameters.n,
        total: normalizedParameters.n,
        percent: 100
      });
      return payload;
    }
  };
}
