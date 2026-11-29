import { PROVIDER_VIDEO_TRANSPORTS } from '../providers/index.js';
import { compactGatewayObject } from '../../gateway/index.js';
import { applyEndpointTemplate, dataUrlToBlob, readJsonResponse, sleep } from './gatewayHelpers.js';

export function createVideoGatewayMethods({
  standalone = false,
  normalizeGatewayBaseUrl,
  gatewayEndpointUrl,
  normalizeVideoTask
}) {
  return {
    async createVideoTask({
      apiKey,
      model,
      prompt,
      image,
      duration,
      width,
      height,
      fps,
      n,
      seed,
      responseFormat = 'url',
      metadata = {},
      transport = PROVIDER_VIDEO_TRANSPORTS.TASK_JSON,
      createEndpoint = '/v1/video/generations',
      gatewayBaseUrl,
      signal
    }) {
      if (standalone) throw new Error('STANDALONE_VIDEO_QUEUE_UNAVAILABLE');
      const resolvedGatewayBaseUrl = normalizeGatewayBaseUrl(gatewayBaseUrl || this.gatewayBaseUrl);
      const requestUrl = gatewayEndpointUrl(resolvedGatewayBaseUrl, createEndpoint);
      const isOpenAiVideos = transport === PROVIDER_VIDEO_TRANSPORTS.OPENAI_VIDEOS;
      const isXaiVideos = transport === PROVIDER_VIDEO_TRANSPORTS.XAI_VIDEOS;
      const body = isOpenAiVideos
        ? (() => {
          const form = new FormData();
          form.append('model', model);
          form.append('prompt', prompt);
          if (width && height) form.append('size', `${width}x${height}`);
          if (duration) form.append('seconds', String(duration));
          if (n) form.append('n', String(n));
          if (seed !== undefined && seed !== null && seed !== '') form.append('seed', String(seed));
          const referenceBlob = dataUrlToBlob(image);
          if (referenceBlob) form.append('input_reference', referenceBlob, 'reference.png');
          return form;
        })()
        : JSON.stringify(isXaiVideos
          ? compactGatewayObject({ model, prompt, duration, image })
          : compactGatewayObject({
            model,
            prompt,
            image,
            duration,
            width,
            height,
            fps,
            seed,
            n,
            response_format: responseFormat,
            metadata: compactGatewayObject(metadata)
          }));
      const response = await fetch(requestUrl, {
        method: 'POST',
        headers: isOpenAiVideos
          ? { Authorization: `Bearer ${apiKey}` }
          : {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json'
          },
        body,
        ...(signal ? { signal } : {})
      });
      return normalizeVideoTask(await readJsonResponse(response), { gatewayBaseUrl: resolvedGatewayBaseUrl });
    },

    async getVideoTask({ apiKey, taskId, retrieveEndpoint = '/v1/video/generations/{id}', gatewayBaseUrl, signal }) {
      const resolvedGatewayBaseUrl = normalizeGatewayBaseUrl(gatewayBaseUrl || this.gatewayBaseUrl);
      const response = await fetch(gatewayEndpointUrl(resolvedGatewayBaseUrl, applyEndpointTemplate(retrieveEndpoint, { id: taskId })), {
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json'
        },
        ...(signal ? { signal } : {})
      });
      return normalizeVideoTask(await readJsonResponse(response), { gatewayBaseUrl: resolvedGatewayBaseUrl });
    },

    async getVideoContentUrl({ apiKey, taskId, contentEndpoint, contentUrl, gatewayBaseUrl, signal }) {
      if (!contentEndpoint && !contentUrl) return '';
      const resolvedGatewayBaseUrl = normalizeGatewayBaseUrl(gatewayBaseUrl || this.gatewayBaseUrl);
      const requestUrl = gatewayEndpointUrl(resolvedGatewayBaseUrl, contentUrl || applyEndpointTemplate(contentEndpoint, { id: taskId }));
      const response = await fetch(requestUrl, {
        headers: new URL(requestUrl).origin === new URL(resolvedGatewayBaseUrl).origin
          ? { Authorization: `Bearer ${apiKey}` }
          : {},
        ...(signal ? { signal } : {})
      });
      if (!response.ok) await readJsonResponse(response);
      const blob = await response.blob();
      return URL.createObjectURL(blob);
    },

    async generateVideo({
      apiKey,
      model,
      prompt,
      image,
      duration,
      width,
      height,
      fps,
      n,
      seed,
      metadata,
      gatewayBaseUrl,
      transport = PROVIDER_VIDEO_TRANSPORTS.TASK_JSON,
      createEndpoint = '/v1/video/generations',
      retrieveEndpoint = '/v1/video/generations/{id}',
      contentEndpoint = '',
      onProgress,
      pollIntervalMs = 4000,
      maxPollAttempts = 90,
      signal
    }) {
      if (standalone) throw new Error('STANDALONE_VIDEO_QUEUE_UNAVAILABLE');
      onProgress?.({ stage: 'request', percent: 8, completed: 0, total: Math.max(1, Number(n || 1)) });
      const created = await this.createVideoTask({
        apiKey,
        model,
        prompt,
        image,
        duration,
        width,
        height,
        fps,
        n,
        seed,
        metadata,
        transport,
        createEndpoint,
        gatewayBaseUrl,
        signal
      });
      const taskId = created.task_id || created.id;
      if (!taskId) throw new Error('VIDEO_TASK_ID_MISSING');

      const withContentUrl = async (task) => {
        if (task?.status !== 'completed') return task;
        const preferAuthenticatedContent = transport === PROVIDER_VIDEO_TRANSPORTS.XAI_VIDEOS;
        if (!contentEndpoint || (!preferAuthenticatedContent && task.video_url)) return task;
        try {
          const resolvedContentUrl = await this.getVideoContentUrl({
            apiKey,
            taskId,
            contentEndpoint,
            contentUrl: preferAuthenticatedContent ? task.raw_video_url : '',
            gatewayBaseUrl,
            signal
          });
          if (!resolvedContentUrl) return task;
          return normalizeVideoTask({
            ...task.raw,
            ...task,
            url: resolvedContentUrl,
            video_url: resolvedContentUrl
          }, { gatewayBaseUrl });
        } catch (error) {
          if (/^https?:\/\//i.test(task.video_url || '')) return task;
          throw error;
        }
      };

      onProgress?.({
        stage: created.status === 'in_progress' ? 'video' : 'queued',
        percent: Math.max(12, Number(created.progress || 0)),
        taskId,
        task: created,
        completed: 0,
        total: Math.max(1, Number(n || 1))
      });

      if (created.status === 'completed') return withContentUrl(created);
      if (created.status === 'failed') throw new Error(created.error?.message || 'VIDEO_GENERATION_FAILED');

      let latest = created;
      for (let attempt = 0; attempt < maxPollAttempts; attempt += 1) {
        await sleep(pollIntervalMs, signal);
        latest = await this.getVideoTask({ apiKey, taskId, retrieveEndpoint, gatewayBaseUrl, signal });
        const fallbackPercent = Math.min(96, 16 + Math.round(((attempt + 1) / maxPollAttempts) * 76));
        onProgress?.({
          stage: latest.status === 'completed' ? 'completed' : latest.status === 'failed' ? 'failed' : latest.status === 'in_progress' ? 'video' : 'queued',
          percent: Math.max(12, Number(latest.progress ?? fallbackPercent)),
          taskId,
          task: latest,
          completed: latest.status === 'completed' ? 1 : 0,
          total: Math.max(1, Number(n || 1))
        });
        if (latest.status === 'completed') return withContentUrl(latest);
        if (latest.status === 'failed') throw new Error(latest.error?.message || 'VIDEO_GENERATION_FAILED');
      }

      return withContentUrl(latest);
    }
  };
}
