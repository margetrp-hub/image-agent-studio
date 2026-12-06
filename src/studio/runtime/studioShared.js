import { ImageIcon, Images, ScanLine } from 'lucide-react';
import { createHistoryCanvasBuilder } from '../canvas/historyCanvas.js';
import { createCurrentSessionSerializers } from '../state/sessionPersistence.js';
import { createHistoryPersistence } from '../storage/historyPersistence.js';
import { createCurrentSessionStorage } from '../storage/currentSessionStorage.js';
import {
  clearHistoryItems,
  deleteHistoryItem,
  loadHistoryItems,
  saveHistoryItems
} from '../storage/index.js';
import {
  CANVAS_NODE_HEIGHT,
  CANVAS_NODE_HORIZONTAL_GAP,
  CANVAS_NODE_WIDTH
} from '../util/canvasConstants.js';
import { GENERATION_QUEUE_LIMIT, isRestorableQueueItem, normalizeQueueStatus } from '../util/generationJobs.js';
import {
  normalizeCount,
  normalizeModeration,
  normalizeOutputFormat,
  normalizeQuality,
  normalizeResolutionTier,
  normalizeSize
} from '../util/imageOptions.js';
import { loadStaticLibraryData as _loadStaticLibraryData } from '../util/library.js';
import { downloadMetaFromHistoryItem } from '../util/resultFiles.js';
import { hasRestorableServerGeneration as _hasRestorableServerGeneration } from '../util/sessionPredicates.js';
import {
  normalizeVideoAspect,
  normalizeVideoDuration,
  normalizeVideoFps,
  normalizeVideoMotion,
  normalizeVideoQuality,
  normalizeVideoStyle
} from '../util/videoOptions.js';

export const STUDIO_AUTHOR = 'ohlao';
export const IMAGE_MODELS = ['gpt-image-2', 'gpt-image-1', 'gpt-image-1-mini'];
export const VIDEO_MODELS = [];
export const IMAGE_GENERATION_ROUTE_LABEL = '自动选择';
export const DESK_MODES = [
  { value: 'image', label: '文生图', icon: ImageIcon },
  { value: 'edit', label: '参考图', icon: Images },
  { value: 'mask', label: 'Mask', icon: ScanLine }
];
export const INITIAL_TEMPLATE_LIMIT = 12;
export const TEMPLATE_PAGE_SIZE = 12;
export const HISTORY_PAGE_SIZE = 20;
export const FALLBACK_PROMPT_PRESETS = [];
export const FALLBACK_VIDEO_INSPIRATIONS = [
  {
    id: 'video-product-launch',
    kind: 'video-inspiration',
    title: '产品发布短片',
    intent: '商业广告',
    summary: '棚拍质感，镜头推近，突出材质和卖点。',
    prompt: '生成一段 5 秒产品发布短片：产品保持真实结构和材质，镜头从中景缓慢推近到细节特写，背景干净，灯光有高级棚拍质感，画面稳定，不出现字幕、水印或变形。',
    videoAspect: '16:9',
    videoDuration: 5,
    videoFps: 24,
    videoMotion: 'push_in',
    videoStyle: 'product_ad',
    videoQuality: 'high',
    negativePrompt: '文字、水印、畸变、产品结构变化、手指遮挡',
    sourceLabel: '开源视频模板 · CC BY 4.0',
    image: '/studio-api/library-assets/videos/video-product-launch.webp',
    thumbnail: '/studio-api/library-assets/thumbs/videos/video-product-launch.webp'
  },
  {
    id: 'video-social-hook',
    kind: 'video-inspiration',
    title: '社媒开场钩子',
    intent: '短视频封面',
    summary: '第一秒有动作，竖屏抓人，适合社媒投放。',
    prompt: '生成一段适合社媒开场的 5 秒竖屏视频：主体在第一秒有清晰动作，镜头轻微前推，色彩干净，节奏明确，画面有封面感，不出现字幕或平台水印。',
    videoAspect: '9:16',
    videoDuration: 5,
    videoFps: 24,
    videoMotion: 'push_in',
    videoStyle: 'realistic',
    videoQuality: 'standard',
    negativePrompt: '字幕、水印、过度闪烁、脸部变形、背景穿帮',
    sourceLabel: '开源视频模板 · CC BY 4.0',
    image: '/studio-api/library-assets/videos/video-social-hook.webp',
    thumbnail: '/studio-api/library-assets/thumbs/videos/video-social-hook.webp'
  },
  {
    id: 'video-architecture-walkthrough',
    kind: 'video-inspiration',
    title: '建筑空间漫游',
    intent: '空间展示',
    summary: '沿空间轴线前进，展示材质、光线和尺度。',
    prompt: '生成一段建筑空间漫游视频：镜头沿空间轴线缓慢前进，保持垂直线稳定，展示墙面材质、自然光线和空间尺度，真实摄影风格，运动顺滑。',
    videoAspect: '16:9',
    videoDuration: 10,
    videoFps: 24,
    videoMotion: 'push_in',
    videoStyle: 'realistic',
    videoQuality: 'high',
    negativePrompt: '透视扭曲、墙体变形、漂浮家具、文字水印',
    sourceLabel: '开源视频模板 · CC BY 4.0',
    image: '/studio-api/library-assets/videos/video-architecture-walkthrough.webp',
    thumbnail: '/studio-api/library-assets/thumbs/videos/video-architecture-walkthrough.webp'
  },
  {
    id: 'video-cinematic-portrait',
    kind: 'video-inspiration',
    title: '电影感人物镜头',
    intent: '人物氛围',
    summary: '浅景深、逆光、轻微横移，突出情绪。',
    prompt: '生成一段电影感人物视频：主体表情自然，浅景深，柔和逆光，镜头缓慢横移，背景有真实空间层次，动作克制，画面稳定，有胶片质感。',
    videoAspect: '16:9',
    videoDuration: 5,
    videoFps: 24,
    videoMotion: 'pan',
    videoStyle: 'cinematic',
    videoQuality: 'high',
    negativePrompt: '脸部变形、多余手指、眼神漂移、字幕、水印',
    sourceLabel: '开源视频模板 · CC BY 4.0',
    image: '/studio-api/library-assets/videos/video-cinematic-portrait.webp',
    thumbnail: '/studio-api/library-assets/thumbs/videos/video-cinematic-portrait.webp'
  },
  {
    id: 'video-ui-flow',
    kind: 'video-inspiration',
    title: '界面操作演示',
    intent: '产品功能',
    summary: '干净界面，模拟点击和状态切换。',
    prompt: '生成一段产品界面操作演示视频：界面清晰，镜头固定，按钮和面板状态自然切换，动效克制，像真实软件录屏的高级演示，不出现多余文字或水印。',
    videoAspect: '16:9',
    videoDuration: 5,
    videoFps: 30,
    videoMotion: 'static',
    videoStyle: 'product_ad',
    videoQuality: 'standard',
    negativePrompt: '乱码文字、错位界面、闪烁、鼠标变形、水印',
    sourceLabel: '开源视频模板 · CC BY 4.0',
    image: '/studio-api/library-assets/videos/video-ui-flow.webp',
    thumbnail: '/studio-api/library-assets/thumbs/videos/video-ui-flow.webp'
  },
  {
    id: 'video-food-closeup',
    kind: 'video-inspiration',
    title: '美食细节特写',
    intent: '餐饮内容',
    summary: '微距、热气、材质流动，适合菜单宣传。',
    prompt: '生成一段美食微距特写视频：镜头缓慢推近，能看到食物表面质感、热气和轻微流动，光线温暖自然，背景简洁，画面真实诱人。',
    videoAspect: '9:16',
    videoDuration: 5,
    videoFps: 24,
    videoMotion: 'push_in',
    videoStyle: 'realistic',
    videoQuality: 'high',
    negativePrompt: '过度油腻、食物变形、文字、水印、餐具穿模',
    sourceLabel: '开源视频模板 · CC BY 4.0',
    image: '/studio-api/library-assets/videos/video-food-closeup.webp',
    thumbnail: '/studio-api/library-assets/thumbs/videos/video-food-closeup.webp'
  },
  {
    id: 'video-fashion-turntable',
    kind: 'video-inspiration',
    title: '服饰环绕展示',
    intent: '电商种草',
    summary: '人物或单品环绕，展示轮廓和材质。',
    prompt: '生成一段服饰环绕展示视频：主体保持稳定，镜头轻微环绕，展示衣料质感、廓形和细节，光线干净，动作自然，适合电商和种草短片。',
    videoAspect: '9:16',
    videoDuration: 5,
    videoFps: 24,
    videoMotion: 'orbit',
    videoStyle: 'realistic',
    videoQuality: 'standard',
    negativePrompt: '肢体变形、衣服融化、图案漂移、文字水印',
    sourceLabel: '开源视频模板 · CC BY 4.0',
    image: '/studio-api/library-assets/videos/video-fashion-turntable.webp',
    thumbnail: '/studio-api/library-assets/thumbs/videos/video-fashion-turntable.webp'
  },
  {
    id: 'video-animation-mascot',
    kind: 'video-inspiration',
    title: '角色动画循环',
    intent: 'IP角色',
    summary: '轻动作循环，适合品牌角色和表情包。',
    prompt: '生成一段角色动画循环视频：角色保持一致，做一个轻微挥手或点头动作，动作可循环，背景简洁，表情友好，画面干净，不出现字幕或水印。',
    videoAspect: '1:1',
    videoDuration: 5,
    videoFps: 24,
    videoMotion: 'static',
    videoStyle: 'animation',
    videoQuality: 'standard',
    negativePrompt: '角色漂移、五官变化、肢体断裂、文字、水印',
    sourceLabel: '开源视频模板 · CC BY 4.0',
    image: '/studio-api/library-assets/videos/video-animation-mascot.webp',
    thumbnail: '/studio-api/library-assets/thumbs/videos/video-animation-mascot.webp'
  },
  {
    id: 'video-event-kv-motion',
    kind: 'video-inspiration',
    title: '活动主视觉动态化',
    intent: '营销物料',
    summary: '把主视觉做成轻动态，适合投屏和社媒。',
    prompt: '生成一段活动主视觉动态视频：保留主视觉主体，背景元素轻微漂移，光影有层次，镜头缓慢拉远，适合大屏和社媒投放，不出现额外文字或水印。',
    videoAspect: '16:9',
    videoDuration: 5,
    videoFps: 24,
    videoMotion: 'pull_out',
    videoStyle: 'cinematic',
    videoQuality: 'standard',
    negativePrompt: '文字错乱、主体变形、过度粒子、水印',
    sourceLabel: '开源视频模板 · CC BY 4.0',
    image: '/studio-api/library-assets/videos/video-event-kv-motion.webp',
    thumbnail: '/studio-api/library-assets/thumbs/videos/video-event-kv-motion.webp'
  },
  {
    id: 'video-scene-establishing',
    kind: 'video-inspiration',
    title: '场景建立镜头',
    intent: '故事开场',
    summary: '从环境到主体，建立氛围和叙事空间。',
    prompt: '生成一段故事开场的场景建立镜头：镜头从环境缓慢移动到主体，空间层次清楚，光线自然，有电影感，动作克制，适合作为短片第一镜。',
    videoAspect: '16:9',
    videoDuration: 10,
    videoFps: 24,
    videoMotion: 'pan',
    videoStyle: 'cinematic',
    videoQuality: 'high',
    negativePrompt: '镜头抖动、主体消失、空间变形、字幕、水印',
    sourceLabel: '开源视频模板 · CC BY 4.0',
    image: '/studio-api/library-assets/videos/video-scene-establishing.webp',
    thumbnail: '/studio-api/library-assets/thumbs/videos/video-scene-establishing.webp'
  },
  {
    id: 'video-fpv-canyon',
    kind: 'video-inspiration',
    title: 'FPV 峡谷穿梭',
    intent: '航拍奇观',
    summary: '第一视角高速掠过岩壁与瀑布，空间纵深强烈。',
    prompt: '生成一段 FPV 第一视角峡谷穿梭航拍视频：高速稳定掠过陡峭岩壁、雾气与飞泻瀑布，光线穿透峡谷形成丁达尔光束，空间纵深强烈，电影级自然质感，无文字水印。',
    videoAspect: '16:9',
    videoDuration: 5,
    videoFps: 24,
    videoMotion: 'push_in',
    videoStyle: 'cinematic',
    videoQuality: 'high',
    negativePrompt: '画面撕裂、岩壁融化、剧烈抖动、字幕、水印',
    sourceLabel: '开源视频模板 · CC BY 4.0',
    image: '/studio-api/library-assets/videos/video-fpv-canyon.webp',
    thumbnail: '/studio-api/library-assets/thumbs/videos/video-fpv-canyon.webp'
  },
  {
    id: 'video-cyber-rain-street',
    kind: 'video-inspiration',
    title: '霓虹雨夜街景',
    intent: '氛围叙事',
    summary: '湿润地面倒映霓虹灯牌，镜头平稳前推。',
    prompt: '生成一段雨夜赛博街头氛围短片：湿润柏油路面清晰倒映冷暖霓虹光影，细雨飘落，镜头沿着巷道平稳前推，景深层次分明，电影胶片调色，无文字水印。',
    videoAspect: '16:9',
    videoDuration: 5,
    videoFps: 24,
    videoMotion: 'push_in',
    videoStyle: 'cinematic',
    videoQuality: 'high',
    negativePrompt: '畸变人群、乱码招牌、闪烁噪点、文字、水印',
    sourceLabel: '开源视频模板 · CC BY 4.0',
    image: '/studio-api/library-assets/videos/video-cyber-rain-street.webp',
    thumbnail: '/studio-api/library-assets/thumbs/videos/video-cyber-rain-street.webp'
  },
  {
    id: 'video-ink-fluid-art',
    kind: 'video-inspiration',
    title: '水墨流金演化',
    intent: '国风视觉',
    summary: '宣纸上墨韵与金粉自然晕染流动，适合片头包装。',
    prompt: '生成一段东方意境水墨流金演化动画：温润宣纸纹理上浓淡墨韵与细碎金粉缓慢晕染交融，形成山峦流云轮廓，镜头微幅环绕，流动优雅自然，适合国风片头，无水印。',
    videoAspect: '16:9',
    videoDuration: 5,
    videoFps: 24,
    videoMotion: 'orbit',
    videoStyle: 'animation',
    videoQuality: 'high',
    negativePrompt: '色块噪点、生硬切变、现代杂物、字幕、水印',
    sourceLabel: '开源视频模板 · CC BY 4.0',
    image: '/studio-api/library-assets/videos/video-ink-fluid-art.webp',
    thumbnail: '/studio-api/library-assets/thumbs/videos/video-ink-fluid-art.webp'
  },
  {
    id: 'video-macro-watchwork',
    kind: 'video-inspiration',
    title: '精密机芯微距',
    intent: '奢品微距',
    summary: '微距浅景深展现齿轮擒纵机械律动与金属光泽。',
    prompt: '生成一段奢品机械表机芯微距广告短片：极浅景深聚焦镀金齿轮、红宝石轴承与擒纵机构精准律动，镜头缓缓推近，金属拉丝与倒角高光细腻锐利，商业棚拍质感，无水印。',
    videoAspect: '1:1',
    videoDuration: 5,
    videoFps: 30,
    videoMotion: 'push_in',
    videoStyle: 'product_ad',
    videoQuality: 'high',
    negativePrompt: '齿轮穿模、金属变形、闪烁伪影、文字、水印',
    sourceLabel: '开源视频模板 · CC BY 4.0',
    image: '/studio-api/library-assets/videos/video-macro-watchwork.webp',
    thumbnail: '/studio-api/library-assets/thumbs/videos/video-macro-watchwork.webp'
  }
];
export const HISTORY_KEY = 'image-sub2api-studio:history:v1';
export const LEGACY_HISTORY_KEY = 'ohlaoo-studio:history:v1';
export const HISTORY_SCOPE_PREFIX = 'image-sub2api-studio:history:v2';
export const LEGACY_HISTORY_SCOPE_PREFIX = 'ohlaoo-studio:history:v2';
export const CURRENT_SESSION_KEY = 'image-sub2api-studio:current-session:v1';
export const LOCAL_HISTORY_LIMIT = 30;
export const PROMPT_PRESETS = FALLBACK_PROMPT_PRESETS;

export function hasRestorableServerGeneration(session) {
  return _hasRestorableServerGeneration(session, isRestorableQueueItem);
}

export const {
  normalizeCachedCurrentSession,
  prepareCurrentSessionForServer,
  serializeAssistantMessage,
  serializePromptSuggestion,
  serializeGenerationQueueItem
} = createCurrentSessionSerializers({
  generationQueueLimit: GENERATION_QUEUE_LIMIT,
  imageModels: IMAGE_MODELS,
  videoModels: VIDEO_MODELS,
  normalizeQueueStatus,
  normalizeSize,
  normalizeQuality,
  normalizeResolutionTier,
  normalizeOutputFormat,
  normalizeModeration,
  normalizeCount,
  normalizeVideoAspect,
  normalizeVideoDuration,
  normalizeVideoFps,
  normalizeVideoMotion,
  normalizeVideoStyle,
  normalizeVideoQuality
});

export const {
  loadCurrentSession,
  loadActiveCurrentSession,
  saveCurrentSession,
  clearCurrentSessionCache,
  sessionSnapshotComparePayload
} = createCurrentSessionStorage({
  storageKey: CURRENT_SESSION_KEY,
  normalizeCachedCurrentSession,
  prepareCurrentSessionForServer
});

export function loadStaticLibraryData(options = {}) {
  return _loadStaticLibraryData({
    promptPresets: PROMPT_PRESETS,
    videoInspirations: FALLBACK_VIDEO_INSPIRATIONS,
    ...options
  });
}

export const {
  historyStorageKey,
  loadHistory,
  saveHistory,
  loadPersistedHistory,
  deletePersistedHistory,
  clearPersistedHistory
} = createHistoryPersistence({
  historyKey: HISTORY_KEY,
  legacyHistoryKey: LEGACY_HISTORY_KEY,
  historyScopePrefix: HISTORY_SCOPE_PREFIX,
  legacyHistoryScopePrefix: LEGACY_HISTORY_SCOPE_PREFIX,
  localHistoryLimit: LOCAL_HISTORY_LIMIT,
  loadHistoryItems,
  saveHistoryItems,
  deleteHistoryItem,
  clearHistoryItems
});

export const { buildCanvasNodeFromHistoryItem } = createHistoryCanvasBuilder({
  canvasNodeWidth: CANVAS_NODE_WIDTH,
  canvasNodeHeight: CANVAS_NODE_HEIGHT,
  canvasNodeHorizontalGap: CANVAS_NODE_HORIZONTAL_GAP,
  downloadMetaFromHistoryItem
});
