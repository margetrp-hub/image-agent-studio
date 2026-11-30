import { displayResultUrl } from './assets.js';

const SHARE_PARAMETER_LABELS = [
  ['mode', '类型', 'Mode'],
  ['model', '模型', 'Model'],
  ['providerId', '提供方', 'Provider'],
  ['routeLabel', '接口', 'Route'],
  ['size', '尺寸', 'Size'],
  ['aspectRatio', '比例', 'Aspect'],
  ['quality', '画质', 'Quality'],
  ['resolutionTier', '分辨率', 'Resolution'],
  ['outputFormat', '格式', 'Format'],
  ['moderation', '审核', 'Moderation'],
  ['count', '数量', 'Count'],
  ['referenceCount', '参考图', 'References'],
  ['duration', '时长', 'Duration'],
  ['fps', '帧率', 'FPS'],
  ['width', '宽度', 'Width'],
  ['height', '高度', 'Height'],
  ['videoMotion', '运镜', 'Camera motion'],
  ['videoStyle', '视频风格', 'Video style'],
  ['videoQuality', '视频画质', 'Video quality']
];

function isEnglishDocument() {
  return typeof document !== 'undefined' && String(document.documentElement?.lang || '').toLowerCase().startsWith('en');
}

function clean(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function cleanMultiline(value) {
  return String(value ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function labelValue(value, isEn = false) {
  if (value === true) return isEn ? 'Yes' : '是';
  if (value === false) return isEn ? 'No' : '否';
  return clean(value);
}

export function buildGenerationShareText(meta = {}, { index = 0, title, isEn = isEnglishDocument() } = {}) {
  const resolvedTitle = title || (isEn ? 'AI Creation' : 'AI 生图');
  const prompt = cleanMultiline(meta.prompt || meta.rawPrompt);
  const generationPrompt = cleanMultiline(meta.generationPrompt);
  const lines = [resolvedTitle, isEn ? `Result ${Math.max(1, Number(index) + 1)}` : `结果 ${Math.max(1, Number(index) + 1)}`];
  const parameters = SHARE_PARAMETER_LABELS
    .map(([key, zhLabel, enLabel]) => [key, isEn ? enLabel : zhLabel, labelValue(meta[key], isEn)])
    .filter(([key, , value]) => value && !(key === 'providerId' && value === clean(meta.model)));

  if (parameters.length) {
    lines.push('', isEn ? 'Parameters' : '生成参数', ...parameters.map(([, label, value]) => `${label}${isEn ? ': ' : '：'}${value}`));
  }
  if (prompt) lines.push('', isEn ? 'Prompt' : '提示词', prompt);
  if (generationPrompt && generationPrompt !== prompt) {
    lines.push('', isEn ? 'Sent Prompt' : '实际发送提示词', generationPrompt);
  }
  if (meta.negativePrompt) lines.push('', isEn ? 'Negative Prompt' : '负面提示词', cleanMultiline(meta.negativePrompt));
  return lines.join('\n');
}

export function generationShareParameters(meta = {}, { isEn = isEnglishDocument() } = {}) {
  return Object.fromEntries(SHARE_PARAMETER_LABELS
    .map(([key]) => [key, labelValue(meta[key], isEn)])
    .filter(([, value]) => value));
}

export function buildCommunityInspirationDraft({ url = '', index = 0, meta = {}, title = '', isEn = isEnglishDocument() } = {}) {
  const prompt = cleanMultiline(meta.prompt || meta.rawPrompt || meta.generationPrompt);
  const generationPrompt = cleanMultiline(meta.generationPrompt || prompt);
  const parameters = generationShareParameters(meta, { isEn });
  const titleFromPrompt = clean(prompt).slice(0, 52);
  return {
    draftKey: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    title: clean(title || meta.title || titleFromPrompt || (isEn ? `AI Creation ${Math.max(1, Number(index) + 1)}` : `AI 作品 ${Math.max(1, Number(index) + 1)}`)),
    category: 'Community Prompts',
    prompt,
    generationPrompt,
    note: cleanMultiline(meta.note),
    image: displayResultUrl(url),
    imageAlt: clean(meta.imageAlt || titleFromPrompt || (isEn ? 'Shared AI-generated creation' : '用户分享的 AI 生成作品')),
    generation: {
      ...parameters,
      generationPrompt,
      negativePrompt: cleanMultiline(meta.negativePrompt)
    }
  };
}

async function fileForShare(url, index, extension = 'png') {
  if (!url || typeof fetch !== 'function' || typeof File === 'undefined') return null;
  try {
    const response = await fetch(displayResultUrl(url));
    if (!response.ok) return null;
    const blob = await response.blob();
    const type = blob.type || `image/${extension === 'jpg' ? 'jpeg' : extension}`;
    const mimeExtension = type.split('/')[1]?.split(';')[0]?.replace('jpeg', 'jpg').replace('svg+xml', 'svg');
    const fileExtension = mimeExtension || extension;
    const mediaType = type.startsWith('video/') ? 'video' : 'image';
    return new File([blob], `ai-${mediaType}-${Math.max(1, Number(index) + 1)}.${fileExtension}`, { type });
  } catch {
    return null;
  }
}

export async function shareGenerationResult({ url = '', index = 0, outputFormat = 'png', meta = {}, title, isEn = isEnglishDocument() } = {}) {
  const resolvedTitle = title || (isEn ? 'AI Creation' : 'AI 生图');
  const text = buildGenerationShareText(meta, { index, title: resolvedTitle, isEn });
  const share = typeof navigator !== 'undefined' ? navigator.share : null;
  if (typeof share === 'function') {
    const file = await fileForShare(url, index, outputFormat === 'jpeg' ? 'jpg' : outputFormat);
    const data = { title: resolvedTitle, text };
    if (file && (!navigator.canShare || navigator.canShare({ files: [file] }))) {
      data.files = [file];
    } else if (/^https?:\/\//i.test(String(url))) {
      data.url = displayResultUrl(url);
    }
    await share.call(navigator, data);
    return 'shared';
  }
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return 'copied';
  }
  return 'unavailable';
}

async function blobUrlToDataUrl(url) {
  if (!String(url).startsWith('blob:') || typeof fetch !== 'function' || typeof FileReader === 'undefined') return url;
  return prepareShareImage(url);
}

export async function prepareShareImage(url) {
  if (!/^(?:https?:|blob:)/i.test(String(url || ''))) return url;
  const response = await fetch(url, { credentials: 'omit', signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error('SHARE_ASSET_REQUIRES_UPLOAD');
  const mime = (response.headers.get('content-type') || '').split(';')[0].toLowerCase();
  if (!/^(?:image\/(?:png|jpeg|webp)|video\/(?:mp4|webm))$/.test(mime)) throw new Error('SHARE_ASSET_REQUIRES_UPLOAD');
  const limit = mime.startsWith('video/') ? 120 * 1024 * 1024 : 32 * 1024 * 1024;
  if (Number(response.headers.get('content-length')) > limit) throw new Error('SHARE_ASSET_SIZE_INVALID');
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) { await reader.cancel(); throw new Error('SHARE_ASSET_SIZE_INVALID'); }
    chunks.push(value);
  }
  return new Promise((resolve, reject) => {
    const fileReader = new FileReader();
    fileReader.onload = () => resolve(String(fileReader.result));
    fileReader.onerror = () => reject(new Error('SHARE_ASSET_REQUIRES_UPLOAD'));
    fileReader.readAsDataURL(new Blob(chunks, { type: mime }));
  });
}

export async function prepareCommunityInspirationDraft(options = {}) {
  const draft = buildCommunityInspirationDraft(options);
  return {
    ...draft,
    // A revoked/expired source must not prevent opening the replacement upload.
    image: await blobUrlToDataUrl(draft.image).catch(() => draft.image)
  };
}
