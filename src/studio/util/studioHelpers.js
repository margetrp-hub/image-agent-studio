import { assetPath } from './assets.js';
import { orderTemplates } from './formatters.js';
import { dataUrlToFile } from './mask.js';
import { SUPPORTED_IMAGE_TYPES } from './reference.js';

export const WORKSPACES = [
  { value: 'image', label: '图片创作' },
  { value: 'inspiration', label: '灵感库' },
  { value: 'video', label: '视频创作' },
  { value: 'history', label: '历史图库' }
];

export const CATEGORY_LABELS = {
  'My Highlights': '我的高赞',
  'Architecture & Spaces': '建筑空间',
  'Brand & Logos': '品牌标识',
  'Characters & People': '人物角色',
  'Charts & Infographics': '图表信息图',
  'Community Prompts': '社区灵感',
  'Documents & Publishing': '文档出版',
  'Fashion & Beauty': '时尚美妆',
  'Games & Entertainment': '游戏娱乐',
  'History & Classical Themes': '历史古风',
  'Illustration & Art': '插画艺术',
  'Other Use Cases': '其他场景',
  'Photography & Realism': '摄影写实',
  'Posters & Typography': '海报字体',
  'Products & E-commerce': '产品电商',
  'Scenes & Storytelling': '场景叙事',
  'UI & Interfaces': '界面交互'
};

export const REFERENCE_ROLES = [
  { value: 'identity', label: '主体' },
  { value: 'style', label: '风格' },
  { value: 'composition', label: '构图' },
  { value: 'product', label: '产品' }
];

export const CATEGORY_COVERS = {
  'My Highlights': 'latest',
  'Architecture & Spaces': 'architecture',
  'Brand & Logos': 'brand',
  'Characters & People': 'character',
  'Charts & Infographics': 'infographic',
  'Community Prompts': 'latest',
  'Documents & Publishing': 'document',
  'Fashion & Beauty': 'photo',
  'Games & Entertainment': 'gallery',
  'History & Classical Themes': 'history',
  'Illustration & Art': 'illustration',
  'Other Use Cases': 'other',
  'Photography & Realism': 'photo',
  'Posters & Typography': 'poster',
  'Products & E-commerce': 'product',
  'Scenes & Storytelling': 'scene',
  'UI & Interfaces': 'ui'
};

export function imageMimeExtension(mime) {
  const value = String(mime || '').toLowerCase();
  if (value.includes('jpeg') || value.includes('jpg')) return 'jpg';
  if (value.includes('webp')) return 'webp';
  return 'png';
}

export async function imageUrlToFile(url, filename = 'canvas-reference.png') {
  const source = String(url || '');
  if (!source) throw new Error('CANVAS_IMAGE_EMPTY');
  if (source.startsWith('data:')) return dataUrlToFile(source, filename);
  const response = await fetch(assetPath(source));
  if (!response.ok) throw new Error(`CANVAS_IMAGE_HTTP_${response.status}`);
  const blob = await response.blob();
  const type = blob.type || 'image/png';
  if (!SUPPORTED_IMAGE_TYPES.has(type)) throw new Error('CANVAS_IMAGE_UNSUPPORTED');
  const cleanName = filename.replace(/\.[a-z0-9]+$/i, '');
  return new File([blob], `${cleanName}.${imageMimeExtension(type)}`, { type });
}

export function referenceRoleLabel(value) {
  return REFERENCE_ROLES.find((item) => item.value === value)?.label || REFERENCE_ROLES[0].label;
}

export function collectStateBlobUrls({ results = [], videoResults = [], canvasNodes = [], previewImage = null, previewVideo = null } = {}) {
  const urls = new Set();
  const collect = (value) => {
    const url = String(value || '');
    if (url.startsWith('blob:')) urls.add(url);
  };
  results.forEach(collect);
  videoResults.forEach(collect);
  canvasNodes.forEach((node) => {
    collect(node?.url);
    collect(node?.fallbackUrl);
  });
  collect(previewImage?.url);
  collect(typeof previewVideo === 'string' ? previewVideo : previewVideo?.url);
  return urls;
}

export function revokeBlobUrls(urls) {
  for (const url of urls || []) {
    if (String(url || '').startsWith('blob:')) URL.revokeObjectURL(url);
  }
}

export function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('READ_FILE_FAILED'));
    reader.readAsDataURL(file);
  });
}

export function categoryLabel(value) {
  if (value === 'All') return '全部分类';
  return CATEGORY_LABELS[value] || value || '未分类';
}

export function categoryCover(value, variant = 'thumb') {
  const slug = CATEGORY_COVERS[value] || CATEGORY_COVERS['Other Use Cases'];
  return variant === 'protected'
    ? `/studio-api/library-assets/category-covers/${slug}.jpg`
    : `/images/thumbs/category-covers/${slug}.webp`;
}

export function handleImageFallback(event, fallback) {
  const image = event.currentTarget;
  const nextSrc = fallback ? assetPath(fallback) : '';
  if (nextSrc && image.src !== nextSrc && image.dataset.fallbackUsed !== 'true') {
    image.dataset.fallbackUsed = 'true';
    image.src = nextSrc;
    return;
  }
  image.hidden = true;
  image.closest('.categoryThumbs, .caseMedia')?.classList.add('imageMissing');
}

export function buildCategoryGroups(cases) {
  const groups = new Map();
  const protectedAssets = (cases || []).some((item) => String(item?.thumbnail || item?.image || item?.image_url || '').startsWith('/studio-api/'));
  for (const item of orderTemplates(cases || [])) {
    const key = item.category || 'Other Use Cases';
    if (!groups.has(key)) {
      groups.set(key, {
        id: key,
        label: categoryLabel(key),
        count: 0,
        cover: categoryCover(key, protectedAssets ? 'protected' : 'thumb'),
        coverFallback: categoryCover(key, protectedAssets ? 'protected' : 'thumb'),
        featured: null,
        samples: []
      });
    }
    const group = groups.get(key);
    group.count += 1;
    if (!group.featured && (item.thumbnail || item.image || item.image_url)) group.featured = item;
    if (group.samples.length < 3) group.samples.push(item);
  }
  return [...groups.values()].sort((left, right) => right.count - left.count || left.label.localeCompare(right.label, 'zh-CN'));
}

export function connectionReady(settings, apiKey, isAuthenticated) {
  if (settings.apiKeySource === 'platform') return Boolean(isAuthenticated && settings.platformProviderId);
  if (settings.apiKeySource === 'linked') {
    return Boolean(isAuthenticated && settings.providerProfileId);
  }
  if (settings.apiKeySource === 'manual') {
    return Boolean(settings.manualApiKey?.trim() && settings.manualGatewayBaseUrl?.trim());
  }
  return Boolean(isAuthenticated && apiKey?.key);
}

export function providerSetupMessage(settings, providerRequest, t) {
  if (settings.apiKeySource === 'platform') return t('statusMessages.platformProviderRequired', '请登录并选择可用的平台供应商。');
  if (settings.apiKeySource === 'linked' && !providerRequest?.providerConnectionId) {
    return t('statusMessages.providerConnectionRequired', '请先绑定供应商账号。');
  }
  if (settings.apiKeySource === 'manual') {
    if (!providerRequest?.gatewayBaseUrl) return t('statusMessages.gatewayRequired', '请先填写接口地址。');
    if (!providerRequest?.apiKey) return t('statusMessages.keyRequired', '请先填写密钥。');
  }
  return t('statusMessages.accountPreparing', '账号连接还在准备中。');
}

export function workspaceLabel(value) {
  return WORKSPACES.find((item) => item.value === value)?.label || WORKSPACES[0].label;
}
