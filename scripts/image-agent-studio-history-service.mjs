// Author: ohlao
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { chmodSync, createReadStream, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Agent, FormData as UndiciFormData, fetch as undiciFetch } from 'undici';
import { createServiceConfig } from './studio-service/config.js';
import {
  clientIpFromRequest,
  evaluateCors,
  hasNonLoopbackOrigin,
  isLoopbackHostHeader,
  isLoopbackOrPrivateIp,
  truncateNodeJobsPreservingProtected
} from './studio-service/networkSecurity.js';
import { createGatewayAuth } from './studio-service/gatewayAuth.js';
import { createCommunityPromptStore, sanitizeCommunityPrompt } from './studio-service/communityPrompts.js';
import { atomicWriteJson, parseJsonText } from './studio-service/jsonFiles.js';
import { createKeyedLock } from './studio-service/keyedLock.js';
import { serverJobFingerprint } from './studio-service/jobFingerprint.js';
import { createSafeLookup, PlatformProviderError, redactPlatformValue, validatePlatformUrl } from './studio-service/platformProviders.js';
import { createPublicPromptStore } from './studio-service/publicPrompts.js';
import {
  annotateProviderModels,
  applyProviderEndpoint,
  buildProviderImageEditPlan,
  buildProviderImageGenerationPlan,
  buildProviderVideoGenerationPlan,
  normalizeProviderImageItems,
  normalizeProviderVideoTask,
  providerProfile
} from './studio-service/providerProfiles.js';
import { createLoginFailureLimiter, createStandaloneAuthStore } from './studio-service/standaloneAuth.js';
import { multilineText, promptText, text, validatePromptLengths } from './studio-service/text.js';
import { createUserBackupService } from './studio-service/userBackup.js';
import { recoverUserRestore } from './studio-service/restoreTransaction.js';
import { createUserStorage } from './studio-service/userStorage.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const {
  PORT,
  HOST,
  DATA_DIR,
  LIBRARY_DIR,
  LIBRARY_ASSET_DIRS,
  AUTH_MODE,
  AUTH_REGISTRATION_MODE,
  AUTH_DATABASE_PATH,
  AUTH_SESSION_TTL_MS,
  AUTH_PASSWORD_MIN_LENGTH,
  AUTH_PASSWORD_ITERATIONS,
  AUTH_LOGIN_MAX_FAILURES,
  AUTH_LOGIN_FAILURE_WINDOW_MS,
  AUTH_GLOBAL_LOGIN_MAX_ATTEMPTS,
  AUTH_LOGIN_MAX_CONCURRENCY,
  AUTH_LOGIN_MAX_BODY_BYTES,
  CREDITS_ENABLED,
  USER_PROVIDER_ONLY,
  STUDIO_MASTER_KEY,
  ALLOW_PRIVATE_PROVIDER_URLS,
  AI_GATEWAY_BASE_URL,
  GATEWAY_TYPE,
  GATEWAY_AUTH,
  STUDIO_EMBED_GATEWAY_BASE_URL,
  STUDIO_EMBED_ORIGINS,
  PROVIDER_BASE_URL,
  PROVIDER_API_KEY,
  PROVIDER_TYPE,
  PROVIDER_CHAT_MODEL,
  HISTORY_LIMIT,
  SESSION_NODE_LIMIT,
  SESSION_URL_LIMIT,
  SESSION_QUEUE_LIMIT,
  SESSION_MESSAGE_LIMIT,
  SESSION_ASSET_PREFIX,
  JOB_LIMIT,
  JOB_TIMEOUT_MS,
  GATEWAY_FETCH_TIMEOUT_MS,
  JOB_CONCURRENCY,
  JOB_ACTIVE_STATUSES,
  VIDEO_POLL_INTERVAL_MS,
  VIDEO_POLL_MAX_TRANSIENT_FAILURES,
  SERVICE_STARTED_AT,
  SERVICE_VERSION,
  MAX_BODY_BYTES,
  MAX_IMAGE_BYTES,
  MAX_VIDEO_BYTES,
  ALLOWED_ORIGINS,
  LOCAL_WORKSPACE_TOKEN,
  BOOTSTRAP_TOKEN,
  TRUSTED_PROXIES
} = createServiceConfig({ scriptsDir: __dirname });

const gatewayAuth = createGatewayAuth({ baseUrl: AI_GATEWAY_BASE_URL, type: GATEWAY_TYPE, credentialMode: GATEWAY_AUTH });

// A provider may briefly return 404 while an async video task becomes visible.
// Once that window is exhausted, keep the request ID and fail instead of polling
// a missing task for the full provider timeout.
const VIDEO_POLL_NOT_FOUND_MAX_RETRIES = 3;

const MANUAL_UPDATE_DIR = process.env.STUDIO_MANUAL_UPDATE_DIR || path.join(DATA_DIR, 'manual-update');
const MANUAL_UPDATE_REQUEST_FILE = process.env.STUDIO_MANUAL_UPDATE_REQUEST_FILE || path.join(MANUAL_UPDATE_DIR, 'request');
const MANUAL_UPDATE_STATUS_FILE = process.env.STUDIO_MANUAL_UPDATE_STATUS_FILE || path.join(MANUAL_UPDATE_DIR, 'status.json');

const standaloneAuthStore = AUTH_MODE === 'standalone'
  ? createStandaloneAuthStore({
    databasePath: AUTH_DATABASE_PATH,
    sessionTtlMs: AUTH_SESSION_TTL_MS,
    passwordIterations: AUTH_PASSWORD_ITERATIONS,
    minimumPasswordLength: AUTH_PASSWORD_MIN_LENGTH,
    loginMaxFailures: AUTH_LOGIN_MAX_FAILURES,
    loginFailureWindowMs: AUTH_LOGIN_FAILURE_WINDOW_MS,
    billingDefaults: { creditsEnabled: CREDITS_ENABLED },
    providerMasterKey: STUDIO_MASTER_KEY,
    allowPrivateProviderUrls: ALLOW_PRIVATE_PROVIDER_URLS,
    providerFetchImpl: undiciFetch
  })
  : null;
const standaloneLoginIpLimiter = AUTH_MODE === 'standalone'
  ? createLoginFailureLimiter({ maxFailures: Math.max(10, AUTH_LOGIN_MAX_FAILURES * 2), windowMs: AUTH_LOGIN_FAILURE_WINDOW_MS })
  : null;
const standaloneLoginAccountLimiter = AUTH_MODE === 'standalone'
  ? createLoginFailureLimiter({ maxFailures: AUTH_LOGIN_MAX_FAILURES, windowMs: AUTH_LOGIN_FAILURE_WINDOW_MS })
  : null;
const standaloneLoginAttempts = [];
let standaloneLoginInFlight = 0;
const LIBRARY_LICENSE = {
  name: '社区提示词模板 · CC BY 4.0',
  spdx: 'CC-BY-4.0',
  url: 'https://creativecommons.org/licenses/by/4.0/',
  notice: '提示词模板内容来自公开社区，遵循 CC BY 4.0 许可证；使用和改编时请保留原作者或来源归属。'
};
const PROMPT_PRESETS = [
  {
    id: 'image-product-poster',
    mode: 'image',
    title: '产品海报',
    prompt: '生成一张高级产品海报：主体清晰居中，保留产品真实结构和材质，使用精致棚拍光线，背景干净，有足够标题留白，整体适合商业投放。',
    tag: 'product'
  },
  {
    id: 'image-social-cover',
    mode: 'image',
    title: '社媒封面',
    prompt: '生成一张社媒封面图：画面有强焦点，版式现代，颜色鲜明但不过度，预留短标题空间，光影精致，适合内容平台、短视频或活动封面。',
    tag: 'social'
  },
  {
    id: 'image-portrait',
    mode: 'image',
    title: '头像写真',
    prompt: '生成一张精修头像写真：保留自然肤质和真实五官，眼神有表达力，背景干净，柔和侧光，气质自信，成片接近高端编辑写真。',
    tag: 'portrait'
  },
  {
    id: 'image-commerce-main',
    mode: 'image',
    title: '电商主图',
    prompt: '生成一张电商主图：保持产品身份不变，提升光线和质感，去除杂乱元素，主体居中清楚，画面适合商城首图展示。',
    tag: 'commerce'
  },
  {
    id: 'video-product-spot',
    mode: 'video',
    title: '产品短片',
    prompt: '生成一段 5 秒产品广告视频：产品保持真实结构和材质，镜头缓慢推进，精致棚拍光线，背景干净，有高级商业感，运动稳定，不要文字水印。'
  },
  {
    id: 'video-cinematic-shot',
    mode: 'video',
    title: '电影镜头',
    prompt: '生成一段电影感视频：主体清晰，浅景深，柔和逆光，镜头缓慢横移，环境有真实空间层次，动作自然，画面稳定。'
  },
  {
    id: 'video-architecture-tour',
    mode: 'video',
    title: '建筑漫游',
    prompt: '生成一段建筑空间漫游视频：镜头沿空间轴线缓慢前进，保持垂直线稳定，展示材质、光线和空间尺度，真实摄影风格。'
  },
  {
    id: 'video-social-motion',
    mode: 'video',
    title: '社媒动态',
    prompt: '生成一段适合短视频封面的动态视频：主体有轻微动作，镜头节奏清晰，色彩干净，第一秒抓人，画面不要出现字幕或水印。'
  }
];
const VIDEO_INSPIRATIONS = [
  {
    id: 'video-product-launch',
    kind: 'video-inspiration',
    title: '产品发布短片',
    intent: '商业广告',
    summary: '棚拍质感，镜头推近，突出材质和卖点。',
    sourceLabel: '开源视频模板 · CC BY 4.0',
    image: '/studio-api/library-assets/videos/video-product-launch.webp',
    thumbnail: '/studio-api/library-assets/thumbs/videos/video-product-launch.webp',
    prompt: '生成一段 5 秒产品发布短片：产品保持真实结构和材质，镜头从中景缓慢推近到细节特写，背景干净，灯光有高级棚拍质感，画面稳定，不出现字幕、水印或变形。',
    videoAspect: '16:9',
    videoDuration: 5,
    videoFps: 24,
    videoMotion: 'push_in',
    videoStyle: 'product_ad',
    videoQuality: 'high',
    negativePrompt: '文字、水印、畸变、产品结构变化、手指遮挡'
  },
  {
    id: 'video-social-hook',
    kind: 'video-inspiration',
    title: '社媒开场钩子',
    intent: '短视频封面',
    summary: '第一秒有动作，竖屏抓人，适合社媒投放。',
    sourceLabel: '开源视频模板 · CC BY 4.0',
    image: '/studio-api/library-assets/videos/video-social-hook.webp',
    thumbnail: '/studio-api/library-assets/thumbs/videos/video-social-hook.webp',
    prompt: '生成一段适合社媒开场的 5 秒竖屏视频：主体在第一秒有清晰动作，镜头轻微前推，色彩干净，节奏明确，画面有封面感，不出现字幕或平台水印。',
    videoAspect: '9:16',
    videoDuration: 5,
    videoFps: 24,
    videoMotion: 'push_in',
    videoStyle: 'realistic',
    videoQuality: 'standard',
    negativePrompt: '字幕、水印、过度闪烁、脸部变形、背景穿帮'
  },
  {
    id: 'video-architecture-walkthrough',
    kind: 'video-inspiration',
    title: '建筑空间漫游',
    intent: '空间展示',
    summary: '沿空间轴线前进，展示材质、光线和尺度。',
    sourceLabel: '开源视频模板 · CC BY 4.0',
    image: '/studio-api/library-assets/videos/video-architecture-walkthrough.webp',
    thumbnail: '/studio-api/library-assets/thumbs/videos/video-architecture-walkthrough.webp',
    prompt: '生成一段建筑空间漫游视频：镜头沿空间轴线缓慢前进，保持垂直线稳定，展示墙面材质、自然光线和空间尺度，真实摄影风格，运动顺滑。',
    videoAspect: '16:9',
    videoDuration: 10,
    videoFps: 24,
    videoMotion: 'push_in',
    videoStyle: 'realistic',
    videoQuality: 'high',
    negativePrompt: '透视扭曲、墙体变形、漂浮家具、文字水印'
  },
  {
    id: 'video-cinematic-portrait',
    kind: 'video-inspiration',
    title: '电影感人物镜头',
    intent: '人物氛围',
    summary: '浅景深、逆光、轻微横移，突出情绪。',
    sourceLabel: '开源视频模板 · CC BY 4.0',
    image: '/studio-api/library-assets/videos/video-cinematic-portrait.webp',
    thumbnail: '/studio-api/library-assets/thumbs/videos/video-cinematic-portrait.webp',
    prompt: '生成一段电影感人物视频：主体表情自然，浅景深，柔和逆光，镜头缓慢横移，背景有真实空间层次，动作克制，画面稳定，有胶片质感。',
    videoAspect: '16:9',
    videoDuration: 5,
    videoFps: 24,
    videoMotion: 'pan',
    videoStyle: 'cinematic',
    videoQuality: 'high',
    negativePrompt: '脸部变形、多余手指、眼神漂移、字幕、水印'
  },
  {
    id: 'video-ui-flow',
    kind: 'video-inspiration',
    title: '界面操作演示',
    intent: '产品功能',
    summary: '干净界面，模拟点击和状态切换。',
    sourceLabel: '开源视频模板 · CC BY 4.0',
    image: '/studio-api/library-assets/videos/video-ui-flow.webp',
    thumbnail: '/studio-api/library-assets/thumbs/videos/video-ui-flow.webp',
    prompt: '生成一段产品界面操作演示视频：界面清晰，镜头固定，按钮和面板状态自然切换，动效克制，像真实软件录屏的高级演示，不出现多余文字或水印。',
    videoAspect: '16:9',
    videoDuration: 5,
    videoFps: 30,
    videoMotion: 'static',
    videoStyle: 'product_ad',
    videoQuality: 'standard',
    negativePrompt: '乱码文字、错位界面、闪烁、鼠标变形、水印'
  },
  {
    id: 'video-food-closeup',
    kind: 'video-inspiration',
    title: '美食细节特写',
    intent: '餐饮内容',
    summary: '微距、热气、材质流动，适合菜单宣传。',
    sourceLabel: '开源视频模板 · CC BY 4.0',
    image: '/studio-api/library-assets/videos/video-food-closeup.webp',
    thumbnail: '/studio-api/library-assets/thumbs/videos/video-food-closeup.webp',
    prompt: '生成一段美食微距特写视频：镜头缓慢推近，能看到食物表面质感、热气和轻微流动，光线温暖自然，背景简洁，画面真实诱人。',
    videoAspect: '9:16',
    videoDuration: 5,
    videoFps: 24,
    videoMotion: 'push_in',
    videoStyle: 'realistic',
    videoQuality: 'high',
    negativePrompt: '过度油腻、食物变形、文字、水印、餐具穿模'
  },
  {
    id: 'video-fashion-turntable',
    kind: 'video-inspiration',
    title: '服饰环绕展示',
    intent: '电商种草',
    summary: '人物或单品环绕，展示轮廓和材质。',
    sourceLabel: '开源视频模板 · CC BY 4.0',
    image: '/studio-api/library-assets/videos/video-fashion-turntable.webp',
    thumbnail: '/studio-api/library-assets/thumbs/videos/video-fashion-turntable.webp',
    prompt: '生成一段服饰环绕展示视频：主体保持稳定，镜头轻微环绕，展示衣料质感、廓形和细节，光线干净，动作自然，适合电商和种草短片。',
    videoAspect: '9:16',
    videoDuration: 5,
    videoFps: 24,
    videoMotion: 'orbit',
    videoStyle: 'realistic',
    videoQuality: 'standard',
    negativePrompt: '肢体变形、衣服融化、图案漂移、文字水印'
  },
  {
    id: 'video-animation-mascot',
    kind: 'video-inspiration',
    title: '角色动画循环',
    intent: 'IP角色',
    summary: '轻动作循环，适合品牌角色和表情包。',
    sourceLabel: '开源视频模板 · CC BY 4.0',
    image: '/studio-api/library-assets/videos/video-animation-mascot.webp',
    thumbnail: '/studio-api/library-assets/thumbs/videos/video-animation-mascot.webp',
    prompt: '生成一段角色动画循环视频：角色保持一致，做一个轻微挥手或点头动作，动作可循环，背景简洁，表情友好，画面干净，不出现字幕或水印。',
    videoAspect: '1:1',
    videoDuration: 5,
    videoFps: 24,
    videoMotion: 'static',
    videoStyle: 'animation',
    videoQuality: 'standard',
    negativePrompt: '角色漂移、五官变化、肢体断裂、文字、水印'
  },
  {
    id: 'video-event-kv-motion',
    kind: 'video-inspiration',
    title: '活动主视觉动态化',
    intent: '营销物料',
    summary: '把主视觉做成轻动态，适合投屏和社媒。',
    sourceLabel: '开源视频模板 · CC BY 4.0',
    image: '/studio-api/library-assets/videos/video-event-kv-motion.webp',
    thumbnail: '/studio-api/library-assets/thumbs/videos/video-event-kv-motion.webp',
    prompt: '生成一段活动主视觉动态视频：保留主视觉主体，背景元素轻微漂移，光影有层次，镜头缓慢拉远，适合大屏和社媒投放，不出现额外文字或水印。',
    videoAspect: '16:9',
    videoDuration: 5,
    videoFps: 24,
    videoMotion: 'pull_out',
    videoStyle: 'cinematic',
    videoQuality: 'standard',
    negativePrompt: '文字错乱、主体变形、过度粒子、水印'
  },
  {
    id: 'video-scene-establishing',
    kind: 'video-inspiration',
    title: '场景建立镜头',
    intent: '故事开场',
    summary: '从环境到主体，建立氛围和叙事空间。',
    sourceLabel: '开源视频模板 · CC BY 4.0',
    image: '/studio-api/library-assets/videos/video-scene-establishing.webp',
    thumbnail: '/studio-api/library-assets/thumbs/videos/video-scene-establishing.webp',
    prompt: '生成一段故事开场的场景建立镜头：镜头从环境缓慢移动到主体，空间层次清楚，光线自然，有电影感，动作克制，适合作为短片第一镜。',
    videoAspect: '16:9',
    videoDuration: 10,
    videoFps: 24,
    videoMotion: 'pan',
    videoStyle: 'cinematic',
    videoQuality: 'high',
    negativePrompt: '镜头抖动、主体消失、空间变形、字幕、水印'
  },
  {
    id: 'video-fpv-canyon',
    kind: 'video-inspiration',
    title: 'FPV 峡谷穿梭',
    intent: '航拍奇观',
    summary: '第一视角高速掠过岩壁与瀑布，空间纵深强烈。',
    sourceLabel: '开源视频模板 · CC BY 4.0',
    image: '/studio-api/library-assets/videos/video-fpv-canyon.webp',
    thumbnail: '/studio-api/library-assets/thumbs/videos/video-fpv-canyon.webp',
    prompt: '生成一段 5 秒 FPV 峡谷穿梭航拍视频：第一视角无人机贴近陡峭岩壁与飞瀑高速掠过，空间纵深强烈，阳光穿过水雾形成丁达尔光束，运动流畅稳定，真实航拍摄影质感，不出现字幕或水印。',
    videoAspect: '16:9',
    videoDuration: 5,
    videoFps: 24,
    videoMotion: 'push_in',
    videoStyle: 'cinematic',
    videoQuality: 'high',
    negativePrompt: '画面卡顿、几何扭曲、撞墙穿模、字幕、水印'
  },
  {
    id: 'video-cyber-rain-street',
    kind: 'video-inspiration',
    title: '霓虹雨夜街景',
    intent: '氛围叙事',
    summary: '湿润地面倒映霓虹灯牌，镜头平稳前推。',
    sourceLabel: '开源视频模板 · CC BY 4.0',
    image: '/studio-api/library-assets/videos/video-cyber-rain-street.webp',
    thumbnail: '/studio-api/library-assets/thumbs/videos/video-cyber-rain-street.webp',
    prompt: '生成一段 5 秒霓虹雨夜街景视频：细雨夜色中的城市巷道，湿润柏油路面清晰倒映霓虹光影，镜头平稳前推，景深层次分明，雨丝与薄雾自然流动，电影感调色，不出现乱码招牌、字幕或水印。',
    videoAspect: '16:9',
    videoDuration: 5,
    videoFps: 24,
    videoMotion: 'push_in',
    videoStyle: 'cinematic',
    videoQuality: 'high',
    negativePrompt: '乱码文字、闪烁噪点、人物畸变、字幕、水印'
  },
  {
    id: 'video-ink-fluid-art',
    kind: 'video-inspiration',
    title: '水墨流金演化',
    intent: '国风视觉',
    summary: '宣纸上墨韵与金粉自然晕染流动，适合片头包装。',
    sourceLabel: '开源视频模板 · CC BY 4.0',
    image: '/studio-api/library-assets/videos/video-ink-fluid-art.webp',
    thumbnail: '/studio-api/library-assets/thumbs/videos/video-ink-fluid-art.webp',
    prompt: '生成一段 5 秒国风意境水墨流金视频：生宣纸肌理上浓淡墨韵与细腻金粉随水流自然晕染、舒展旋转，镜头轻微环绕推近，留白克制高级，东方美学片头质感，不出现文字或水印。',
    videoAspect: '16:9',
    videoDuration: 5,
    videoFps: 24,
    videoMotion: 'orbit',
    videoStyle: 'animation',
    videoQuality: 'high',
    negativePrompt: '生硬贴图、色块闪烁、多余汉字、现代元素、水印'
  },
  {
    id: 'video-macro-watchwork',
    kind: 'video-inspiration',
    title: '精密机芯微距',
    intent: '奢品微距',
    summary: '微距浅景深展现齿轮擒纵机械律动与金属光泽。',
    sourceLabel: '开源视频模板 · CC BY 4.0',
    image: '/studio-api/library-assets/videos/video-macro-watchwork.webp',
    thumbnail: '/studio-api/library-assets/thumbs/videos/video-macro-watchwork.webp',
    prompt: '生成一段 5 秒精密机械表机芯微距视频：极浅景深特写展现游丝、齿轮组与擒纵机构的规律运转，拉丝精钢与倒角黄铜折射细腻冷暖高光，镜头缓缓推近，奢品商业摄影质感，不出现文字或水印。',
    videoAspect: '1:1',
    videoDuration: 5,
    videoFps: 30,
    videoMotion: 'push_in',
    videoStyle: 'product_ad',
    videoQuality: 'high',
    negativePrompt: '齿轮穿模、金属融化、抖动模糊、文字、水印'
  }
];

const jobQueues = new Map();
const activeJobControllers = new Map();
const jobStorageLocks = createKeyedLock();
const userDataLocks = createKeyedLock();
const COMMUNITY_PROMPT_LIMIT = 300;
const gatewayFetchAgent = new Agent({
  headersTimeout: GATEWAY_FETCH_TIMEOUT_MS,
  bodyTimeout: GATEWAY_FETCH_TIMEOUT_MS,
  keepAliveTimeout: 120_000,
  keepAliveMaxTimeout: 120_000,
  ...(JOB_CONCURRENCY > 0 ? { connections: Math.max(8, JOB_CONCURRENCY * 4) } : {})
});
const videoPollAgent = new Agent({
  headersTimeout: GATEWAY_FETCH_TIMEOUT_MS,
  bodyTimeout: GATEWAY_FETCH_TIMEOUT_MS,
  keepAliveTimeout: 10_000,
  keepAliveMaxTimeout: 10_000,
  ...(JOB_CONCURRENCY > 0 ? { connections: Math.max(4, JOB_CONCURRENCY * 2) } : {}),
  pipelining: 0
});
const TRUSTED_ENV_ORIGINS = new Set(
  [PROVIDER_BASE_URL, AI_GATEWAY_BASE_URL, STUDIO_EMBED_GATEWAY_BASE_URL]
    .map((raw) => {
      try {
        return raw ? new URL(raw).origin : '';
      } catch {
        return '';
      }
    })
    .filter(Boolean)
);
const ssrfSafeGatewayAgent = new Agent({
  headersTimeout: GATEWAY_FETCH_TIMEOUT_MS,
  bodyTimeout: GATEWAY_FETCH_TIMEOUT_MS,
  keepAliveTimeout: 120_000,
  keepAliveMaxTimeout: 120_000,
  ...(JOB_CONCURRENCY > 0 ? { connections: Math.max(8, JOB_CONCURRENCY * 4) } : {}),
  connect: { lookup: createSafeLookup(false) }
});
const ssrfSafeVideoPollAgent = new Agent({
  headersTimeout: GATEWAY_FETCH_TIMEOUT_MS,
  bodyTimeout: GATEWAY_FETCH_TIMEOUT_MS,
  keepAliveTimeout: 10_000,
  keepAliveMaxTimeout: 10_000,
  ...(JOB_CONCURRENCY > 0 ? { connections: Math.max(4, JOB_CONCURRENCY * 2) } : {}),
  pipelining: 0,
  connect: { lookup: createSafeLookup(false) }
});

async function safeOutboundFetch(rawUrl, options = {}, { poll = false, fetchImpl = undiciFetch } = {}) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || ''));
  } catch {
    throw new PlatformProviderError('INVALID_PROVIDER_URL');
  }
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) {
    throw new PlatformProviderError('INVALID_PROVIDER_URL');
  }
  const allowTarget = ALLOW_PRIVATE_PROVIDER_URLS || TRUSTED_ENV_ORIGINS.has(parsed.origin);
  if (!allowTarget) {
    validatePlatformUrl(rawUrl, false, { asset: true });
  }
  const dispatcher = allowTarget
    ? (poll ? videoPollAgent : gatewayFetchAgent)
    : (poll ? ssrfSafeVideoPollAgent : ssrfSafeGatewayAgent);
  return fetchImpl(rawUrl, {
    ...options,
    dispatcher: options.dispatcher || dispatcher,
    redirect: 'error'
  });
}

function sendJson(res, status, payload) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(redactProviderSecret(JSON.stringify(payload)));
}

function sendDownloadJson(res, fileName, payload) {
  res.writeHead(200, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Disposition': `attachment; filename="${fileName}"`,
    'Cache-Control': 'no-store'
  });
  res.end(redactProviderSecret(JSON.stringify(payload, null, 2)));
}

function redactProviderSecret(value) {
  let result = String(value ?? '');
  if (AUTH_MODE !== 'standalone' || !PROVIDER_API_KEY) return result;
  const serializedSecret = JSON.stringify(PROVIDER_API_KEY).slice(1, -1);
  for (const secret of new Set([PROVIDER_API_KEY, serializedSecret])) {
    if (secret) result = result.split(secret).join('[REDACTED]');
  }
  return result;
}

function redactProviderValue(value, depth = 0) {
  if (AUTH_MODE !== 'standalone' || !PROVIDER_API_KEY || depth > 20) return value;
  if (typeof value === 'string') return redactProviderSecret(value);
  if (Array.isArray(value)) return value.map((item) => redactProviderValue(item, depth + 1));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, redactProviderValue(item, depth + 1)]));
  }
  return value;
}

function initLocalWorkspaceToken() {
  if (AUTH_MODE !== 'local') return '';
  if (LOCAL_WORKSPACE_TOKEN) return LOCAL_WORKSPACE_TOKEN;
  if (isLoopbackHostHeader(HOST) || !hasNonLoopbackOrigin(ALLOWED_ORIGINS)) return '';
  const tokenPath = path.join(DATA_DIR, '.local-workspace-token');
  try {
    const existing = readFileSync(tokenPath, 'utf8').trim();
    if (existing.length >= 16) {
      try { chmodSync(tokenPath, 0o600); } catch {}
      return existing;
    }
  } catch {
    // Missing or undersized token file will be regenerated below.
  }
  const generated = randomBytes(32).toString('hex');
  try {
    mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
    writeFileSync(tokenPath, `${generated}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    return generated;
  } catch {
    try {
      const existingAfterRace = readFileSync(tokenPath, 'utf8').trim();
      if (existingAfterRace) return existingAfterRace;
    } catch {
      // Fall back to in-memory generated token if disk write is blocked.
    }
    return generated;
  }
}

const EFFECTIVE_LOCAL_WORKSPACE_TOKEN = initLocalWorkspaceToken();

function sendCors(req, res) {
  const { allowOrigin, allowed } = evaluateCors(req, {
    authMode: AUTH_MODE,
    allowedOrigins: ALLOWED_ORIGINS,
    trustedProxies: TRUSTED_PROXIES
  });
  if (allowOrigin) {
    res.setHeader('Access-Control-Allow-Origin', allowOrigin);
  }
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, New-Api-User, X-Client-Request-ID, X-Studio-Bootstrap-Token, X-Studio-Guest-Id');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  return allowed;
}

function bearerToken(req) {
  const header = req.headers.authorization || '';
  const match = typeof header === 'string' ? header.match(/^Bearer\s+(.+)$/i) : null;
  return match ? match[1].trim() : '';
}

function clientIp(req) {
  return clientIpFromRequest(req, TRUSTED_PROXIES);
}

function loginRateLimitKey(req, identifier) {
  const normalizedIdentifier = String(identifier || '').trim().toLowerCase().slice(0, 254);
  return `${clientIp(req)}\n${normalizedIdentifier}`;
}

function requireLoginBucket(limiter, key) {
  const result = limiter.check(key);
  if (result.allowed) return;
  const error = new Error('LOGIN_RATE_LIMITED');
  error.status = 429;
  error.retryAfterMs = result.retryAfterMs;
  throw error;
}

function requireGlobalLoginCapacity() {
  const now = Date.now();
  const cutoff = now - AUTH_LOGIN_FAILURE_WINDOW_MS;
  while (standaloneLoginAttempts.length && standaloneLoginAttempts[0] <= cutoff) {
    standaloneLoginAttempts.shift();
  }
  const limit = Math.max(1, Number(AUTH_GLOBAL_LOGIN_MAX_ATTEMPTS) || 120);
  if (standaloneLoginAttempts.length >= limit) {
    const error = new Error('LOGIN_RATE_LIMITED');
    error.status = 429;
    error.retryAfterMs = Math.max(1, standaloneLoginAttempts[0] + AUTH_LOGIN_FAILURE_WINDOW_MS - now);
    throw error;
  }
  standaloneLoginAttempts.push(now);
}

function beginLoginWork() {
  const limit = Math.max(1, Number(AUTH_LOGIN_MAX_CONCURRENCY) || 4);
  if (standaloneLoginInFlight >= limit) {
    const error = new Error('LOGIN_BUSY');
    error.status = 429;
    error.retryAfterMs = 1000;
    throw error;
  }
  standaloneLoginInFlight += 1;
  return () => {
    standaloneLoginInFlight = Math.max(0, standaloneLoginInFlight - 1);
  };
}

function standaloneUserDir(userId) {
  const id = String(userId || '').toLowerCase();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)) {
    const error = new Error('STUDIO_USER_ID_INVALID');
    error.status = 401;
    throw error;
  }
  return { userKey: id, userDir: path.join(DATA_DIR, 'users', id) };
}

function requireAdmin(auth) {
  if (auth?.user?.role !== 'admin') {
    const error = new Error('ADMIN_REQUIRED');
    error.status = 403;
    throw error;
  }
}

async function readManualUpdateStatus() {
  try {
    const payload = JSON.parse(await fs.readFile(MANUAL_UPDATE_STATUS_FILE, 'utf8'));
    if (payload && typeof payload === 'object') return payload;
  } catch {
    // The root updater may not have been installed yet.
  }
  return {
    state: 'idle',
    currentVersion: SERVICE_VERSION,
    targetVersion: '',
    message: '尚未检查更新。',
    updatedAt: ''
  };
}

async function requestManualUpdate() {
  await fs.mkdir(MANUAL_UPDATE_DIR, { recursive: true });
  let handle;
  try {
    handle = await fs.open(MANUAL_UPDATE_REQUEST_FILE, 'wx', 0o640);
  } catch (error) {
    if (error?.code === 'EEXIST') {
      const busy = new Error('UPDATE_ALREADY_RUNNING');
      busy.status = 409;
      throw busy;
    }
    const unavailable = new Error('UPDATE_SERVICE_UNAVAILABLE');
    unavailable.status = 503;
    throw unavailable;
  }
  try {
    await handle.writeFile(JSON.stringify({ requestedAt: new Date().toISOString() }), 'utf8');
  } finally {
    await handle.close();
  }
  return {
    ...(await readManualUpdateStatus()),
    state: 'queued',
    message: '更新请求已提交，等待 VPS 更新服务执行。',
    updatedAt: new Date().toISOString()
  };
}

async function readJsonBody(req, maxBytes = MAX_BODY_BYTES) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) {
      const error = new Error('BODY_TOO_LARGE');
      error.status = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try {
    return validatePromptLengths(JSON.parse(Buffer.concat(chunks).toString('utf8')));
  } catch (failure) {
    if (failure.message === 'PROMPT_TOO_LONG') throw failure;
    const error = new Error('INVALID_JSON');
    error.status = 400;
    throw error;
  }
}

const userStorage = createUserStorage({
  historyLimit: HISTORY_LIMIT,
  sessionAssetPrefix: SESSION_ASSET_PREFIX,
  parseJsonText
});
const {
  normalizeSessionId,
  ensureUserDirs,
  sessionPath,
  sessionPathForId,
  sessionsDir,
  sessionAssetId,
  jobsPath,
  communityPromptsPath,
  backupsDir,
  readRecords,
  writeRecords,
  readSession,
  writeSession,
  readSessionSnapshot
} = userStorage;

const communityPromptStore = createCommunityPromptStore({
  ensureUserDirs,
  communityPromptsPath,
  parseJsonText,
  limit: COMMUNITY_PROMPT_LIMIT
});
const {
  readCommunityPrompts,
  writeCommunityPrompts
} = communityPromptStore;
const publicPromptStore = createPublicPromptStore(path.join(DATA_DIR, 'community'));

async function readVisibleCommunityPrompts(auth) {
  if (!auth) return [];
  const [own, published] = await Promise.all([readCommunityPrompts(auth), publicPromptStore.list(auth)]);
  const publishedIds = new Set(published.map((item) => item.id));
  return [...published, ...own.filter((item) => !publishedIds.has(item.id))
    .map((item) => ({ ...item, visibility: 'private', canWithdraw: false }))];
}

function normalizeGatewayAccountPayload(payload) {
  if (payload && typeof payload === 'object' && 'code' in payload) {
    if (payload.code === 0) return payload.data;
    throw new Error(payload.message || 'GATEWAY_AUTH_FAILED');
  }
  return payload;
}

async function gatewayAccountRequest(pathname, token, baseUrl = AI_GATEWAY_BASE_URL) {
  if (!baseUrl) {
    const error = new Error('GATEWAY_AUTH_NOT_CONFIGURED');
    error.status = 503;
    throw error;
  }
  const response = await fetch(`${baseUrl}${pathname}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(payload?.message || `GATEWAY_HTTP_${response.status}`);
    error.status = response.status;
    throw error;
  }
  return normalizeGatewayAccountPayload(payload);
}

async function embeddedGatewayUser(token) {
  let user;
  try {
    user = await gatewayAccountRequest('/api/v1/auth/me', token, STUDIO_EMBED_GATEWAY_BASE_URL);
  } catch (firstError) {
    try {
      user = await gatewayAccountRequest('/api/v1/user/profile', token, STUDIO_EMBED_GATEWAY_BASE_URL);
    } catch (secondError) {
      const unauthorized = firstError?.status === 401 || secondError?.status === 401;
      const error = new Error(unauthorized ? 'EMBED_AUTH_INVALID' : 'EMBED_AUTH_UNAVAILABLE');
      error.status = unauthorized ? 401 : 503;
      throw error;
    }
  }

  const userId = user?.id || user?.user?.id || user?.email || user?.username;
  if (!userId) {
    const error = new Error('EMBED_USER_ID_MISSING');
    error.status = 401;
    throw error;
  }
  return { userId: String(userId) };
}

async function handleEmbeddedAuthRoute(req, res, parts) {
  const gatewayEmbedded = AUTH_MODE === 'gateway' && gatewayAuth.config.type === 'sub2api' && gatewayAuth.config.credentialMode === 'account';
  if (!gatewayEmbedded && (AUTH_MODE !== 'standalone' || !standaloneAuthStore)) {
    return sendJson(res, 404, { ok: false, error: 'NOT_FOUND' });
  }

  const body = await readJsonBody(req, Math.max(1024, Number(AUTH_LOGIN_MAX_BODY_BYTES) || 16 * 1024));
  const parentOrigin = String(body.parentOrigin || '').trim().replace(/\/+$/, '');
  if ((gatewayEmbedded || STUDIO_EMBED_ORIGINS.length) && !STUDIO_EMBED_ORIGINS.includes(parentOrigin)) {
    const error = new Error('EMBED_ORIGIN_NOT_ALLOWED');
    error.status = 403;
    throw error;
  }
  const token = typeof body.token === 'string' ? body.token.trim() : '';
  if (!token || token.length > 4096) {
    const error = new Error('EMBED_TOKEN_REQUIRED');
    error.status = 401;
    throw error;
  }

  if (gatewayEmbedded) {
    const user = await gatewayAuth.profile(token);
    res.setHeader('Cache-Control', 'no-store');
    return sendJson(res, 200, { ok: true, session: {
      accessToken: token, user, gatewayType: gatewayAuth.config.type,
      credentialMode: gatewayAuth.config.credentialMode,
      gatewayBaseUrl: gatewayAuth.config.gatewayBaseUrl, gatewaySiteUrl: gatewayAuth.config.siteUrl
    } });
  }

  const external = await embeddedGatewayUser(token);
  const user = standaloneAuthStore.ensureExternalUser({
    provider: 'embedded-gateway',
    providerUserId: external.userId
  });
  const session = standaloneAuthStore.createSessionForUser(user.id);
  standaloneAuthStore.secureDatabaseFiles();
  return sendJson(res, 200, { ok: true, ...session });
}

async function authenticate(req) {
  const token = bearerToken(req);
  if (!token) {
    const error = new Error('AUTH_REQUIRED');
    error.status = 401;
    throw error;
  }

  if (AUTH_MODE === 'standalone') {
    const verified = standaloneAuthStore.verifySession(token);
    return {
      user: verified.user,
      session: verified.session,
      ...standaloneUserDir(verified.user.id)
    };
  }

  if (AUTH_MODE === 'local') {
    let workspaceIdent = `local:${token || 'default-workspace'}`;
    if (EFFECTIVE_LOCAL_WORKSPACE_TOKEN) {
      const providedBuf = Buffer.from(token, 'utf8');
      const expectedBuf = Buffer.from(EFFECTIVE_LOCAL_WORKSPACE_TOKEN, 'utf8');
      if (providedBuf.length !== expectedBuf.length || !timingSafeEqual(providedBuf, expectedBuf)) {
        const error = new Error('WORKSPACE_TOKEN_REQUIRED');
        error.status = 401;
        throw error;
      }
      workspaceIdent = `local:${EFFECTIVE_LOCAL_WORKSPACE_TOKEN}`;
    } else if (!isLoopbackHostHeader(HOST)) {
      if (!isLoopbackOrPrivateIp(req.socket?.remoteAddress) || !isLoopbackHostHeader(req.headers.host)) {
        const error = new Error('WORKSPACE_TOKEN_REQUIRED');
        error.status = 401;
        throw error;
      }
    }
    const key = createHash('sha256').update(workspaceIdent).digest('hex');
    return {
      user: { id: 'local-workspace', username: 'Local Workspace' },
      userKey: key,
      userDir: path.join(DATA_DIR, 'users', key)
    };
  }

  const user = await gatewayAuth.profile(token, req.headers['new-api-user']);
  const key = createHash('sha256').update(gatewayAuth.storageIdentity(user)).digest('hex');
  return {
    user,
    userKey: key,
    userDir: path.join(DATA_DIR, 'users', key)
  };
}

function jobRuntimeKey(auth, jobId) {
  return `${auth.userKey}:${jobId}`;
}

function jobBillingReference(jobId) {
  return `generation:${jobId}`;
}

function jobRefundReference(jobId) {
  return `generation-refund:${jobId}`;
}

const GUEST_ID_PATTERN = /^guest-[A-Za-z0-9_-]{12,64}$/;

function isGuestBYOKAllowedRoute(method, parts) {
  if (!Array.isArray(parts) || parts.length < 2 || parts[0] !== 'studio-api') return false;
  if (parts[1] === 'model-sync') return method === 'POST' && parts.length === 2;
  if (parts[1] === 'prompt') return method === 'POST' && parts.length === 3;
  if (parts[1] === 'generation-jobs') {
    if (parts.length === 2) return method === 'GET' || method === 'POST';
    if (parts.length === 3) {
      if (parts[2] === 'stream') return method === 'GET';
      return method === 'GET' || method === 'DELETE';
    }
    return false;
  }
  if (parts[1] === 'history') {
    return method === 'GET' && parts.length === 5 && parts[3] === 'assets';
  }
  return false;
}

function authenticateGuestBYOK(req, parts) {
  if (AUTH_MODE !== 'standalone') return null;
  if (String(req.headers.authorization || '').trim()) return null;
  if (!isGuestBYOKAllowedRoute(req.method, parts)) return null;
  const guestId = String(req.headers['x-studio-guest-id'] || '').trim();
  if (!GUEST_ID_PATTERN.test(guestId)) return null;
  const hash = createHash('sha256').update(`guest:${guestId}`).digest('hex');
  return {
    isGuest: true,
    user: { id: '', username: 'Guest' },
    userKey: `guest:${hash}`,
    userDir: path.join(DATA_DIR, 'guest-sessions', hash)
  };
}

function reserveJobCredits(auth, job, runtime) {
  if (auth?.isGuest || !standaloneAuthStore || AUTH_MODE !== 'standalone') return null;
  if (!['platform', 'legacy-env'].includes(runtime.apiKeySource)) return null;
  const cost = runtime.cost || standaloneAuthStore.calculateJobCost(job);
  if (runtime.apiKeySource === 'legacy-env' && cost.unit !== undefined) {
    cost.quantity = job.count;
    cost.amount = cost.unit * job.count;
  }
  const chargeReference = jobBillingReference(job.id);
  const reservation = standaloneAuthStore.reserveCredits({
    userId: auth.user.id,
    amount: cost.amount,
    referenceId: chargeReference,
    recordZero: runtime.apiKeySource === 'platform',
    metadata: {
      jobId: job.id,
      mode: job.mode,
      route: job.route,
      model: job.model,
      source: runtime.apiKeySource,
      platformProviderId: runtime.platformProviderId || '',
      connectionFingerprint: runtime.connectionFingerprint || '',
      unit: cost.unit || 0,
      quantity: cost.quantity || 1
    }
  });
  // A retained ledger entry must not pay for a second dispatch after job pruning/restoration.
  if (reservation.duplicate) throw new PlatformProviderError('GENERATION_RESERVATION_EXISTS', 409);
  return {
    amount: cost.amount,
    unit: cost.unit || 0,
    quantity: cost.quantity || 1,
    source: runtime.apiKeySource,
    platformProviderId: runtime.platformProviderId || '',
    status: cost.amount > 0 ? 'reserved' : 'disabled',
    chargeReference,
    refundReference: jobRefundReference(job.id),
    balanceAfter: reservation.balance,
    reservedAt: new Date().toISOString()
  };
}

function chargeJobCredits(auth, job) {
  const billing = job?.billing;
  if (!standaloneAuthStore || AUTH_MODE !== 'standalone' || !billing) return billing || null;
  if (['charged', 'refunded', 'unknown'].includes(billing.status)) return billing;
  if (job.apiKeySource === 'platform') standaloneAuthStore.billing.settleGenerationCharge(auth.user.id, job.id);
  const amount = Math.max(0, Number(billing.amount || 0));
  if (!amount) return { ...billing, status: 'disabled' };
  const summary = standaloneAuthStore.getCreditSummary(auth.user.id);
  return {
    ...billing,
    status: 'charged',
    balanceAfter: summary.balance,
    chargedAt: new Date().toISOString()
  };
}

function refundJobCredits(auth, job, reason) {
  const billing = job?.billing;
  if (!standaloneAuthStore || AUTH_MODE !== 'standalone' || !billing || billing.status === 'refunded') {
    return billing || null;
  }
  const charge = standaloneAuthStore.billing.getGenerationCharge(auth.user.id, job.id);
  if (charge?.metadata.source === 'platform') {
    if (job.apiKeySource !== 'platform' || job.platformProviderId !== charge.metadata.platformProviderId
        || job.model !== charge.metadata.model || charge.metadata.settlement === 'settled') return billing;
  }
  const amount = Math.max(0, Number(billing.amount || 0));
  if (!amount) return { ...billing, status: 'disabled' };
  const refundReference = jobRefundReference(job.id);
  const refund = standaloneAuthStore.refundCredits({
    userId: auth.user.id,
    amount,
    referenceId: refundReference,
    chargeReferenceId: jobBillingReference(job.id),
    metadata: {
      jobId: job.id,
      reason: text(reason || 'generation_failed', 120),
      chargeReference: jobBillingReference(job.id)
    }
  });
  let settlement = {};
  if (charge?.metadata.source === 'platform') {
    const settled = standaloneAuthStore.billing.getGenerationCharge(auth.user.id, job.id);
    standaloneAuthStore.billing.settleGenerationCharge(auth.user.id, job.id);
    settlement = {
      amount: charge.amount, refundedAmount: settled.refundedAmount,
      chargedAmount: charge.amount - settled.refundedAmount,
      deliveredQuantity: charge.metadata.deliveredOutputs?.length || 0,
      status: settled.refundedAmount === charge.amount ? 'refunded' : settled.refundedAmount ? 'partially_refunded' : 'charged'
    };
  }
  return {
    ...billing,
    status: 'refunded',
    ...settlement,
    refundReference,
    balanceAfter: refund.balance,
    refundedAt: new Date().toISOString()
  };
}

function markJobBillingUnknown(auth, job, reason) {
  const billing = job?.billing;
  if (!standaloneAuthStore || AUTH_MODE !== 'standalone' || !billing) return billing || null;
  const amount = Math.max(0, Number(billing.amount || 0));
  if (!amount) return { ...billing, status: 'disabled' };
  const summary = standaloneAuthStore.getCreditSummary(auth.user.id);
  return {
    ...billing,
    status: 'unknown',
    balanceAfter: summary.balance,
    unknownReason: text(reason || 'upstream_status_unknown', 120),
    unknownAt: new Date().toISOString()
  };
}

function isQueuedInMemory(auth, jobId) {
  const queue = jobQueues.get(auth.userKey);
  return Boolean(queue?.items?.some((item) => item.jobId === jobId));
}

function jobIsActiveInMemory(auth, jobId) {
  return activeJobControllers.has(jobRuntimeKey(auth, jobId)) || isQueuedInMemory(auth, jobId);
}

function normalizeJobForRead(auth, job) {
  if (!job || typeof job !== 'object') return null;
  const status = text(job.status || 'queued', 40);
  if (JOB_ACTIVE_STATUSES.has(status) && !jobIsActiveInMemory(auth, job.id)) {
    const updatedAt = Date.parse(job.updatedAt || job.startedAt || job.createdAt || '');
    const canResumeVideo = job.mode === 'video' && text(job.upstreamTaskId || job.requestIds?.[0], 180);
    if ((!Number.isFinite(updatedAt) || updatedAt < SERVICE_STARTED_AT - 1000) && !canResumeVideo) {
      return {
        ...job,
        status: 'unknown',
        stage: 'unknown',
        updatedAt: new Date().toISOString(),
        billing: markJobBillingUnknown(auth, job, 'runtime_not_attached'),
        error: {
          code: 'JOB_RUNTIME_NOT_ATTACHED',
          message: 'The service restarted or lost the active runner before this job returned a final result.'
        }
      };
    }
  }
  return job;
}

async function withUserJobLock(auth, action) {
  return jobStorageLocks.run(auth.userKey, action);
}

async function readJobsUnlocked(auth) {
  try {
    const raw = await fs.readFile(jobsPath(auth), 'utf8');
    const parsed = parseJsonText(raw);
    const jobs = Array.isArray(parsed) ? parsed : [];
    let changed = false;
    const normalized = jobs.map((job) => {
      const nextJob = normalizeJobForRead(auth, job);
      if (nextJob && nextJob !== job) changed = true;
      return nextJob;
    }).filter(Boolean);
    if (changed) {
      await writeJobsUnlocked(auth, normalized);
    }
    return truncateNodeJobsPreservingProtected(normalized, JOB_LIMIT, JOB_ACTIVE_STATUSES);
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

async function readJobs(auth) {
  return withUserJobLock(auth, () => readJobsUnlocked(auth));
}

async function writeJobsUnlocked(auth, jobs) {
  await ensureUserDirs(auth);
  await atomicWriteJson(jobsPath(auth), truncateNodeJobsPreservingProtected(jobs, JOB_LIMIT, JOB_ACTIVE_STATUSES));
}

async function writeJobs(auth, jobs) {
  return withUserJobLock(auth, () => writeJobsUnlocked(auth, jobs));
}

const jobStreamListeners = new Map();

function emitJobStreamEvent(userKey, eventName, payload) {
  if (!userKey) return;
  const listeners = jobStreamListeners.get(userKey);
  if (!listeners || !listeners.size) return;
  const encoded = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const listener of [...listeners]) {
    if (listener.sessionId && payload?.sessionId && listener.sessionId !== payload.sessionId) continue;
    try {
      listener.res.write(encoded);
    } catch {
      listeners.delete(listener);
    }
  }
}

async function updateJob(auth, jobId, patch) {
  const updated = await withUserJobLock(auth, async () => {
    const jobs = await readJobsUnlocked(auth);
    const index = jobs.findIndex((job) => job.id === jobId);
    if (index < 0) return null;
    const nextJob = {
      ...jobs[index],
      ...patch,
      updatedAt: new Date().toISOString()
    };
    const nextJobs = [nextJob, ...jobs.filter((job) => job.id !== jobId)];
    await writeJobsUnlocked(auth, nextJobs);
    return nextJob;
  });
  if (updated) {
    emitJobStreamEvent(auth.userKey, 'job', updated);
  }
  return updated;
}

const userBackupService = createUserBackupService({
  serviceVersion: SERVICE_VERSION,
  normalizeSessionId,
  normalizeRecordId: requireRecordId,
  ensureUserDirs,
  backupsDir,
  sessionPath,
  sessionsDir,
  readRecords,
  writeRecords,
  readSessionSnapshot,
  writeSession,
  readJobs,
  writeJobs,
  readCommunityPrompts,
  writeCommunityPrompts
});
const {
  buildUserBackup,
  restoreUserBackup
} = userBackupService;

function isLikelyGarbledText(value) {
  const body = String(value || '').trim();
  if (!body) return false;
  if (/[\u0000-\u001f\u007f\ufffd]/.test(body)) return true;
  if (/[\u00c2\u00c3][\u0080-\u00bf]|(?:\u00e2\u20ac[\u0098-\u009d\u0153\u2122])|(?:[\u00e4-\u00e9][\u0080-\u00ff]{1,3}){2,}/.test(body)) return true;
  const latin = (body.match(/[A-Za-z]/g) || []).length;
  const cjk = (body.match(/[\u3400-\u9fff]/g) || []).length;
  const hasSeparator = /[\s/|.,:;()[\]{}_+\-·，。：；（）【】]/.test(body);
  if (latin > 0 && cjk >= 2 && !hasSeparator) return true;
  const useful = (body.match(/[A-Za-z0-9\u3400-\u9fff]/g) || []).length;
  return body.length >= 4 && useful / body.length < 0.45;
}

function cleanSourceText(value, length) {
  const body = text(value, length);
  return body && !isLikelyGarbledText(body) ? body : '';
}

function cleanLibraryId(value) {
  const raw = String(value || '').trim();
  if (!/^[a-zA-Z0-9._:-]{1,120}$/.test(raw)) {
    const error = new Error('LIBRARY_ITEM_NOT_FOUND');
    error.status = 404;
    throw error;
  }
  return raw;
}

const RECORD_ID_PATTERN = /^[a-zA-Z0-9_-]{8,80}$/;

function requireRecordId(value) {
  const raw = String(value || '');
  if (RECORD_ID_PATTERN.test(raw)) return raw;
  const error = new Error('RECORD_ID_INVALID');
  error.status = 400;
  throw error;
}

function cleanRecordId(value) {
  try {
    return requireRecordId(value);
  } catch {
    return randomUUID();
  }
}

function assetExtension(mime) {
  if (mime === 'image/jpeg') return 'jpg';
  if (mime === 'image/webp') return 'webp';
  if (mime === 'video/mp4') return 'mp4';
  if (mime === 'video/webm') return 'webm';
  return 'png';
}

function detectImageMime(buffer, fallback = 'image/png') {
  if (buffer?.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return 'image/png';
  }
  if (buffer?.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  if (buffer?.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') {
    return 'image/webp';
  }
  return /^image\/(png|jpeg|webp)$/.test(fallback) ? fallback : 'image/png';
}

async function writeAssetBuffer(auth, recordId, buffer, mime, index) {
  const maxBytes = mime.startsWith('video/') ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES;
  if (!buffer.length || buffer.length > maxBytes) return '';
  const ext = assetExtension(mime);
  const assetDir = path.join(auth.userDir, 'assets', recordId);
  await fs.mkdir(assetDir, { recursive: true });
  const fileName = `${index}.${ext}`;
  await fs.writeFile(path.join(assetDir, fileName), buffer);
  return `/studio-api/history/${recordId}/assets/${fileName}`;
}

async function storeResultUrl(auth, recordId, value, index) {
  const raw = String(value || '');
  if (/^https?:\/\//i.test(raw)) return raw;
  if (raw.startsWith('/studio-api/history/')) return raw;
  if (raw.startsWith('/studio-api/generation-jobs/')) return raw;

  const match = raw.match(/^data:((?:image\/(?:png|jpeg|webp))|video\/(?:mp4|webm));base64,([a-zA-Z0-9+/=\s]+)$/);
  if (!match) return '';

  const buffer = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
  return writeAssetBuffer(auth, recordId, buffer, match[1], index);
}

async function storeSharedResultUrl(auth, shareId, value) {
  const raw = String(value || '').trim();
  if (/^https?:\/\//i.test(raw)) {
    throw Object.assign(new Error('SHARE_ASSET_REQUIRES_UPLOAD'), { status: 400 });
  }
  if (!raw.startsWith('/studio-api/')) {
    const stored = await storeResultUrl(auth, shareId, raw, 0);
    if (raw && !stored) {
      const error = new Error('SHARE_ASSET_INVALID');
      error.status = 400;
      throw error;
    }
    return stored;
  }
  const match = raw.match(/^\/studio-api\/(?:history|generation-jobs)\/([A-Za-z0-9_-]{8,160})\/assets\/([0-9]{1,3}\.(?:png|jpg|webp|mp4|webm))$/);
  if (!match) {
    const error = new Error('SHARE_ASSET_INVALID');
    error.status = 400;
    throw error;
  }
  const sourcePath = path.join(auth.userDir, 'assets', match[1], match[2]);
  const stat = await fs.stat(sourcePath).catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (!stat?.isFile()) {
    const error = new Error('SHARE_ASSET_NOT_FOUND');
    error.status = 404;
    throw error;
  }
  const maxBytes = /\.(?:mp4|webm)$/.test(match[2]) ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES;
  if (!stat.size || stat.size > maxBytes) {
    const error = new Error('SHARE_ASSET_SIZE_INVALID');
    error.status = 400;
    throw error;
  }
  const targetDir = path.join(auth.userDir, 'assets', shareId);
  const fileName = `0${path.extname(match[2])}`;
  await fs.mkdir(targetDir, { recursive: true });
  await fs.copyFile(sourcePath, path.join(targetDir, fileName));
  return `/studio-api/history/${shareId}/assets/${fileName}`;
}

async function storeSessionUrl(auth, value, index, assetId = sessionAssetId()) {
  return storeResultUrl(auth, assetId, value, index);
}

async function readJsonFile(filePath, fallback = {}) {
  try {
    return parseJsonText(await fs.readFile(filePath, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return fallback;
    throw error;
  }
}

function protectedLibraryAssetUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (/^\/studio-api\/library-assets\//i.test(raw)) return raw;
  if (/^\/studio-api\/(?:history|community-prompts)\/[a-zA-Z0-9_-]{8,80}\/assets\/[0-9]{1,3}\.(?:png|jpe?g|webp|mp4|webm)$/i.test(raw)) return raw;
  if (/^(?:\.\/)?\/?images\//i.test(raw)) return `/studio-api/library-assets/${raw.replace(/^(?:\.\/)?\/?images\//i, '')}`;
  if (/^https?:\/\//i.test(raw)) return raw;
  return '';
}

function safeLibraryAssetSegments(rawAssetPath) {
  const segments = String(rawAssetPath || '').split('/').filter(Boolean);
  if (!segments.length || segments.some((segment) => segment === '..' || segment.includes('\0'))) return null;
  return segments;
}

function resolveLibraryAssetPath(segments) {
  if (!segments?.length) return '';
  for (const assetDir of LIBRARY_ASSET_DIRS) {
    const filePath = path.join(assetDir, ...segments);
    const relative = path.relative(assetDir, filePath);
    if (relative.startsWith('..') || path.isAbsolute(relative)) continue;
    if (existsSync(filePath)) return filePath;
  }
  return '';
}

function libraryAssetExists(value) {
  const raw = String(value || '').trim();
  if (!/^\/studio-api\/library-assets\//i.test(raw)) return false;
  const assetPath = decodeURIComponent(raw.replace(/^\/studio-api\/library-assets\//i, ''));
  return Boolean(resolveLibraryAssetPath(safeLibraryAssetSegments(assetPath)));
}

function protectedLibraryThumbnailUrl(item) {
  const direct = protectedLibraryAssetUrl(item.thumbnail || item.thumb || item.thumbnail_url || item.thumbnailUrl);
  if (direct && (/^https?:\/\//i.test(direct) || libraryAssetExists(direct))) return direct;

  const image = String(item.image || item.image_url || '').trim();
  const localImage = protectedLibraryAssetUrl(image);
  if (/^(?:https?:\/\/|\/studio-api\/(?:history|community-prompts)\/)/i.test(localImage)) return localImage;
  if (/(?:^|\/)thumbs\//i.test(image)) return localImage;
  const match = image.match(/^(?:\.\/)?\/?images\/(.+)\.(png|jpe?g)$/i);
  if (!match) return libraryAssetExists(localImage) ? localImage : '';
  const generated = `/studio-api/library-assets/thumbs/${match[1]}.webp`;
  return libraryAssetExists(generated) ? generated : (libraryAssetExists(localImage) ? localImage : '');
}

function sanitizeLibrarySummary(item) {
  const image = protectedLibraryAssetUrl(item.image || item.image_url);
  const thumbnail = protectedLibraryThumbnailUrl(item);
  return {
    id: item.id,
    title: text(item.title, 180),
    image,
    thumbnail,
    imageAlt: text(item.imageAlt, 240),
    sourceLabel: cleanSourceText(item.sourceLabel, 120),
    sourceName: cleanSourceText(item.sourceName, 120),
    promptPreview: text(item.promptPreview, 160),
    kind: text(item.kind, 80),
    visibility: item.visibility === 'public' ? 'public' : 'private',
    canWithdraw: item.canWithdraw === true,
    category: text(item.category, 120),
    styles: Array.isArray(item.styles) ? item.styles.slice(0, 8).map((value) => text(value, 80)).filter(Boolean) : [],
    scenes: Array.isArray(item.scenes) ? item.scenes.slice(0, 8).map((value) => text(value, 80)).filter(Boolean) : [],
    featured: Boolean(item.featured),
    external: Boolean(item.external),
    sourceUrl: text(item.sourceUrl || item.githubUrl || item.sourceRepository, 600),
    sourceLicense: LIBRARY_LICENSE.spdx,
    attributionRequired: item.attributionRequired !== false,
    imageUnavailable: Boolean(item.imageUnavailable),
    imageUnavailableReason: text(item.imageUnavailableReason, 120),
    riskTags: Array.isArray(item.riskTags) ? item.riskTags.slice(0, 8).map((value) => text(value, 80)).filter(Boolean) : [],
    createdAt: text(item.createdAt, 60),
    updatedAt: text(item.updatedAt, 60),
    note: multilineText(item.note, 800),
    generationPrompt: promptText(item.generationPrompt || item.generation?.generationPrompt),
    generation: item.generation && typeof item.generation === 'object' ? item.generation : {},
    reactions: item.reactions && typeof item.reactions === 'object' ? item.reactions : { up: 0, down: 0 },
    copied: Math.max(0, Number(item.copied || 0)),
    shared: Math.max(0, Number(item.shared || 0)),
    userReaction: ['up', 'down'].includes(item.userReaction) ? item.userReaction : ''
  };
}

function sanitizeLibraryDetail(item) {
  return {
    ...sanitizeLibrarySummary(item),
    prompt: promptText(item.prompt)
  };
}

function sanitizePromptPresetSummary(item) {
  return {
    id: item.id,
    mode: item.mode,
    title: text(item.title, 120),
    tag: text(item.tag, 80)
  };
}

function sanitizePromptPresetDetail(item) {
  return {
    ...sanitizePromptPresetSummary(item),
    prompt: promptText(item.prompt)
  };
}

function sanitizeVideoInspirationSummary(item) {
  return {
    id: item.id,
    kind: 'video-inspiration',
    title: text(item.title, 160),
    intent: text(item.intent, 120),
    summary: text(item.summary, 180),
    sourceLabel: text(item.sourceLabel, 80),
    image: protectedLibraryAssetUrl(item.image),
    thumbnail: protectedLibraryAssetUrl(item.thumbnail),
    videoAspect: text(item.videoAspect, 20),
    videoDuration: Number(item.videoDuration) || 5,
    videoFps: Number(item.videoFps) || 24,
    videoMotion: text(item.videoMotion, 80),
    videoStyle: text(item.videoStyle, 80),
    videoQuality: text(item.videoQuality, 40)
  };
}

function sanitizeVideoInspirationDetail(item) {
  return {
    ...sanitizeVideoInspirationSummary(item),
    prompt: promptText(item.prompt),
    negativePrompt: promptText(item.negativePrompt)
  };
}

async function readLibrary(auth = null) {
  const localData = await readJsonFile(path.join(LIBRARY_DIR, 'cases.json'), { cases: [] });
  const inspirationData = await readJsonFile(path.join(LIBRARY_DIR, 'inspirations.json'), { cases: [] });
  const localCases = Array.isArray(localData?.cases) ? localData.cases : [];
  const inspirationCases = Array.isArray(inspirationData?.cases) ? inspirationData.cases : [];
  const communityCases = await readVisibleCommunityPrompts(auth);
  const rawCases = [...communityCases, ...localCases, ...inspirationCases].filter((item) => item && item.id !== undefined && item.id !== null);
  const cases = rawCases.map(sanitizeLibrarySummary);
  return {
    rawCases,
    payload: {
      ok: true,
      license: LIBRARY_LICENSE,
      totalCases: cases.length,
      categories: [...new Set([
        ...(Array.isArray(localData?.categories) ? localData.categories : []),
        ...(Array.isArray(inspirationData?.categories) ? inspirationData.categories : []),
        ...communityCases.map((item) => item.category).filter(Boolean),
        ...cases.map((item) => item.category).filter(Boolean)
      ])].sort(),
      styles: [...new Set(cases.flatMap((item) => item.styles || []))].sort(),
      scenes: [...new Set(cases.flatMap((item) => item.scenes || []))].sort(),
      promptPresets: PROMPT_PRESETS.map(sanitizePromptPresetSummary),
      videoInspirations: VIDEO_INSPIRATIONS.map(sanitizeVideoInspirationSummary),
      cases
    }
  };
}

function paginateLibraryPayload(payload, url) {
  const hasQuery = ['limit', 'offset', 'q', 'category', 'source'].some((key) => url.searchParams.has(key));
  if (!hasQuery) return payload;
  const q = text(url.searchParams.get('q'), 200).toLowerCase();
  const category = text(url.searchParams.get('category'), 120);
  const source = text(url.searchParams.get('source'), 80).toLowerCase();
  const offset = Math.max(0, Number(url.searchParams.get('offset') || 0) || 0);
  const rawLimit = Number(url.searchParams.get('limit') || 60) || 60;
  const limit = Math.max(1, Math.min(500, rawLimit));
  let filtered = Array.isArray(payload.cases) ? payload.cases : [];
  if (category && category !== 'all') {
    filtered = filtered.filter((item) => String(item.category || '') === category);
  }
  if (source && source !== 'all') {
    filtered = filtered.filter((item) => String(item.source || (item.isCommunity ? 'community' : 'preset')).toLowerCase() === source);
  }
  if (q) {
    filtered = filtered.filter((item) => {
      const haystack = [
        item.title,
        item.prompt,
        item.category,
        item.author,
        ...(Array.isArray(item.styles) ? item.styles : []),
        ...(Array.isArray(item.scenes) ? item.scenes : []),
        ...(Array.isArray(item.tags) ? item.tags : [])
      ].filter(Boolean).join(' ').toLowerCase();
      return haystack.includes(q);
    });
  }
  const pagedCases = filtered.slice(offset, offset + limit);
  return {
    ...payload,
    cases: pagedCases,
    totalFiltered: filtered.length,
    limit,
    offset,
    hasMore: offset + pagedCases.length < filtered.length
  };
}

function sanitizeCase(value) {
  if (!value || typeof value !== 'object') return null;
  return {
    id: value.id || null,
    title: text(value.title, 160),
    image: text(value.image, 600),
    imageAlt: text(value.imageAlt, 240),
    promptPreview: text(value.promptPreview, 800),
    category: text(value.category, 120)
  };
}

function sanitizeSessionObject(value) {
  if (!value || typeof value !== 'object') return null;
  return { ...value };
}

function sanitizeAssistantMessages(items) {
  const source = Array.isArray(items) ? items.slice(-SESSION_MESSAGE_LIMIT) : [];
  return source
    .filter((item) => item && typeof item === 'object')
    .map((item) => ({
      id: text(item.id || randomUUID(), 120),
      role: item.role === 'assistant' ? 'assistant' : 'user',
      content: text(item.content, 8000),
      finalPrompt: promptText(item.finalPrompt),
      pending: Boolean(item.pending),
      failed: Boolean(item.failed)
    }))
    .filter((item) => item.content || item.finalPrompt);
}

function sanitizePromptSuggestion(value) {
  if (!value || typeof value !== 'object') return null;
  const suggestion = {
    subject: text(value.subject, 2000),
    scene: text(value.scene, 2000),
    composition: text(value.composition, 2000),
    style: text(value.style, 2000),
    lighting: text(value.lighting, 2000),
    details: text(value.details, 3000),
    textRules: text(value.textRules, 2000),
    constraints: text(value.constraints, 3000),
    finalPrompt: promptText(value.finalPrompt),
    raw: text(value.raw, 16000)
  };
  return Object.values(suggestion).some(Boolean) ? suggestion : null;
}

function sanitizeCanvasView(value) {
  if (!value || typeof value !== 'object') return { x: 0, y: 0, zoom: 1 };
  const x = Number(value.x);
  const y = Number(value.y);
  const zoom = Number(value.zoom);
  return {
    x: Number.isFinite(x) ? Math.max(-8000, Math.min(8000, x)) : 0,
    y: Number.isFinite(y) ? Math.max(-8000, Math.min(8000, y)) : 0,
    zoom: Number.isFinite(zoom) ? Math.max(0.2, Math.min(3, zoom)) : 1
  };
}

function sanitizeDownloadMeta(value) {
  if (!value || typeof value !== 'object') return null;
  return {
    mode: text(value.mode || 'image', 40),
    providerId: text(value.providerId, 160),
    createdAt: value.createdAt && !Number.isNaN(Date.parse(value.createdAt)) ? value.createdAt : '',
    prompt: promptText(value.prompt),
    id: text(value.id, 160)
  };
}

async function sanitizeSessionUrls(auth, values, assetIndex, assetId = sessionAssetId()) {
  const urls = [];
  const source = Array.isArray(values) ? values.slice(0, SESSION_URL_LIMIT) : [];
  for (const value of source) {
    const stored = await storeSessionUrl(auth, value, assetIndex.current, assetId);
    assetIndex.current += 1;
    if (stored) urls.push(stored);
    else if (/^(https?:|blob:)/i.test(String(value || ''))) urls.push(String(value));
  }
  return urls;
}

async function sanitizeCanvasNodes(auth, nodes, assetIndex, assetId = sessionAssetId()) {
  const source = Array.isArray(nodes) ? nodes.slice(0, SESSION_NODE_LIMIT) : [];
  const result = [];
  for (const node of source) {
    if (!node || typeof node !== 'object') continue;
    const rawUrl = String(node.url || '');
    let url = '';
    if (rawUrl) {
      url = await storeSessionUrl(auth, rawUrl, assetIndex.current, assetId);
      assetIndex.current += 1;
      if (!url && /^(https?:|blob:)/i.test(rawUrl)) url = rawUrl;
    }
    const x = Number(node.x);
    const y = Number(node.y);
    const width = Number(node.width);
    const height = Number(node.height);
    const canvasIndex = Math.round(Number(node.canvasIndex));
    result.push({
      id: text(node.id || randomUUID(), 120),
      parentId: text(node.parentId, 120),
      canvasIndex: Number.isFinite(canvasIndex) ? canvasIndex : result.length + 1,
      kind: text(node.kind || 'image', 40),
      url,
      persistedUrl: url,
      sourceUrl: text(node.sourceUrl, 1200),
      prompt: promptText(node.prompt),
      generationPrompt: promptText(node.generationPrompt || node.prompt),
      workflow: sanitizeWorkflow(node.workflow),
      title: text(node.title, 160),
      x: Number.isFinite(x) ? Math.max(-8000, Math.min(8000, x)) : 0,
      y: Number.isFinite(y) ? Math.max(-8000, Math.min(8000, y)) : 0,
      width: Number.isFinite(width) ? Math.max(240, Math.min(620, Math.round(width))) : undefined,
      height: Number.isFinite(height) ? Math.max(200, Math.min(520, Math.round(height))) : undefined,
      createdAt: node.createdAt && !Number.isNaN(Date.parse(node.createdAt)) ? node.createdAt : new Date().toISOString(),
      downloadMeta: sanitizeDownloadMeta(node.downloadMeta)
    });
  }
  return result;
}

function sanitizeCanvasCustomLinks(links) {
  const source = Array.isArray(links) ? links.slice(0, SESSION_NODE_LIMIT) : [];
  return source
    .map((link) => ({
      id: text(link?.id || randomUUID(), 120),
      fromId: text(link?.fromId, 120),
      toId: text(link?.toId, 120),
      createdAt: link?.createdAt && !Number.isNaN(Date.parse(link.createdAt)) ? link.createdAt : new Date().toISOString()
    }))
    .filter((link) => link.fromId && link.toId);
}

function sanitizeGenerationQueue(items) {
  const source = Array.isArray(items)
    ? SESSION_QUEUE_LIMIT > 0 ? items.slice(-SESSION_QUEUE_LIMIT) : items
    : [];
  return source
    .filter((item) => item && typeof item === 'object')
    .map((item) => ({
      id: text(item.id || randomUUID(), 120),
      serverJobId: text(item.serverJobId, 120),
      remote: Boolean(item.remote),
      status: text(item.status || 'queued', 40),
      createdAt: Number(item.createdAt || Date.now()),
      startedAt: item.startedAt ? Number(item.startedAt) : null,
      completedAt: item.completedAt ? Number(item.completedAt) : null,
      mode: text(item.mode || 'image', 40),
      providerId: text(item.providerId || item.provider || '', 160),
      providerFamily: text(item.providerFamily || item.providerId || item.provider || '', 160),
      apiKeySource: text(item.apiKeySource || '', 60),
      providerLabel: text(item.providerLabel || '', 160),
      prompt: promptText(item.prompt),
      model: text(item.model, 160),
      aspect: text(item.aspect || item.aspectRatio, 40),
      aspectRatio: text(item.aspectRatio || item.aspect, 40),
      customSize: text(item.customSize, 40),
      size: text(item.size, 40),
      quality: text(item.quality, 40),
      resolutionTier: text(item.resolutionTier, 40),
      outputFormat: text(item.outputFormat, 20),
      moderation: text(item.moderation, 40),
      count: Math.max(1, Math.min(10, Number(item.count || 1))),
      selectedCanvasNodeId: text(item.selectedCanvasNodeId, 120),
      selectedCanvasNodeSnapshot: sanitizeSessionObject(item.selectedCanvasNodeSnapshot),
      referencesOpen: Boolean(item.referencesOpen),
      summary: text(item.summary || item.prompt, 260),
      restorable: Boolean(item.restorable),
      restored: Boolean(item.restored),
      stage: text(item.stage, 40),
      completed: Math.max(0, Math.min(10, Number(item.completed || 0))),
      total: Math.max(1, Math.min(10, Number(item.total || item.count || 1))),
      resultUrls: Array.isArray(item.resultUrls) ? item.resultUrls.slice(0, 10).map((value) => text(value, 1200)).filter(Boolean) : [],
      requestIds: Array.isArray(item.requestIds) ? item.requestIds.slice(0, 8).map((value) => text(value, 160)).filter(Boolean) : [],
      error: item.error && typeof item.error === 'object'
        ? {
          code: text(item.error.code, 120),
          status: item.error.status || null,
          requestId: text(item.error.requestId, 160),
          message: text(item.error.message, 1200)
        }
        : null
    }));
}

async function pruneSessionAssets(auth, session) {
  const assetId = sessionAssetId(session?.sessionId);
  const assetDir = path.join(auth.userDir, 'assets', assetId);
  const referenced = new Set();
  const collect = (url) => {
    const match = String(url || '').match(new RegExp(`/studio-api/history/${assetId}/assets/([0-9]{1,3}\\.(?:png|jpg|webp|mp4|webm))$`));
    if (match) referenced.add(match[1]);
  };
  for (const url of session.results || []) collect(url);
  for (const url of session.videoResults || []) collect(url);
  for (const node of session.canvasNodes || []) collect(node?.url);
  const files = await fs.readdir(assetDir).catch(() => []);
  await Promise.all(files
    .filter((fileName) => /^[0-9]{1,3}\.(png|jpg|webp|mp4|webm)$/.test(fileName) && !referenced.has(fileName))
    .map((fileName) => fs.rm(path.join(assetDir, fileName), { force: true })));
}

async function sanitizeSession(auth, body) {
  const assetIndex = { current: 0 };
  const sessionId = text(body.sessionId, 120);
  const assetId = sessionAssetId(sessionId);
  const results = await sanitizeSessionUrls(auth, body.results, assetIndex, assetId);
  const videoResults = await sanitizeSessionUrls(auth, body.videoResults, assetIndex, assetId);
  const canvasNodes = await sanitizeCanvasNodes(auth, body.canvasNodes, assetIndex, assetId);
  const session = {
    updatedAt: new Date().toISOString(),
    sessionId,
    mode: text(body.mode || 'image', 40),
    prompt: promptText(body.prompt),
    model: text(body.model, 160),
    results,
    videoResults,
    resultBatchMeta: sanitizeSessionObject(body.resultBatchMeta),
    canvasNodes,
    canvasCustomLinks: sanitizeCanvasCustomLinks(body.canvasCustomLinks),
    generationQueue: sanitizeGenerationQueue(body.generationQueue),
    selectedCanvasNodeId: text(body.selectedCanvasNodeId, 120),
    canvasEditorNodeId: text(body.canvasEditorNodeId, 120),
    canvasView: sanitizeCanvasView(body.canvasView),
    status: text(body.status || 'idle', 40),
    message: text(body.message, 1000),
    progress: sanitizeSessionObject(body.progress),
    timing: sanitizeSessionObject(body.timing),
    assistantMessages: sanitizeAssistantMessages(body.assistantMessages),
    promptSuggestion: sanitizePromptSuggestion(body.promptSuggestion),
    selectedCase: sanitizeCase(body.selectedCase),
    parameters: sanitizeSessionObject(body.parameters)
  };
  await pruneSessionAssets(auth, session);
  return session;
}

async function sanitizeRecord(auth, body) {
  const recordId = cleanRecordId(body.id);
  const inputUrls = Array.isArray(body.resultUrls) ? body.resultUrls.slice(0, 4) : [];
  const resultUrls = [];
  for (let index = 0; index < inputUrls.length; index += 1) {
    const stored = await storeResultUrl(auth, recordId, inputUrls[index], index);
    if (stored) resultUrls.push(stored);
  }

  return {
    id: recordId,
    sessionId: text(body.sessionId, 120),
    createdAt: body.createdAt && !Number.isNaN(Date.parse(body.createdAt)) ? body.createdAt : new Date().toISOString(),
    mode: text(body.mode || 'image', 40),
    kind: text(body.kind || body.mode || 'image', 40),
    providerId: text(body.providerId || body.provider || '', 160),
    providerFamily: text(body.providerFamily || body.providerId || body.provider || '', 160),
    apiKeySource: text(body.apiKeySource || '', 60),
    platformProviderId: text(body.platformProviderId || '', 160),
    providerLabel: text(body.providerLabel || '', 160),
    prompt: promptText(body.prompt),
    generationPrompt: promptText(body.generationPrompt || body.prompt),
    workflow: sanitizeWorkflow(body.workflow),
    model: text(body.model, 120),
    size: text(body.size, 40),
    quality: text(body.quality, 40),
    outputFormat: text(body.outputFormat || body.output_format || '', 20),
    moderation: text(body.moderation || '', 40),
    aspectRatio: text(body.aspectRatio || body.aspect || body.videoAspectRatio || body.videoAspect, 40),
    resolutionTier: text(body.resolutionTier, 40),
    duration: Math.max(0, Number(body.duration || body.videoDuration) || 0),
    fps: Math.max(0, Number(body.fps || body.videoFps) || 0),
    width: Math.max(0, Number(body.width) || 0),
    height: Math.max(0, Number(body.height) || 0),
    videoMotion: text(body.videoMotion || body.motion, 160),
    videoStyle: text(body.videoStyle, 160),
    videoQuality: text(body.videoQuality, 160),
    negativePrompt: promptText(body.negativePrompt),
    referenceCount: Math.max(0, Number(body.referenceCount) || 0),
    requestIds: Array.isArray(body.requestIds) ? body.requestIds.slice(0, 8).map((value) => text(value, 160)).filter(Boolean) : [],
    usageSummary: text(body.usageSummary || body.costSummary || '', 240),
    costSummary: text(body.costSummary || '', 240),
    timing: sanitizeSessionObject(body.timing),
    count: Math.max(1, Math.min(10, Number(body.count || 1))),
    resultUrls,
    case: sanitizeCase(body.case)
  };
}

function cleanJobId(value) {
  const raw = String(value || '');
  return /^[a-zA-Z0-9_-]{8,100}$/.test(raw) ? raw : randomUUID();
}

function sanitizeWorkflow(workflow) {
  if (!workflow || typeof workflow !== 'object') return null;
  const lineage = Array.isArray(workflow.lineage)
    ? workflow.lineage
      .slice(-24)
      .map((step, index) => ({
        index: Number(step?.index) || index + 1,
        jobId: text(step?.jobId, 160),
        nodeId: text(step?.nodeId, 160),
        mode: text(step?.mode || 'image', 40),
        route: text(step?.route || '', 80),
        prompt: promptText(step?.prompt)
      }))
      .filter((step) => step.prompt)
    : [];
  const rootPrompt = promptText(workflow.rootPrompt);
  if (!rootPrompt && !lineage.length) return null;
  return { rootPrompt, lineage };
}

function normalizeGatewayBaseUrl(value, providerType = '') {
  const raw = String(value || AI_GATEWAY_BASE_URL).replace(/\/+$/, '');
  if (providerType === 'gemini-compatible') {
    return raw.replace(/\/v1(?:beta)?$/i, '');
  }
  if (raw.endsWith('/v1')) return raw;
  return `${raw}/v1`;
}

function standaloneProviderRuntime(request = {}, userId = '', { isGuest = false } = {}) {
  if (isGuest && request.apiKeySource !== 'manual') {
    const error = new Error('AUTH_REQUIRED');
    error.status = 401;
    throw error;
  }
  if (AUTH_MODE === 'standalone' && request.apiKeySource === 'platform') {
    return standaloneAuthStore.platformProviders.runtime(request, standaloneAuthStore.getBillingSettings().creditsEnabled);
  }
  if (AUTH_MODE === 'standalone' && request.apiKeySource === 'linked') {
    const connectionId = text(request.providerConnectionId || request.providerProfileId, 160);
    if (!connectionId || !userId) {
      const error = new Error('PROVIDER_CONNECTION_REQUIRED');
      error.status = 400;
      throw error;
    }
    const settings = standaloneAuthStore?.getBillingSettings();
    if (!settings?.providerBindingEnabled) {
      const error = new Error('PROVIDER_BINDING_DISABLED');
      error.status = 403;
      throw error;
    }
    const providerType = request.providerType || request.providerId || 'openai-compatible';
    const profile = providerProfile(providerType);
    const connection = standaloneAuthStore.getProviderConnectionRuntime(userId, connectionId);
    return {
      apiKey: connection.apiKey,
      gatewayBaseUrl: normalizeGatewayBaseUrl(connection.gatewayBaseUrl, profile.type),
      connectionId: connection.connectionId,
      apiKeySource: 'linked',
      profile
    };
  }
  const manual = AUTH_MODE === 'standalone' && (USER_PROVIDER_ONLY || request.apiKeySource === 'manual');
  const apiKey = manual ? text(request.apiKey, 4000) : PROVIDER_API_KEY;
  const configuredBaseUrl = manual ? text(request.gatewayBaseUrl, 4000) : PROVIDER_BASE_URL;
  if (!configuredBaseUrl || !apiKey) {
    const error = new Error(manual ? 'MANUAL_PROVIDER_NOT_CONFIGURED' : 'STUDIO_PROVIDER_NOT_CONFIGURED');
    error.status = 503;
    throw error;
  }
  const providerType = manual ? request.providerType || request.providerId : PROVIDER_TYPE;
  const profile = providerProfile(providerType);
  const gatewayBaseUrl = normalizeGatewayBaseUrl(configuredBaseUrl, profile.type);
  let url;
  try {
    url = new URL(gatewayBaseUrl);
  } catch {
    const error = new Error('STUDIO_PROVIDER_CONFIGURATION_INVALID');
    error.status = 503;
    throw error;
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    const error = new Error('STUDIO_PROVIDER_CONFIGURATION_INVALID');
    error.status = 503;
    throw error;
  }
  if (manual && !ALLOW_PRIVATE_PROVIDER_URLS && !TRUSTED_ENV_ORIGINS.has(url.origin)) {
    validatePlatformUrl(url.toString(), false, { asset: true });
  }
  return {
    apiKey,
    apiKeySource: manual ? 'manual' : 'legacy-env',
    gatewayBaseUrl: url.toString().replace(/\/+$/, ''),
    profile
  };
}

function modelSyncEndpointUrl(gatewayBaseUrl, providerType = '') {
  const base = normalizeGatewayBaseUrl(gatewayBaseUrl, providerType);
  let url;
  try {
    url = new URL(`${base}/models`);
  } catch {
    const error = new Error('MODEL_SYNC_GATEWAY_URL_INVALID');
    error.status = 400;
    throw error;
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    const error = new Error('MODEL_SYNC_GATEWAY_URL_INVALID');
    error.status = 400;
    throw error;
  }
  if (providerType === 'gemini-compatible') {
    return new URL(`${base}/v1beta/models`).toString();
  }
  return new URL(`${base}/models`).toString();
}

async function fetchGatewayModels(apiKey, gatewayBaseUrl, providerType, signal) {
  const response = await safeOutboundFetch(modelSyncEndpointUrl(gatewayBaseUrl, providerType), {
    headers: {
      ...providerAuthHeaders(apiKey, providerType),
      'Content-Type': 'application/json'
    },
    signal
  });
  return readGatewayResponse(response);
}

function chatCompletionText(payload) {
  const content = payload?.choices?.[0]?.message?.content;
  if (typeof content === 'string') return content.trim();
  if (Array.isArray(content)) {
    return content
      .map((item) => typeof item === 'string' ? item : item?.text || '')
      .join('')
      .trim();
  }
  return '';
}

async function providerChatCompletion({ model, messages, signal, request = {}, userId = '', isGuest = false, temperature = 0.7 }) {
  if (request.apiKeySource === 'platform') throw new PlatformProviderError('PLATFORM_PROMPT_NOT_SUPPORTED');
  const runtime = AUTH_MODE === 'standalone'
    ? standaloneProviderRuntime(request, userId, { isGuest })
    : {
      apiKey: text(request.apiKey, 4000),
      gatewayBaseUrl: gatewayRuntimeBase(request.gatewayBaseUrl),
      apiKeySource: text(request.apiKeySource, 40),
      profile: gatewayRuntimeProfile(request.providerType || request.providerId)
    };
  if (!runtime.apiKey) throw Object.assign(new Error('GENERATION_JOB_API_KEY_REQUIRED'), { status: 400 });
  const isManual = request.apiKeySource === 'manual' || runtime.apiKeySource === 'manual';
  const selectedModel = text(isManual
    ? model || PROVIDER_CHAT_MODEL || 'gpt-4o-mini'
    : PROVIDER_CHAT_MODEL || model || 'gpt-4o-mini', 160);
  const providerType = runtime.profile?.type || '';
  let activeModel = selectedModel;
  let payload;
  try {
    payload = await postJsonToGateway(`${runtime.gatewayBaseUrl}/chat/completions`, runtime.apiKey, {
      model: activeModel,
      messages,
      temperature,
      stream: false
    }, `studio-prompt-${randomUUID()}`, signal, providerType);
  } catch (error) {
    if (!PROVIDER_CHAT_MODEL && activeModel === 'gpt-5.5' && (error?.status === 400 || error?.status === 404)) {
      activeModel = 'gpt-4o-mini';
      payload = await postJsonToGateway(`${runtime.gatewayBaseUrl}/chat/completions`, runtime.apiKey, {
        model: activeModel,
        messages,
        temperature,
        stream: false
      }, `studio-prompt-${randomUUID()}`, signal, providerType);
    } else {
      throw error;
    }
  }
  const content = chatCompletionText(payload);
  if (!content) {
    const error = new Error('STUDIO_PROVIDER_EMPTY_RESPONSE');
    error.status = 502;
    throw error;
  }
  return { model: activeModel, text: content };
}

function buildPromptParamContext(body = {}) {
  const entries = [
    ['aspectRatio', text(body.aspectRatio, 100)],
    ['size', text(body.size, 100)],
    ['quality', text(body.quality, 100)],
    ['resolutionTier', text(body.resolutionTier, 100)]
  ].filter(([, val]) => Boolean(val));
  if (!entries.length) return '';
  return `Image parameters: ${entries.map(([k, v]) => `${k}=${v}`).join(', ')}`;
}

function isValidCritiqueImageInput(rawImage) {
  const trimmed = String(rawImage || '').trim();
  if (!trimmed || trimmed.length > 14_000_000) return false;
  if (trimmed.startsWith('data:')) {
    const match = trimmed.match(/^data:image\/(?:png|jpeg|webp|gif);base64,([a-z0-9+/=\s]+)$/i);
    if (!match) return false;
    const buf = Buffer.from(match[1].replace(/\s+/g, ''), 'base64');
    return buf.length > 0 && buf.length <= 14 * 1024 * 1024;
  }
  if (!/^https?:\/\/[^\s]+$/i.test(trimmed)) return false;
  try {
    validatePlatformUrl(trimmed, ALLOW_PRIVATE_PROVIDER_URLS, { asset: true });
    return true;
  } catch {
    return false;
  }
}

function buildCritiqueMessages({ prompt, generationPrompt, requirements, paramCtx, language, targetScore, round, maxRounds, rawImage }) {
  const isEn = String(language || '').trim().toLowerCase().startsWith('en');
  const systemPrompt = isEn
    ? 'You are a strict AI visual critic and image-generation prompt tuner. Evaluate the generated image (if attached) or prompt consistency strictly against the Original Intent, Generation Prompt, and Acceptance Requirements. Output ONLY a single valid raw JSON object with no markdown fences or extra text. Schema: {"passed":bool,"score":number,"verdict":string,"issues":[string],"strengths":[string],"tunedPrompt":string,"paramPatch":{"quality"?:string}}. score must be an integer 0-100; passed is true ONLY when there are no notable defects and score >= targetScore; tunedPrompt must preserve the core creative intent while fixing every identified issue as a complete ready-to-generate prompt; return {} for paramPatch if no parameter change is needed.'
    : '你是严谨的 AI 视觉审片与图像生成提示词调优专家。请严格对照用户原始意图（Original Intent）、当前生成提示词（Generation Prompt）与验收标准（Requirements），评估当前生成图像（若提供）或提示词本身的质量与一致性。你必须且仅输出一个纯 JSON 对象，禁止输出任何 Markdown 围栏、解释或额外文本。JSON 结构必须为：{"passed":bool,"score":number,"verdict":string,"issues":[string],"strengths":[string],"tunedPrompt":string,"paramPatch":{"quality"?:string}}其中 score 为 0-100 整数；仅当画面/提示词无明显缺陷且 score >= targetScore 时 passed 才为 true；verdict、issues、strengths 使用简体中文；tunedPrompt 必须保留核心创作意图，针对 issues 进行精准修复与强化，输出可直接用于下一轮生成的完整提示词；若无需调整生成参数，paramPatch 传 {}。';

  const parts = [
    `Evaluation context: round=${round}/${maxRounds}, targetScore=${targetScore}`,
    `Original intent prompt:\n${prompt}`
  ];
  if (generationPrompt && generationPrompt !== prompt) {
    parts.push(`Current generation prompt:\n${generationPrompt}`);
  }
  if (requirements) {
    parts.push(`Acceptance requirements:\n${requirements}`);
  }
  if (paramCtx) {
    parts.push(paramCtx);
  }
  const userText = parts.join('\n\n');
  const textOnly = [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userText }
  ];
  if (!rawImage) {
    return { multimodal: textOnly, textOnly };
  }
  const multimodal = [
    { role: 'system', content: systemPrompt },
    {
      role: 'user',
      content: [
        { type: 'text', text: userText },
        { type: 'image_url', image_url: { url: rawImage } }
      ]
    }
  ];
  return { multimodal, textOnly };
}

function extractFirstJsonObject(raw) {
  let cleaned = String(raw || '').trim();
  if (cleaned.startsWith('```')) {
    const nl = cleaned.indexOf('\n');
    if (nl !== -1) cleaned = cleaned.slice(nl + 1);
    const end = cleaned.lastIndexOf('```');
    if (end !== -1) cleaned = cleaned.slice(0, end);
    cleaned = cleaned.trim();
  }
  const start = cleaned.indexOf('{');
  if (start === -1) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    if (inString) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === '\\') {
        escaped = true;
        continue;
      }
      if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        try {
          const parsed = JSON.parse(cleaned.slice(start, i + 1));
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
        } catch {
          return null;
        }
        return null;
      }
    }
  }
  return null;
}

function normalizeCritiqueResult(textOut, fallbackPrompt, targetScore) {
  const obj = extractFirstJsonObject(textOut);
  if (!obj) {
    return {
      passed: false,
      score: 75,
      verdict: text(textOut, 240),
      issues: [],
      strengths: [],
      tunedPrompt: textOut,
      prompt: textOut,
      paramPatch: {}
    };
  }
  const rawPassed = obj.passed === true;
  const numScore = Number(obj.score);
  const score = Number.isFinite(numScore)
    ? Math.min(100, Math.max(0, Math.round(numScore)))
    : (rawPassed ? targetScore : 75);
  const passed = rawPassed && score >= targetScore;
  const verdict = text(obj.verdict, 1000) || (passed ? 'Passed' : 'Needs refinement');
  const sanitizeList = (arr) => (Array.isArray(arr) ? arr.map((item) => text(item, 400)).filter(Boolean).slice(0, 20) : []);
  const tunedPrompt = promptText(obj.tunedPrompt) || fallbackPrompt;
  const paramPatch = {};
  if (obj.paramPatch && typeof obj.paramPatch === 'object' && !Array.isArray(obj.paramPatch)) {
    const quality = text(obj.paramPatch.quality, 60);
    if (quality) paramPatch.quality = quality;
  }
  return {
    passed,
    score,
    verdict,
    issues: sanitizeList(obj.issues),
    strengths: sanitizeList(obj.strengths),
    tunedPrompt,
    prompt: tunedPrompt,
    paramPatch
  };
}

function sanitizeChatMessages(messages) {
  if (!Array.isArray(messages)) return [];
  return messages.slice(-20).map((item) => ({
    role: ['system', 'user', 'assistant'].includes(item?.role) ? item.role : 'user',
    content: text(item?.content, 12_000)
  })).filter((item) => item.content);
}

async function handleStandalonePromptRoute(req, res, parts, auth) {
  const userId = auth?.user?.id || '';
  const isGuest = Boolean(auth?.isGuest);
  if (req.method !== 'POST' || parts.length !== 3) {
    return sendJson(res, 404, { ok: false, error: 'NOT_FOUND' });
  }
  const body = await readJsonBody(req);
  if (body.apiKeySource === 'platform') {
    return sendJson(res, 400, { ok: false, error: 'PLATFORM_PROMPT_NOT_SUPPORTED' });
  }
  if (parts[2] === 'optimize') {
    const prompt = promptText(body.prompt);
    if (!prompt) return sendJson(res, 400, { ok: false, error: 'PROMPT_REQUIRED' });
    const instruction = text(body.instruction, 4_000);
    const lang = text(body.language, 24).toLowerCase();
    const paramCtx = buildPromptParamContext(body);
    let systemPrompt = 'You are an image prompt editor. Return only the improved image generation prompt, with no preamble or quotation marks.';
    if (lang.startsWith('zh')) {
      systemPrompt = '你是资深图像生成提示词优化师。请结合用户的原始意图、补充指令与目标出图参数，输出一条结构清晰、可直接用于图像生成的高质量简体中文提示词（可保留必要的英文光学/画质专有名词）。仅返回优化后的提示词正文，不要添加前缀解释、引号或 Markdown 代码块。';
    } else if (lang.startsWith('en')) {
      systemPrompt = 'You are a senior image prompt editor. Incorporate the user\'s intent, instructions, and target image parameters into a structured, high-detail English image generation prompt. Return ONLY the improved prompt, with no preamble, quotation marks, or markdown fences.';
    }
    const userContent = [instruction, paramCtx, `Original prompt:\n${prompt}`].filter(Boolean).join('\n\n');
    const result = await providerChatCompletion({
      model: body.model,
      request: body,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userContent }
      ],
      signal: req.signal,
      userId,
      isGuest
    });
    return sendJson(res, 200, { ok: true, prompt: result.text, text: result.text, model: result.model });
  }
  if (parts[2] === 'critique') {
    const prompt = promptText(body.prompt);
    if (!prompt) return sendJson(res, 400, { ok: false, error: 'PROMPT_REQUIRED' });
    const rawImage = String(body.imageDataUrl || body.imageUrl || '').trim();
    if (rawImage && !isValidCritiqueImageInput(rawImage)) {
      return sendJson(res, 400, { ok: false, error: 'INVALID_IMAGE_URL' });
    }
    const generationPrompt = promptText(body.generationPrompt);
    const requirements = multilineText(body.requirements, 2_000);
    const rawTargetScore = Number(body.targetScore);
    const targetScore = Number.isFinite(rawTargetScore) ? Math.min(98, Math.max(60, Math.round(rawTargetScore))) : 85;
    const rawRound = Number(body.round);
    const round = Number.isFinite(rawRound) ? Math.max(1, Math.round(rawRound)) : 1;
    const rawMaxRounds = Number(body.maxRounds);
    const maxRounds = Number.isFinite(rawMaxRounds) ? Math.max(round, Math.round(rawMaxRounds)) : Math.max(round, 3);
    const language = text(body.language, 24) || 'zh';
    const paramCtx = buildPromptParamContext(body);
    const { multimodal, textOnly } = buildCritiqueMessages({
      prompt,
      generationPrompt,
      requirements,
      paramCtx,
      language,
      targetScore,
      round,
      maxRounds,
      rawImage
    });

    let visionUsed = Boolean(rawImage);
    let result;
    try {
      result = await providerChatCompletion({
        model: body.model,
        request: body,
        messages: multimodal,
        temperature: 0.3,
        signal: req.signal,
        userId,
        isGuest
      });
    } catch (error) {
      if (visionUsed && [400, 415, 422].includes(error?.status)) {
        visionUsed = false;
        result = await providerChatCompletion({
          model: body.model,
          request: body,
          messages: textOnly,
          temperature: 0.3,
          signal: req.signal,
          userId,
          isGuest
        });
      } else {
        throw error;
      }
    }

    const normalized = normalizeCritiqueResult(result.text, generationPrompt || prompt, targetScore);
    return sendJson(res, 200, {
      ok: true,
      ...normalized,
      text: result.text,
      visionUsed,
      model: result.model
    });
  }
  if (parts[2] === 'assistant') {
    const messages = sanitizeChatMessages(body.messages);
    const prompt = promptText(body.prompt);
    const instruction = text(body.userInstruction || body.instruction, 4_000);
    const context = [
      body.basePrompt ? `Canvas base prompt:\n${promptText(body.basePrompt)}` : '',
      body.selectedCanvasLabel ? `Selected canvas: ${text(body.selectedCanvasLabel, 500)}` : '',
      body.aspectRatio || body.size || body.resolutionTier || body.quality
        ? `Image parameters: ${[body.aspectRatio, body.size, body.resolutionTier, body.quality].map((item) => text(item, 100)).filter(Boolean).join(', ')}`
        : ''
    ].filter(Boolean).join('\n\n');
    if (context) messages.unshift({ role: 'system', content: context });
    if (!messages.length && prompt) messages.push({ role: 'user', content: `Current prompt:\n${prompt}` });
    if (instruction) messages.push({ role: 'user', content: instruction });
    if (!messages.length) return sendJson(res, 400, { ok: false, error: 'PROMPT_REQUIRED' });
    const result = await providerChatCompletion({ model: body.model, messages, signal: req.signal, request: body, userId, isGuest });
    return sendJson(res, 200, { ok: true, text: result.text, model: result.model });
  }
  if (parts[2] === 'reverse') {
    const rawImage = String(body.imageDataUrl || body.imageUrl || '').trim();
    if (!rawImage) return sendJson(res, 400, { ok: false, error: 'IMAGE_REQUIRED' });
    const isDataUrl = /^data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/=\s]+$/i.test(rawImage);
    const isHttpUrl = /^https?:\/\/[^\s]+$/i.test(rawImage);
    if ((!isDataUrl && !isHttpUrl) || rawImage.length > 14_000_000) {
      return sendJson(res, 400, { ok: false, error: 'INVALID_IMAGE_INPUT' });
    }
    const hint = text(body.hint, 2_000);
    const lang = text(body.language, 24) || 'zh';
    const systemPrompt = lang.startsWith('en')
      ? 'You are a senior AI visual prompt analyst. Inspect the attached reference image carefully (subject, pose, outfit, composition, camera lens, lighting, palette, texture, medium/style). Return ONLY one polished, high-detail English image generation prompt ready to paste, with no preamble or markdown fences.'
      : '你是资深图像提示词逆向分析师。请仔细观察参考图中的主体细节、姿态服饰、构图视角、景深镜头、光影气氛、色彩搭配与材质风格。仅输出一段可直接用于生成的高质量提示词（简体中文为主，可保留必要英文光学/风格专有名词），不要添加任何前缀说明或 Markdown 代码块。';
    const userText = hint
      ? `请结合补充要求反推这张图的生成提示词：${hint}`
      : '请精确反推还原这张图片的高质量图像生成提示词。';
    const result = await providerChatCompletion({
      model: body.model,
      request: body,
      messages: [
        { role: 'system', content: systemPrompt },
        {
          role: 'user',
          content: [
            { type: 'text', text: userText },
            { type: 'image_url', image_url: { url: rawImage } }
          ]
        }
      ],
      signal: req.signal,
      userId,
      isGuest
    });
    return sendJson(res, 200, { ok: true, prompt: result.text, text: result.text, model: result.model });
  }
  return sendJson(res, 404, { ok: false, error: 'NOT_FOUND' });
}

function dataUrlToBuffer(value) {
  const raw = String(value || '');
  const match = raw.match(/^data:(image\/(?:png|jpeg|webp));base64,([a-zA-Z0-9+/=\s]+)$/);
  if (!match) return null;
  const buffer = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
  if (!buffer.length || buffer.length > MAX_IMAGE_BYTES) return null;
  return {
    mime: match[1],
    buffer,
    ext: assetExtension(match[1])
  };
}

function normalizeImageInput(value, index) {
  if (!value) return null;
  const dataUrl = typeof value === 'string' ? value : value.dataUrl;
  const parsed = dataUrlToBuffer(dataUrl);
  if (!parsed) return null;
  return {
    ...parsed,
    name: text(value.name || `reference-${index + 1}.${parsed.ext}`, 120)
  };
}

function gatewayErrorMessage(error) {
  const payload = error?.payload || {};
  const message = payload?.error?.message || payload?.message || error?.message || 'GENERATION_JOB_FAILED';
  return redactProviderSecret(String(message).slice(0, 1200));
}

function gatewayDispatchErrorMessage(error) {
  const message = String(error?.message || '');
  const causeCode = String(error?.cause?.code || '');
  if (
    error?.name === 'TimeoutError'
    || causeCode === 'UND_ERR_HEADERS_TIMEOUT'
    || causeCode === 'UND_ERR_BODY_TIMEOUT'
    || /headers timeout|body timeout|timeout/i.test(message)
  ) {
    return 'The gateway did not return a final response before the Workbench timeout. The upstream image request may still be processing, queued, or billed.';
  }
  return 'The Workbench service could not deliver this request to the gateway. Check the gateway URL, service network, origin allowlist, and firewall before retrying.';
}

function gatewayRequestId(payload, headers) {
  return redactProviderSecret(text(
    payload?.request_id
    || payload?.id
    || payload?.error?.request_id
    || payload?.error?.requestId
    || headers?.get?.('x-request-id')
    || headers?.get?.('openai-request-id')
    || '',
    180
  ));
}

async function readGatewayResponse(response, apiKey = '') {
  const raw = redactPlatformValue(await response.text(), apiKey);
  let payload = {};
  try {
    payload = raw ? parseJsonText(raw) : {};
  } catch {
    payload = { message: raw.slice(0, 1200) };
  }
  const safePayload = redactPlatformValue(redactProviderValue(payload), apiKey);
  if (!response.ok) {
    const error = new Error(safePayload?.error?.message || safePayload?.message || `GATEWAY_HTTP_${response.status}`);
    error.status = response.status;
    error.payload = safePayload;
    error.requestId = gatewayRequestId(safePayload, { get: (name) => redactPlatformValue(response.headers.get(name), apiKey) });
    throw error;
  }
  const requestId = gatewayRequestId(safePayload, { get: (name) => redactPlatformValue(response.headers.get(name), apiKey) });
  if (requestId && safePayload && typeof safePayload === 'object' && !safePayload.request_id) safePayload.request_id = requestId;
  return safePayload;
}

async function persistRemoteImage(auth, recordId, rawUrl, index) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60 * 1000);
  try {
    const response = await safeOutboundFetch(rawUrl, { signal: controller.signal });
    if (!response.ok) return rawUrl;
    const buffer = await readLimitedResponseBuffer(response, MAX_IMAGE_BYTES);
    const detectedMime = detectImageMime(buffer, '');
    if (!detectedMime) return rawUrl;
    return await writeAssetBuffer(auth, recordId, buffer, detectedMime, index) || rawUrl;
  } catch {
    return rawUrl;
  } finally {
    clearTimeout(timer);
  }
}

async function persistGatewayImage(auth, recordId, item, index, outputFormat = 'png', runtime, signal) {
  const url = String(item?.url || item?.image_url || '').trim();
  if (item?.b64_json || item?.image_base64) {
    const fallbackMime = outputFormat === 'jpeg'
      ? 'image/jpeg'
      : outputFormat === 'webp'
        ? 'image/webp'
        : 'image/png';
    const buffer = Buffer.from(String(item.b64_json || item.image_base64).replace(/\s+/g, ''), 'base64');
    const mime = detectImageMime(buffer, fallbackMime);
    return writeAssetBuffer(auth, recordId, buffer, mime, index);
  }
  if (url.startsWith('data:')) {
    return storeResultUrl(auth, recordId, url, index);
  }
  if (/^https?:\/\//i.test(url)) {
    if (runtime?.apiKeySource === 'platform') {
      const response = await runtime.fetch(url, { signal });
      if (!response.ok) await readGatewayResponse(response, runtime.apiKey);
      const mime = String(response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      if (!/^image\/(png|jpeg|webp)$/.test(mime)) throw new PlatformProviderError('IMAGE_ASSET_FORMAT_UNSUPPORTED', 502);
      const buffer = await readLimitedResponseBuffer(response, MAX_IMAGE_BYTES);
      return writeAssetBuffer(auth, recordId, buffer, mime, index);
    }
    return persistRemoteImage(auth, recordId, url, index);
  }
  return '';
}

function providerEndpointUrl(gatewayBaseUrl, endpoint) {
  const pathName = String(endpoint || '').trim();
  if (/^https?:\/\//i.test(pathName)) return pathName;
  return `${String(gatewayBaseUrl || '').replace(/\/+$/, '')}/${pathName.replace(/^\/+/, '')}`;
}

function providerAssetUrl(gatewayBaseUrl, value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (/^https?:\/\//i.test(raw)) return raw;
  const base = `${String(gatewayBaseUrl || '').replace(/\/+$/, '')}/`;
  return new URL(raw, base).toString();
}

function imageInputDataUrl(image) {
  if (!image?.buffer?.length || !image.mime) return '';
  return `data:${image.mime};base64,${image.buffer.toString('base64')}`;
}

async function getJsonFromGateway(url, apiKey, clientRequestId, signal) {
  const response = await safeOutboundFetch(url, {
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      ...(clientRequestId ? { 'X-Client-Request-ID': clientRequestId } : {})
    },
    signal
  });
  return readGatewayResponse(response);
}

async function getVideoTaskFromGateway(url, apiKey, clientRequestId, signal, fetchImpl = undiciFetch) {
  const response = await safeOutboundFetch(url, {
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      ...(clientRequestId ? { 'X-Client-Request-ID': clientRequestId } : {})
    },
    signal
  }, { poll: true, fetchImpl });
  return readGatewayResponse(response, apiKey);
}

async function readLimitedResponseBuffer(response, maxBytes) {
  const contentLength = Number(response.headers.get('content-length') || 0);
  if (contentLength > maxBytes) {
    const error = new Error('VIDEO_ASSET_TOO_LARGE');
    error.status = 413;
    throw error;
  }
  if (!response.body?.getReader) {
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > maxBytes) {
      const error = new Error('VIDEO_ASSET_TOO_LARGE');
      error.status = 413;
      throw error;
    }
    return buffer;
  }
  const chunks = [];
  let total = 0;
  const reader = response.body.getReader();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel('VIDEO_ASSET_TOO_LARGE');
      const error = new Error('VIDEO_ASSET_TOO_LARGE');
      error.status = 413;
      throw error;
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks, total);
}

async function persistGatewayVideo(auth, recordId, rawUrl, index, runtime, clientRequestId, signal) {
  const url = providerAssetUrl(runtime.gatewayBaseUrl, rawUrl);
  if (!url) return '';
  const gatewayOrigin = new URL(runtime.gatewayBaseUrl).origin;
  const assetOrigin = new URL(url).origin;
  const response = await safeOutboundFetch(url, {
    headers: assetOrigin === gatewayOrigin ? {
      Authorization: `Bearer ${runtime.apiKey}`,
      ...(clientRequestId ? { 'X-Client-Request-ID': clientRequestId } : {})
    } : {},
    signal
  }, { fetchImpl: runtime.fetch || undiciFetch });
  if (!response.ok) await readGatewayResponse(response, runtime.apiKey);
  const contentType = String(response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (contentType && !['video/mp4', 'application/octet-stream'].includes(contentType)) {
    const error = new Error('VIDEO_ASSET_FORMAT_UNSUPPORTED');
    error.status = 502;
    throw error;
  }
  const buffer = await readLimitedResponseBuffer(response, MAX_VIDEO_BYTES);
  return writeAssetBuffer(auth, recordId, buffer, 'video/mp4', index);
}

function waitForProviderPoll(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason || new Error('JOB_CANCELED'));
      return;
    }
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(signal.reason || new Error('JOB_CANCELED'));
    }, { once: true });
  });
}

function isTransientVideoPollError(error, consecutiveFailures = 0) {
  const status = Number(error?.status || 0);
  if (status === 404) return consecutiveFailures <= VIDEO_POLL_NOT_FOUND_MAX_RETRIES;
  return [408, 409, 425, 429, 500, 502, 503, 504].includes(status);
}

function pollFailureDetails(error) {
  const status = Number(error?.status || 0);
  const causeCode = String(error?.cause?.code || '').trim();
  const errorCode = String(causeCode || error?.code || error?.name || 'POLL_FAILED')
    .replace(/[^A-Za-z0-9_.-]/g, '_')
    .slice(0, 80);
  return { status: status || null, code: errorCode };
}

async function runVideoGenerationRequest(auth, job, runtime, signal, resumeTaskId = '') {
  const plan = runtime.plan || buildProviderVideoGenerationPlan(
    runtime.profile || providerProfile(PROVIDER_TYPE),
    job,
    imageInputDataUrl(runtime.images[0])
  );
  const createEndpoint = providerEndpointUrl(runtime.gatewayBaseUrl, plan.endpoint);
  let currentJob = job;
  let task;
  if (resumeTaskId) {
    task = { id: resumeTaskId, status: 'in_progress', progress: job.progress };
  } else {
    currentJob = await updateJob(auth, job.id, {
      status: 'gateway',
      stage: 'gateway',
      endpoint: providerPublicEndpoint(plan.endpoint),
      invocationAdapter: plan.adapter,
      completed: 0,
      total: 1,
      timing: {
        ...(job.timing || {}),
        gatewayAt: Date.now()
      }
    }) || job;
    const createPayload = plan.payloadFormat === 'multipart'
      ? await postMultipartToGateway(
          createEndpoint,
          runtime.apiKey,
          buildProviderMultipartForm(plan, runtime, { includeVideoReference: true }),
          job.clientRequestId,
          signal,
          runtime.fetch
        )
      : await postJsonToGateway(createEndpoint, runtime.apiKey, plan.body, job.clientRequestId, signal, runtime.profile?.type, runtime.fetch);
    task = normalizeProviderVideoTask(createPayload);
  }
  if (!task.id) {
    const error = new Error('VIDEO_TASK_ID_MISSING');
    error.payload = task.raw || null;
    throw error;
  }
  if (runtime.apiKeySource === 'platform' && !resumeTaskId) {
    standaloneAuthStore.billing.attachGenerationTask(auth.user.id, job.id, task.id);
  }
  const requestIds = [task.id];
  currentJob = await updateJob(auth, job.id, {
    status: task.status === 'completed' ? 'saving' : 'upstream',
    stage: task.status === 'completed' ? 'saving' : 'upstream',
    requestIds,
    upstreamTaskId: task.id,
    progress: task.progress,
    timing: {
      ...(currentJob.timing || {}),
      ...(resumeTaskId ? { recoveryAt: Date.now() } : { responseAt: Date.now() })
    }
  }) || currentJob;

  let transientPollFailures = 0;
  while (!['completed', 'failed'].includes(task.status)) {
    await waitForProviderPoll(VIDEO_POLL_INTERVAL_MS, signal);
    const retrieveEndpoint = providerEndpointUrl(runtime.gatewayBaseUrl, applyProviderEndpoint(plan.retrieveEndpoint, { id: task.id }));
    try {
      task = normalizeProviderVideoTask(await getVideoTaskFromGateway(retrieveEndpoint, runtime.apiKey, job.clientRequestId, signal, runtime.fetch));
      transientPollFailures = 0;
      currentJob = await updateJob(auth, job.id, {
        status: task.status === 'completed' ? 'saving' : task.status === 'failed' ? 'failed' : 'upstream',
        stage: task.status === 'completed' ? 'saving' : task.status === 'failed' ? 'failed' : 'upstream',
        progress: task.progress,
        requestIds,
        timing: {
          ...(currentJob.timing || {}),
          polledAt: Date.now(),
          pollLastStatus: 200,
          pollLastError: null
        }
      }) || currentJob;
    } catch (error) {
      transientPollFailures += 1;
      if (!isTransientVideoPollError(error, transientPollFailures) || transientPollFailures > VIDEO_POLL_MAX_TRANSIENT_FAILURES) throw error;
      const failure = pollFailureDetails(error);
      currentJob = await updateJob(auth, job.id, {
        status: 'upstream',
        stage: 'upstream',
        requestIds,
        timing: {
          ...(currentJob.timing || {}),
          pollRetryAt: Date.now(),
          pollRetryCount: transientPollFailures,
          pollLastStatus: failure.status,
          pollLastError: failure.code
        }
      }) || currentJob;
      continue;
    }
    if (!task.id) task.id = requestIds[0];
  }
  if (task.status === 'failed') {
    const error = new Error(task.error?.message || 'VIDEO_GENERATION_FAILED');
    error.payload = task.raw;
    throw error;
  }

  const contentPath = task.url || (plan.contentEndpoint
    ? providerEndpointUrl(runtime.gatewayBaseUrl, applyProviderEndpoint(plan.contentEndpoint, { id: task.id }))
    : '');
  if (!contentPath) {
    const error = new Error('VIDEO_GENERATION_RETURNED_NO_VIDEO');
    error.payload = task.raw;
    throw error;
  }
  const stored = await persistGatewayVideo(auth, job.id, contentPath, 0, runtime, job.clientRequestId, signal);
  if (!stored) throw new Error('VIDEO_ASSET_SAVE_FAILED');
  if (runtime.apiKeySource === 'platform') standaloneAuthStore.billing.recordGenerationOutput(auth.user.id, job.id, stored);
  currentJob = await updateJob(auth, job.id, {
    status: 'video',
    stage: 'video',
    completed: 1,
    total: 1,
    resultUrls: [stored],
    requestIds,
    timing: {
      ...(currentJob.timing || {}),
      savedAt: Date.now()
    }
  }) || currentJob;
  return { resultUrls: [stored], requestIds, usage: task.raw?.usage || null, timing: currentJob.timing || null };
}

function buildJobRecord(body) {
  const request = body?.request && typeof body.request === 'object' ? { ...body, ...body.request } : body;
  const mode = request.mode === 'video' ? 'video' : ['edit', 'mask'].includes(request.mode) ? request.mode : 'image';
  const route = mode === 'video' ? 'video' : mode === 'image' && request.route !== 'edits' ? 'generations' : 'edits';
  const count = request.n ?? request.count ?? 1;
  const maxCount = mode === 'video' ? 1 : request.apiKeySource === 'platform' ? 4 : 10;
  if (!Number.isInteger(count) || count < 1 || count > maxCount) throw new PlatformProviderError('INVALID_GENERATION_COUNT');
  const now = new Date().toISOString();
  return {
    id: cleanJobId(request.id || body.id),
    clientRequestId: cleanJobId(request.clientRequestId || body.clientRequestId),
    sessionId: text(request.sessionId || body.sessionId, 120),
    parentCanvasNodeId: text(request.parentCanvasNodeId || body.parentCanvasNodeId, 120),
    fingerprint: text(request.fingerprint || body.fingerprint, 16000),
    status: 'queued',
    stage: 'queued',
    createdAt: now,
    updatedAt: now,
    startedAt: '',
    completedAt: '',
    mode,
    route,
    endpoint: '',
    invocationAdapter: '',
    providerId: text(request.providerId || request.provider || '', 160),
    providerFamily: text(request.providerFamily || request.providerId || request.provider || '', 160),
    apiKeySource: text(request.apiKeySource || '', 60),
    platformProviderId: text(request.platformProviderId || '', 160),
    providerLabel: text(request.providerLabel || '', 160),
    model: text(request.model, 160),
    prompt: promptText(request.prompt),
    generationPrompt: promptText(request.generationPrompt || request.prompt),
    workflow: sanitizeWorkflow(request.workflow),
    size: text(request.size || 'auto', 40),
    quality: text(request.quality || 'auto', 40),
    outputFormat: text(request.outputFormat || request.output_format || 'png', 20),
    moderation: text(request.moderation || 'auto', 40),
    aspectRatio: text(request.aspectRatio || request.videoAspect || '', 40),
    resolutionTier: text(request.resolutionTier, 40),
    duration: Math.max(1, Math.min(30, Number(request.duration || request.videoDuration || 5))),
    width: Math.max(0, Number(request.width || 0)),
    height: Math.max(0, Number(request.height || 0)),
    fps: Math.max(0, Number(request.fps || request.videoFps || 0)),
    motion: text(request.motion || request.videoMotion || '', 80),
    videoStyle: text(request.style || request.videoStyle || '', 80),
    videoQuality: text(request.videoQuality || request.quality || '', 40),
    negativePrompt: promptText(request.negativePrompt),
    count,
    completed: 0,
    total: count,
    resultUrls: [],
    usage: null,
    error: null,
    requestIds: [],
    timing: {
      queuedAt: Date.now(),
      startedAt: null,
      completedAt: null,
      totalMs: null
    },
    inputSummary: {
      referenceCount: Array.isArray(body.images) ? body.images.length : 0,
      hasMask: Boolean(body.mask)
    }
  };
}

function buildJobRuntime(body, auth, job) {
  const request = body?.request && typeof body.request === 'object' ? body.request : body;
  const images = (Array.isArray(body.images) ? body.images : []).slice(0, 4).map(normalizeImageInput).filter(Boolean);
  if (job?.apiKeySource === 'platform' && job.mode !== 'video' && images.length) job.route = 'edits';
  let apiKey;
  let gatewayBaseUrl;
  let profile;
  let providerRuntime = {};
  if (AUTH_MODE === 'standalone') {
    providerRuntime = standaloneProviderRuntime({ ...body, ...request, ...(job ? { mode: job.mode, route: job.route, model: job.model, n: job.count } : {}) }, auth?.user?.id, { isGuest: Boolean(auth?.isGuest) });
    ({ apiKey, gatewayBaseUrl, profile } = providerRuntime);
  } else {
    apiKey = text(body.apiKey || request.apiKey, 4000);
    gatewayBaseUrl = gatewayRuntimeBase(body.gatewayBaseUrl || request.gatewayBaseUrl);
    profile = gatewayRuntimeProfile(request.providerFamily || request.providerId);
  }
  if (!apiKey) {
    const error = new Error('GENERATION_JOB_API_KEY_REQUIRED');
    error.status = 400;
    throw error;
  }
  return {
    ...providerRuntime,
    apiKey,
    gatewayBaseUrl,
    profile,
    images,
    mask: body.mask ? normalizeImageInput(body.mask, 0) : null
  };
}

function gatewayRuntimeBase(requestedBase) {
  const configured = gatewayAuth.config.gatewayBaseUrl;
  const base = normalizeGatewayBaseUrl(requestedBase || configured || AI_GATEWAY_BASE_URL);
  if (AUTH_MODE === 'gateway' && base !== configured) {
    throw Object.assign(new Error('GATEWAY_ENDPOINT_MISMATCH'), { status: 400 });
  }
  return base;
}

function gatewayRuntimeProfile(value) {
  return providerProfile(AUTH_MODE === 'gateway' && (!value || value === 'gateway-account') ? `${GATEWAY_TYPE}-compatible` : value);
}

function buildJobInvocationPlan(job, runtime) {
  const imageDataUrls = runtime.images.map(imageInputDataUrl).filter(Boolean);
  if (job.mode === 'video') {
    return buildProviderVideoGenerationPlan(runtime.profile, job, imageDataUrls[0] || '');
  }
  if (job.route === 'edits') {
    return buildProviderImageEditPlan(runtime.profile, job, imageDataUrls);
  }
  return buildProviderImageGenerationPlan(runtime.profile, job, imageDataUrls);
}

function providerPublicEndpoint(endpoint) {
  const value = String(endpoint || '');
  return value.startsWith('/v1/') || value.startsWith('/v1beta/')
    ? value
    : `/v1/${value.replace(/^\/+/, '')}`;
}

function buildProviderMultipartForm(plan, runtime, { includeVideoReference = false } = {}) {
  const form = new UndiciFormData();
  for (const [key, value] of Object.entries(plan.body || {})) {
    form.set(key, String(value));
  }
  if (includeVideoReference && runtime.images[0]) {
    const image = runtime.images[0];
    form.set('input_reference', new Blob([image.buffer], { type: image.mime }), image.name || `reference.${image.ext}`);
  } else {
    runtime.images.forEach((image, index) => {
      form.append('image', new Blob([image.buffer], { type: image.mime }), image.name || `reference-${index + 1}.${image.ext}`);
    });
    if (runtime.mask) {
      form.set('mask', new Blob([runtime.mask.buffer], { type: runtime.mask.mime }), runtime.mask.name || `mask.${runtime.mask.ext}`);
    }
  }
  return form;
}

async function writeHistoryRecordForJob(auth, job) {
  if (!Array.isArray(job.resultUrls) || !job.resultUrls.length) return;
  const record = {
    id: job.id,
    sessionId: job.sessionId,
    createdAt: job.createdAt,
    mode: job.mode,
    providerId: job.providerId,
    providerFamily: job.providerFamily,
    apiKeySource: job.apiKeySource,
    platformProviderId: job.platformProviderId || '',
    providerLabel: job.providerLabel,
    prompt: job.prompt,
    generationPrompt: job.generationPrompt || job.prompt,
    workflow: sanitizeWorkflow(job.workflow),
    model: job.model,
    size: job.size,
    quality: job.quality,
    outputFormat: job.outputFormat,
    moderation: job.moderation,
    aspect: job.aspectRatio,
    aspectRatio: job.aspectRatio,
    resolutionTier: job.resolutionTier,
    videoAspect: job.aspectRatio,
    videoAspectRatio: job.aspectRatio,
    duration: job.duration,
    videoDuration: job.duration,
    width: job.width,
    height: job.height,
    fps: job.fps,
    videoFps: job.fps,
    videoMotion: job.motion,
    videoStyle: job.videoStyle,
    videoQuality: job.videoQuality,
    negativePrompt: job.negativePrompt,
    referenceCount: job.inputSummary?.referenceCount || 0,
    count: job.count,
    resultUrls: job.resultUrls,
    requestIds: Array.isArray(job.requestIds) ? job.requestIds : [],
    usageSummary: job.usage ? JSON.stringify(job.usage).slice(0, 240) : '',
    timing: job.timing || null,
    case: null
  };
  await userDataLocks.run(auth.userKey, async () => {
    const records = await readRecords(auth);
    await writeRecords(auth, [record, ...records.filter((item) => item.id !== record.id)].slice(0, HISTORY_LIMIT));
  });
}

function providerAuthHeaders(apiKey, providerType = '') {
  const headers = { Authorization: `Bearer ${apiKey}` };
  if (providerType === 'gemini-compatible') headers['X-Goog-Api-Key'] = apiKey;
  return headers;
}

async function postJsonToGateway(url, apiKey, body, clientRequestId, signal, providerType = '', fetchImpl = undiciFetch) {
  signal?.throwIfAborted();
  const response = await safeOutboundFetch(url, {
    method: 'POST',
    headers: {
      ...providerAuthHeaders(apiKey, providerType),
      'Content-Type': 'application/json',
      'X-Client-Request-ID': clientRequestId,
      'X-Request-ID': clientRequestId
    },
    body: JSON.stringify(body),
    signal
  }, { fetchImpl });
  return readGatewayResponse(response, apiKey);
}

async function postMultipartToGateway(url, apiKey, form, clientRequestId, signal, fetchImpl = undiciFetch) {
  signal?.throwIfAborted();
  const response = await safeOutboundFetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'X-Client-Request-ID': clientRequestId,
      'X-Request-ID': clientRequestId
    },
    body: form,
    signal
  }, { fetchImpl });
  return readGatewayResponse(response, apiKey);
}

async function runGenerationRequest(auth, job, runtime, signal, resumeTaskId = '') {
  if (job.mode === 'video') {
    return runVideoGenerationRequest(auth, job, runtime, signal, resumeTaskId);
  }
  const resultUrls = [];
  const requestIds = [];
  const usages = [];
  const total = Math.max(1, Number(job.count || 1));
  let currentJob = job;
  const plan = runtime.plan || buildJobInvocationPlan(job, runtime);
  if (job.route === 'edits' && plan.payloadFormat === 'multipart') {
    currentJob = await updateJob(auth, job.id, {
      status: 'gateway',
      stage: 'gateway',
      completed: 0,
      total,
      lastClientRequestId: job.clientRequestId,
      endpoint: providerPublicEndpoint(plan.endpoint),
      invocationAdapter: plan.adapter,
      timing: {
        ...(currentJob.timing || {}),
        gatewayAt: Date.now()
      }
    }) || currentJob;
    const payload = await postMultipartToGateway(
      providerEndpointUrl(runtime.gatewayBaseUrl, plan.endpoint),
      runtime.apiKey,
      buildProviderMultipartForm(plan, runtime),
      job.clientRequestId,
      signal,
      runtime.fetch
    );
    const items = normalizeProviderImageItems(plan.adapter, payload);
    if (!items.length) {
      const error = new Error('IMAGES_EDITS_RETURNED_NO_IMAGES');
      error.payload = payload;
      throw error;
    }
    if (runtime.apiKeySource === 'platform' && items.length !== total) throw new PlatformProviderError('PLATFORM_RESULT_COUNT_MISMATCH', 502);
    requestIds.push(gatewayRequestId(payload));
    currentJob = await updateJob(auth, job.id, {
      status: 'saving',
      stage: 'saving',
      completed: 0,
      total,
      requestIds: requestIds.filter(Boolean),
      timing: {
        ...(currentJob.timing || {}),
        responseAt: Date.now(),
        savingAt: Date.now()
      }
    }) || currentJob;
    for (let index = 0; index < items.length; index += 1) {
      const stored = await persistGatewayImage(auth, job.id, items[index], resultUrls.length, job.outputFormat, runtime, signal);
      if (runtime.apiKeySource === 'platform' && !stored) throw new PlatformProviderError('IMAGE_ASSET_SAVE_FAILED', 502);
      if (runtime.apiKeySource === 'platform') standaloneAuthStore.billing.recordGenerationOutput(auth.user.id, job.id, stored);
      if (stored) resultUrls.push(stored);
      currentJob = await updateJob(auth, job.id, {
        status: 'image',
        stage: 'image',
        completed: Math.min(resultUrls.length, total),
        total,
        resultUrls,
        requestIds: requestIds.filter(Boolean),
        timing: {
          ...(currentJob.timing || {}),
          savedAt: Date.now()
        }
      }) || currentJob;
    }
    if (payload?.usage) usages.push(payload.usage);
    return { resultUrls, requestIds, usage: usages[0] || null, timing: currentJob.timing || null };
  }

  for (let index = 0; index < total; index += 1) {
    const clientRequestId = `${job.clientRequestId}-${index + 1}`;
    currentJob = await updateJob(auth, job.id, {
      status: 'gateway',
      stage: 'gateway',
      completed: resultUrls.length,
      total,
      lastClientRequestId: clientRequestId,
      endpoint: providerPublicEndpoint(plan.endpoint),
      invocationAdapter: plan.adapter,
      requestIds: requestIds.filter(Boolean),
      timing: {
        ...(currentJob.timing || {}),
        gatewayAt: Date.now()
      }
    }) || currentJob;
    const payload = await postJsonToGateway(
      providerEndpointUrl(runtime.gatewayBaseUrl, plan.endpoint),
      runtime.apiKey,
      plan.body,
      clientRequestId,
      signal,
      runtime.profile?.type,
      runtime.fetch
    );
    const items = normalizeProviderImageItems(plan.adapter, payload);
    if (runtime.apiKeySource === 'platform' && items.length !== 1) throw new PlatformProviderError('PLATFORM_RESULT_COUNT_MISMATCH', 502);
    if (!items.length) {
      const error = new Error('IMAGES_GENERATIONS_RETURNED_NO_IMAGES');
      error.payload = payload;
      throw error;
    }
    requestIds.push(gatewayRequestId(payload));
    currentJob = await updateJob(auth, job.id, {
      status: 'saving',
      stage: 'saving',
      completed: resultUrls.length,
      total,
      requestIds: requestIds.filter(Boolean),
      timing: {
        ...(currentJob.timing || {}),
        responseAt: Date.now(),
        savingAt: Date.now()
      }
    }) || currentJob;
    for (const item of items) {
      const stored = await persistGatewayImage(auth, job.id, item, resultUrls.length, job.outputFormat, runtime, signal);
      if (runtime.apiKeySource === 'platform' && !stored) throw new PlatformProviderError('IMAGE_ASSET_SAVE_FAILED', 502);
      if (runtime.apiKeySource === 'platform') standaloneAuthStore.billing.recordGenerationOutput(auth.user.id, job.id, stored);
      if (stored) resultUrls.push(stored);
    }
    if (payload?.usage) usages.push(payload.usage);
    currentJob = await updateJob(auth, job.id, {
      status: 'image',
      stage: 'image',
      completed: Math.min(resultUrls.length, total),
      total,
      resultUrls,
      requestIds: requestIds.filter(Boolean),
      timing: {
        ...(currentJob.timing || {}),
        savedAt: Date.now()
      }
    }) || currentJob;
  }
  return { resultUrls, requestIds, usage: usages.length === 1 ? usages[0] : usages.length ? usages : null, timing: currentJob.timing || null };
}

async function runGenerationJob(auth, jobId, runtime, resumeTaskId = '') {
  const existingJobs = await readJobs(auth);
  const existingJob = existingJobs.find((job) => job.id === jobId);
  const recovering = Boolean(resumeTaskId);
  if (!existingJob || (recovering
    ? existingJob.status !== 'upstream' || existingJob.upstreamTaskId !== resumeTaskId
    : existingJob.status !== 'queued')) return;

  const startedAt = Number(existingJob.timing?.startedAt) || Date.now();
  const controller = new AbortController();
  const key = jobRuntimeKey(auth, jobId);
  activeJobControllers.set(key, controller);
  const timer = setTimeout(() => controller.abort(new Error('JOB_TIMEOUT')), JOB_TIMEOUT_MS);
  try {
    const queuedAt = Number(existingJob.timing?.queuedAt) || Date.parse(existingJob.createdAt || '') || null;
    let job = await updateJob(auth, jobId, {
      ...(recovering && runtime.recoveredBilling ? { billing: runtime.recoveredBilling } : {}),
      status: recovering ? 'upstream' : 'dispatching',
      stage: recovering ? 'upstream' : 'dispatching',
      startedAt: new Date(startedAt).toISOString(),
      timing: {
        queuedAt,
        startedAt,
        completedAt: null,
        totalMs: null,
        ...(recovering ? { recoveryStartedAt: Date.now() } : {})
      }
    });
    if (!job) return;
    const result = await runGenerationRequest(auth, job, runtime, controller.signal, resumeTaskId);
    const completedAt = Date.now();
    const billing = chargeJobCredits(auth, job);
    const nextJob = await updateJob(auth, jobId, {
      status: 'succeeded',
      stage: 'succeeded',
      completedAt: new Date(completedAt).toISOString(),
      completed: result.resultUrls.length,
      total: Math.max(Number(job.count || 1), result.resultUrls.length),
      resultUrls: result.resultUrls,
      usage: result.usage,
      requestIds: result.requestIds.filter(Boolean),
      billing,
      timing: {
        ...(result.timing || {}),
        queuedAt: result.timing?.queuedAt || Number(existingJob.timing?.queuedAt) || Date.parse(existingJob.createdAt || '') || null,
        startedAt,
        completedAt,
        totalMs: completedAt - startedAt
      },
      error: null
    });
    if (nextJob) await writeHistoryRecordForJob(auth, nextJob);
  } catch (error) {
    const completedAt = Date.now();
    const reason = String(controller.signal.reason?.message || '');
    const timedOut = controller.signal.aborted && reason.includes('JOB_TIMEOUT');
    const canceled = controller.signal.aborted && reason.includes('JOB_CANCELED');
    const requestId = error?.requestId || gatewayRequestId(error?.payload || {});
    const failedJob = (await readJobs(auth)).find((item) => item.id === jobId);
    const dispatchFailed = !timedOut
      && !canceled
      && !error?.status
      && !requestId
      && (
        error?.name === 'TypeError'
        || /fetch failed|network|econn|enotfound|etimedout|eai_again/i.test(String(error?.message || ''))
      );
    const failedStatus = timedOut || canceled || dispatchFailed ? 'unknown' : 'failed';
    let billing = failedJob?.billing || null;
    if (failedStatus === 'unknown' && billing) {
      billing = markJobBillingUnknown(
        auth,
        failedJob,
        timedOut ? 'job_timeout' : canceled ? 'canceled_after_dispatch' : 'dispatch_result_unknown'
      );
    } else if (failedStatus !== 'unknown') {
      billing = refundJobCredits(auth, failedJob, failedStatus);
    }
    await updateJob(auth, jobId, {
      status: failedStatus,
      stage: failedStatus,
      completedAt: new Date(completedAt).toISOString(),
      timing: {
        ...(failedJob?.timing || {}),
        startedAt,
        completedAt,
        totalMs: completedAt - startedAt
      },
      billing,
      error: {
        code: timedOut ? 'JOB_TIMEOUT' : canceled ? 'JOB_CANCELED_UPSTREAM_UNKNOWN' : dispatchFailed ? 'GATEWAY_DISPATCH_FAILED' : (error?.status ? `HTTP_${error.status}` : 'GENERATION_JOB_FAILED'),
        status: error?.status || null,
        requestId,
        message: timedOut
          ? 'The server stopped waiting for this generation job. The upstream request may still finish or bill.'
          : canceled
            ? 'The running job was canceled locally, but the upstream may still finish or bill. Billing requires reconciliation.'
            : dispatchFailed
              ? gatewayDispatchErrorMessage(error)
              : redactPlatformValue(gatewayErrorMessage(error), runtime.apiKey)
      }
    });
  } finally {
    clearTimeout(timer);
    activeJobControllers.delete(key);
  }
}

function enqueueGenerationJob(auth, job, runtime, resumeTaskId = '') {
  const queue = jobQueues.get(auth.userKey) || { running: 0, draining: false, items: [] };
  if (queue.items.some((item) => item.jobId === job.id) || activeJobControllers.has(jobRuntimeKey(auth, job.id))) return;
  queue.items.push({ auth, jobId: job.id, runtime, resumeTaskId });
  jobQueues.set(auth.userKey, queue);
  setTimeout(() => drainGenerationQueue(auth.userKey), 0);
}

async function recoverPersistedVideoJobs(auth, jobs) {
  if (AUTH_MODE !== 'standalone') return;
  for (const job of jobs) {
    const taskId = job.mode === 'video' && job.status === 'upstream'
      ? text(job.upstreamTaskId || job.requestIds?.[0], 180)
      : '';
    if (!taskId || jobIsActiveInMemory(auth, job.id)) continue;
    let recoveredBilling;
    try {
      const charge = standaloneAuthStore.billing.getGenerationCharge(auth.user.id, job.id);
      if (charge?.metadata.source === 'platform' || job.apiKeySource === 'platform') {
        if (!charge || charge.refunded || charge.metadata.source !== 'platform'
            || job.apiKeySource !== 'platform' || charge.metadata.settlement === 'settled'
            || charge.metadata.platformProviderId !== job.platformProviderId || charge.metadata.model !== job.model
            || charge.metadata.upstreamTaskId !== taskId) continue;
        recoveredBilling = {
          amount: charge.amount, unit: charge.metadata.unit, quantity: charge.metadata.quantity,
          source: 'platform', platformProviderId: job.platformProviderId,
          status: charge.amount ? 'reserved' : 'disabled',
          chargeReference: jobBillingReference(job.id), refundReference: jobRefundReference(job.id)
        };
      }
      const runtime = buildJobRuntime({ request: job }, auth);
      if (recoveredBilling && runtime.connectionFingerprint !== charge.metadata.connectionFingerprint) {
        throw new PlatformProviderError('PLATFORM_PROVIDER_CONNECTION_CHANGED', 409);
      }
      runtime.recoveredBilling = recoveredBilling;
      runtime.plan = buildJobInvocationPlan(job, runtime);
      enqueueGenerationJob(auth, job, runtime, taskId);
    } catch (error) {
      if (recoveredBilling) {
        const reason = text(error?.code || 'PLATFORM_RECOVERY_UNAVAILABLE', 120);
        const updated = await updateJob(auth, job.id, {
          status: 'unknown', stage: 'unknown',
          billing: markJobBillingUnknown(auth, { ...job, billing: recoveredBilling }, reason),
          error: { code: 'PLATFORM_RECOVERY_BLOCKED', reason,
            message: 'The paid upstream task could not be resumed with its original provider configuration. Reconcile its result and reserved credits.' }
        });
        if (updated) Object.assign(job, updated);
      }
    }
  }
}

async function drainGenerationQueue(userKey) {
  const queue = jobQueues.get(userKey);
  if (!queue || queue.draining) return;
  queue.draining = true;
  while (queue.items.length && (!JOB_CONCURRENCY || queue.running < JOB_CONCURRENCY)) {
    const item = queue.items.shift();
    queue.running += 1;
    runGenerationJob(item.auth, item.jobId, item.runtime, item.resumeTaskId)
      .catch(() => {})
      .finally(() => {
        queue.running = Math.max(0, queue.running - 1);
        setTimeout(() => drainGenerationQueue(userKey), 0);
      });
  }
  queue.draining = false;
}

async function preserveLegacySharedAssets(auth, recordIds) {
  const ids = new Set(recordIds);
  const items = await readCommunityPrompts(auth);
  let changed = false;
  for (const item of items) {
    const match = String(item.image || '').match(/^\/studio-api\/(?:history|generation-jobs)\/([A-Za-z0-9_-]{8,160})\/assets\//);
    if (!match || !ids.has(match[1]) || match[1] === item.id) continue;
    // Legacy metadata allowed punctuation that is not a valid asset directory.
    // A separate safe asset id preserves the existing inspiration id.
    const assetId = /^[A-Za-z0-9_-]{8,160}$/.test(item.id) ? item.id : `share-${randomUUID()}`;
    item.image = await storeSharedResultUrl(auth, assetId, item.image);
    changed = true;
  }
  if (changed) await writeCommunityPrompts(auth, items);
}

async function removeRecordAssets(auth, recordId) {
  const assetsRoot = path.resolve(auth.userDir, 'assets');
  const assetDir = path.resolve(assetsRoot, requireRecordId(recordId));
  const relative = path.relative(assetsRoot, assetDir);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    const error = new Error('RECORD_ID_INVALID');
    error.status = 400;
    throw error;
  }
  await fs.rm(assetDir, { recursive: true, force: true });
}

function parseRoute(req) {
  const url = new URL(req.url, 'http://localhost');
  const parts = url.pathname.split('/').filter(Boolean);
  return { url, parts };
}

function decodeRoutePart(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    const error = new Error('INVALID_PATH');
    error.status = 400;
    throw error;
  }
}

async function serveAsset(req, res, auth, parts) {
  const recordId = cleanRecordId(parts[2]);
  const fileName = parts[4] || '';
  if (!/^[0-9]{1,3}\.(png|jpg|webp|mp4|webm)$/.test(fileName)) {
    return sendJson(res, 404, { ok: false, error: 'ASSET_NOT_FOUND' });
  }

  const filePath = path.join(auth.userDir, 'assets', recordId, fileName);
  const relative = path.relative(path.join(auth.userDir, 'assets'), filePath);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    return sendJson(res, 404, { ok: false, error: 'ASSET_NOT_FOUND' });
  }

  const stat = await fs.stat(filePath).catch(() => null);
  if (!stat?.isFile()) return sendJson(res, 404, { ok: false, error: 'ASSET_NOT_FOUND' });

  const ext = path.extname(fileName).slice(1);
  const isVideo = ext === 'mp4' || ext === 'webm';
  const mime = ext === 'jpg' ? 'image/jpeg' : ext === 'webp' ? 'image/webp' : isVideo ? `video/${ext}` : 'image/png';
  const range = isVideo ? String(req.headers.range || '') : '';
  if (range) {
    const match = range.match(/^bytes=(\d*)-(\d*)$/);
    const suffix = match && !match[1] ? Number(match[2]) : null;
    const start = suffix !== null ? Math.max(0, stat.size - suffix) : Number(match?.[1]);
    const end = suffix !== null || !match?.[2] ? stat.size - 1 : Math.min(Number(match[2]), stat.size - 1);
    if (!match || (!match[1] && !match[2]) || (suffix !== null && (!Number.isSafeInteger(suffix) || suffix <= 0))
      || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || start >= stat.size) {
      res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
      res.end();
      return;
    }
    res.writeHead(206, {
      'Content-Type': mime,
      'Content-Length': end - start + 1,
      'Content-Range': `bytes ${start}-${end}/${stat.size}`,
      'Accept-Ranges': 'bytes',
      'Cache-Control': auth.publication ? 'private, no-store' : 'private, max-age=3600'
    });
    createReadStream(filePath, { start, end }).pipe(res);
    return;
  }
  res.writeHead(200, {
    'Content-Type': mime,
    'Content-Length': stat.size,
    ...(isVideo ? { 'Accept-Ranges': 'bytes' } : {}),
    'Cache-Control': auth.publication ? 'private, no-store' : 'private, max-age=3600'
  });
  createReadStream(filePath).pipe(res);
}

function assetEtag(stat) {
  return `"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
}

function normalizeEtag(value) {
  return String(value || '').trim().replace(/^W\//i, '').replace(/^"|"$/g, '');
}

function libraryAssetIsFresh(req, stat, etag) {
  const ifNoneMatch = String(req.headers['if-none-match'] || '').trim();
  if (ifNoneMatch) {
    return ifNoneMatch
      .split(',')
      .map(normalizeEtag)
      .some((value) => value === '*' || value === normalizeEtag(etag));
  }
  const ifModifiedSince = Date.parse(String(req.headers['if-modified-since'] || ''));
  if (!Number.isFinite(ifModifiedSince)) return false;
  return Math.floor(stat.mtimeMs / 1000) * 1000 <= ifModifiedSince;
}

async function serveLibraryAsset(req, res, auth, parts) {
  const rawAssetPath = decodeURIComponent(parts.slice(2).join('/'));
  const segments = safeLibraryAssetSegments(rawAssetPath);
  if (!segments) {
    return sendJson(res, 404, { ok: false, error: 'ASSET_NOT_FOUND' });
  }

  const filePath = resolveLibraryAssetPath(segments);
  if (!filePath) return sendJson(res, 404, { ok: false, error: 'ASSET_NOT_FOUND' });
  const stat = await fs.stat(filePath).catch(() => null);
  if (!stat?.isFile()) return sendJson(res, 404, { ok: false, error: 'ASSET_NOT_FOUND' });

  const ext = path.extname(filePath).slice(1).toLowerCase();
  const mime = ext === 'jpg' || ext === 'jpeg'
    ? 'image/jpeg'
    : ext === 'webp'
      ? 'image/webp'
      : ext === 'svg'
        ? 'image/svg+xml'
        : 'image/png';
  const etag = assetEtag(stat);
  const headers = {
    'Content-Type': mime,
    'Cache-Control': 'public, max-age=604800, stale-while-revalidate=604800',
    ETag: etag,
    'Last-Modified': stat.mtime.toUTCString(),
    'X-Content-Type-Options': 'nosniff',
    'X-Robots-Tag': 'noindex, nofollow, noarchive'
  };
  if (libraryAssetIsFresh(req, stat, etag)) {
    res.writeHead(304, headers);
    res.end();
    return;
  }
  res.writeHead(200, {
    ...headers,
    'Content-Length': stat.size
  });
  createReadStream(filePath).pipe(res);
}

function bootstrapAdminSecret() {
  return BOOTSTRAP_TOKEN;
}

function isBootstrapTokenRequiredForReq(req) {
  if (bootstrapAdminSecret() || hasNonLoopbackOrigin(ALLOWED_ORIGINS)) return true;
  if (!isLoopbackHostHeader(req.headers.host)) return true;
  const ip = clientIp(req);
  if (!ip || ip === 'unknown') return true;
  return !isLoopbackOrPrivateIp(ip);
}

async function handleStandaloneAuthRoute(req, res, parts, url) {
  if (!standaloneAuthStore) return sendJson(res, 404, { ok: false, error: 'NOT_FOUND' });

  if (req.method === 'GET' && parts.length === 3 && parts[2] === 'config') {
    const settings = standaloneAuthStore.getBillingSettings();
    const bootstrapNeeded = standaloneAuthStore.userCount() === 0;
    return sendJson(res, 200, {
      ok: true,
      bootstrap: {
        needed: bootstrapNeeded,
        tokenRequired: bootstrapNeeded && isBootstrapTokenRequiredForReq(req)
      },
      registration: {
        enabled: AUTH_REGISTRATION_MODE === 'open' && settings.registrationEnabled,
        bonusCredits: settings.creditsEnabled ? settings.registrationBonusCredits : 0,
        passwordMinLength: AUTH_PASSWORD_MIN_LENGTH
      },
      credits: {
        enabled: settings.creditsEnabled
      },
      recharge: {
        enabled: settings.creditsEnabled && settings.rechargeEnabled,
        creditCodeEnabled: settings.creditsEnabled && settings.creditCodeEnabled,
        shopUrl: settings.rechargeShopUrl
      },
      providerConnections: {
        enabled: settings.providerBindingEnabled && standaloneAuthStore.providerConnections.configured,
        providers: ['sub2api-compatible', 'newapi-compatible']
      }
    });
  }

  if (req.method === 'POST' && parts.length === 3 && parts[2] === 'bootstrap') {
    if (standaloneAuthStore.userCount() > 0) {
      return sendJson(res, 409, { ok: false, error: 'BOOTSTRAP_ALREADY_DONE' });
    }
    const body = await readJsonBody(req, Math.max(1024, Number(AUTH_LOGIN_MAX_BODY_BYTES) || 16 * 1024));
    const ipKey = clientIp(req);
    requireGlobalLoginCapacity();
    requireLoginBucket(standaloneLoginIpLimiter, ipKey);
    const releaseLoginWork = beginLoginWork();
    let result;
    try {
      if (isBootstrapTokenRequiredForReq(req)) {
        const expected = bootstrapAdminSecret();
        const provided = String(req.headers['x-studio-bootstrap-token'] || body.bootstrapToken || '').trim();
        const valid = Boolean(expected)
          && provided.length === expected.length
          && timingSafeEqual(Buffer.from(provided, 'utf8'), Buffer.from(expected, 'utf8'));
        if (!valid) {
          standaloneLoginIpLimiter.recordFailure(ipKey);
          return sendJson(res, 403, { ok: false, error: 'BOOTSTRAP_TOKEN_REQUIRED' });
        }
      }
      const user = standaloneAuthStore.bootstrapAdmin({
        email: body.email,
        username: body.username,
        password: body.password
      });
      result = await standaloneAuthStore.login({
        identifier: user.email,
        password: body.password,
        rateLimitKey: loginRateLimitKey(req, user.email)
      });
    } finally {
      releaseLoginWork();
    }
    standaloneAuthStore.secureDatabaseFiles();
    return sendJson(res, 201, { ok: true, ...result });
  }

  if (req.method === 'POST' && parts.length === 4 && parts[2] === 'password' && parts[3] === 'reset') {
    const body = await readJsonBody(req, Math.max(1024, Number(AUTH_LOGIN_MAX_BODY_BYTES) || 16 * 1024));
    const user = standaloneAuthStore.resetPassword({
      identifier: body.identifier,
      token: body.token,
      password: body.password
    });
    standaloneAuthStore.secureDatabaseFiles();
    return sendJson(res, 200, { ok: true, user });
  }

  if (req.method === 'POST' && parts.length === 3 && parts[2] === 'register') {
    const settings = standaloneAuthStore.getBillingSettings();
    if (AUTH_REGISTRATION_MODE !== 'open' || !settings.registrationEnabled) {
      return sendJson(res, 403, { ok: false, error: 'REGISTRATION_DISABLED' });
    }

    const body = await readJsonBody(req, Math.max(1024, Number(AUTH_LOGIN_MAX_BODY_BYTES) || 16 * 1024));
    const identifier = body.email || body.username;
    const ipKey = clientIp(req);
    const accountKey = String(identifier || '').trim().toLowerCase().slice(0, 254) || '<invalid>';
    requireGlobalLoginCapacity();
    requireLoginBucket(standaloneLoginIpLimiter, ipKey);
    requireLoginBucket(standaloneLoginAccountLimiter, accountKey);
    const releaseLoginWork = beginLoginWork();
    let result;
    try {
      const user = standaloneAuthStore.register({
        email: body.email,
        username: body.username,
        password: body.password
      });
      result = await standaloneAuthStore.login({
        identifier: user.email,
        password: body.password,
        rateLimitKey: loginRateLimitKey(req, user.email)
      });
    } finally {
      releaseLoginWork();
    }
    standaloneAuthStore.secureDatabaseFiles();
    return sendJson(res, 201, { ok: true, ...result });
  }

  if (req.method === 'POST' && parts.length === 3 && parts[2] === 'login') {
    const body = await readJsonBody(req, Math.max(1024, Number(AUTH_LOGIN_MAX_BODY_BYTES) || 16 * 1024));
    const identifier = body.identifier || body.email || body.username;
    const ipKey = clientIp(req);
    const accountKey = String(identifier || '').trim().toLowerCase().slice(0, 254) || '<invalid>';
    requireGlobalLoginCapacity();
    requireLoginBucket(standaloneLoginIpLimiter, ipKey);
    requireLoginBucket(standaloneLoginAccountLimiter, accountKey);
    const releaseLoginWork = beginLoginWork();
    let result;
    try {
      result = await standaloneAuthStore.login({
        identifier,
        password: body.password,
        rateLimitKey: loginRateLimitKey(req, identifier)
      });
    } catch (error) {
      if (['INVALID_CREDENTIALS', 'ACCOUNT_DISABLED'].includes(error?.code)) {
        standaloneLoginIpLimiter.recordFailure(ipKey);
        standaloneLoginAccountLimiter.recordFailure(accountKey);
      }
      throw error;
    } finally {
      releaseLoginWork();
    }
    standaloneLoginAccountLimiter.reset(accountKey);
    standaloneAuthStore.secureDatabaseFiles();
    return sendJson(res, 200, { ok: true, ...result });
  }

  const auth = await authenticate(req);
  if (req.method === 'GET' && parts.length === 3 && parts[2] === 'platform-models') {
    return sendJson(res, 200, { ok: true, ...standaloneAuthStore.platformProviders.catalog(standaloneAuthStore.getBillingSettings().creditsEnabled) });
  }
  if (req.method === 'POST' && parts.length === 3 && parts[2] === 'logout') {
    const result = standaloneAuthStore.logout(bearerToken(req));
    return sendJson(res, 200, { ok: true, ...result });
  }
  if (req.method === 'GET' && parts.length === 3 && parts[2] === 'me') {
    return sendJson(res, 200, {
      ok: true,
      user: standaloneAuthStore.getUserWithBilling(auth.user.id),
      session: auth.session
    });
  }

  if (req.method === 'GET' && parts.length === 3 && parts[2] === 'credits') {
    return sendJson(res, 200, { ok: true, credits: standaloneAuthStore.getCreditSummary(auth.user.id) });
  }
  if (req.method === 'GET' && parts.length === 4 && parts[2] === 'credits' && parts[3] === 'transactions') {
    const limit = Math.max(1, Math.min(200, Number(url.searchParams.get('limit') || 50)));
    return sendJson(res, 200, {
      ok: true,
      credits: standaloneAuthStore.getCreditSummary(auth.user.id),
      transactions: standaloneAuthStore.listCreditTransactions(auth.user.id, limit)
    });
  }
  if (req.method === 'POST' && parts.length === 4 && parts[2] === 'credits' && parts[3] === 'redeem') {
    const body = await readJsonBody(req);
    const result = standaloneAuthStore.redeemCreditCode({ userId: auth.user.id, code: body.code });
    return sendJson(res, 200, { ok: true, credits: result });
  }

  if (req.method === 'GET' && parts.length === 3 && parts[2] === 'provider-connections') {
    return sendJson(res, 200, { ok: true, connections: standaloneAuthStore.listProviderConnections(auth.user.id) });
  }
  if (req.method === 'POST' && parts.length === 3 && parts[2] === 'provider-connections') {
    const settings = standaloneAuthStore.getBillingSettings();
    if (!settings.providerBindingEnabled) return sendJson(res, 403, { ok: false, error: 'PROVIDER_BINDING_DISABLED' });
    const body = await readJsonBody(req, Math.max(1024, Number(AUTH_LOGIN_MAX_BODY_BYTES) || 16 * 1024));
    const connection = await standaloneAuthStore.bindProviderConnection({ ...body, userId: auth.user.id });
    standaloneAuthStore.secureDatabaseFiles();
    return sendJson(res, 201, { ok: true, connection });
  }
  if (req.method === 'DELETE' && parts.length === 4 && parts[2] === 'provider-connections') {
    const result = standaloneAuthStore.removeProviderConnection(auth.user.id, decodeRoutePart(parts[3]));
    standaloneAuthStore.secureDatabaseFiles();
    return sendJson(res, 200, { ok: true, ...result });
  }
  if (req.method === 'POST' && parts.length === 5 && parts[2] === 'provider-connections' && parts[4] === 'test') {
    const connection = await standaloneAuthStore.testProviderConnection(auth.user.id, decodeRoutePart(parts[3]));
    return sendJson(res, 200, { ok: true, connection });
  }

  if (parts[2] !== 'admin') {
    return sendJson(res, 404, { ok: false, error: 'NOT_FOUND' });
  }
  requireAdmin(auth);

  if (req.method === 'GET' && parts.length === 4 && parts[3] === 'system') {
    return sendJson(res, 200, { ok: true, system: {
      registrationMode: AUTH_REGISTRATION_MODE,
      passwordMinLength: AUTH_PASSWORD_MIN_LENGTH,
      sessionTtlMs: AUTH_SESSION_TTL_MS,
      providerSecretsConfigured: standaloneAuthStore.platformProviders.configured,
      allowPrivateProviderUrls: ALLOW_PRIVATE_PROVIDER_URLS,
      userProviderOnly: USER_PROVIDER_ONLY,
      jobConcurrency: JOB_CONCURRENCY,
      jobTimeoutMs: JOB_TIMEOUT_MS,
      maxImageBytes: MAX_IMAGE_BYTES,
      maxVideoBytes: MAX_VIDEO_BYTES,
      storage: 'sqlite'
    } });
  }
  if (parts[3] === 'providers') {
    const providers = standaloneAuthStore.platformProviders;
    if (req.method === 'GET' && parts.length === 4) return sendJson(res, 200, { ok: true, providers: providers.list() });
    if (req.method === 'POST' && (parts.length === 4 || parts.length === 5)) {
      const body = await readJsonBody(req, 1024 * 1024);
      const provider = providers.save(body, parts.length === 5 ? decodeRoutePart(parts[4]) : '');
      standaloneAuthStore.secureDatabaseFiles();
      return sendJson(res, parts.length === 4 ? 201 : 200, { ok: true, provider });
    }
    if (req.method === 'DELETE' && parts.length === 5) {
      const result = providers.remove(decodeRoutePart(parts[4]));
      standaloneAuthStore.secureDatabaseFiles();
      return sendJson(res, 200, { ok: true, ...result });
    }
    if (req.method === 'POST' && parts.length === 6 && parts[5] === 'models') {
      const provider = await providers.sync(decodeRoutePart(parts[4]));
      standaloneAuthStore.secureDatabaseFiles();
      return sendJson(res, 200, { ok: true, provider });
    }
    return sendJson(res, 405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
  }

  if (req.method === 'GET' && parts.length === 5 && parts[3] === 'update' && parts[4] === 'status') {
    return sendJson(res, 200, { ok: true, update: await readManualUpdateStatus() });
  }
  if (req.method === 'POST' && parts.length === 4 && parts[3] === 'update') {
    return sendJson(res, 202, { ok: true, update: await requestManualUpdate() });
  }

  if (req.method === 'GET' && parts.length === 5 && parts[3] === 'billing' && parts[4] === 'settings') {
    return sendJson(res, 200, { ok: true, settings: standaloneAuthStore.getBillingSettings() });
  }
  if (req.method === 'POST' && parts.length === 5 && parts[3] === 'billing' && parts[4] === 'settings') {
    const body = await readJsonBody(req);
    const settings = standaloneAuthStore.updateBillingSettings(body, auth.user.id);
    return sendJson(res, 200, { ok: true, settings });
  }
  if (req.method === 'GET' && parts.length === 5 && parts[3] === 'billing' && parts[4] === 'stats') {
    return sendJson(res, 200, { ok: true, stats: standaloneAuthStore.getBillingStats() });
  }

  if (req.method === 'GET' && parts.length === 5 && parts[3] === 'billing' && parts[4] === 'codes') {
    const limit = Math.max(1, Math.min(500, Number(url.searchParams.get('limit') || 200)));
    return sendJson(res, 200, { ok: true, codes: standaloneAuthStore.listCreditCodes(limit) });
  }
  if (req.method === 'POST' && parts.length === 5 && parts[3] === 'billing' && parts[4] === 'codes') {
    const body = await readJsonBody(req);
    const code = standaloneAuthStore.createCreditCode({ ...body, actorUserId: auth.user.id });
    return sendJson(res, 201, { ok: true, code });
  }
  if (req.method === 'POST' && parts.length === 7 && parts[3] === 'billing' && parts[4] === 'codes' && parts[6] === 'disable') {
    const code = standaloneAuthStore.disableCreditCode(decodeRoutePart(parts[5]));
    return sendJson(res, 200, { ok: true, code });
  }

  if (parts[3] !== 'users') {
    return sendJson(res, 404, { ok: false, error: 'NOT_FOUND' });
  }

  if (req.method === 'GET' && parts.length === 4) {
    const users = standaloneAuthStore.listUsersWithBilling();
    return sendJson(res, 200, { ok: true, users });
  }
  if (req.method === 'POST' && parts.length === 4) {
    const body = await readJsonBody(req);
    const role = String(body.role || 'user').trim().toLowerCase();
    if (!['admin', 'user'].includes(role)) {
      const error = new Error('INVALID_ROLE');
      error.status = 400;
      throw error;
    }
    const user = standaloneAuthStore.createUser({
      email: body.email,
      username: body.username,
      password: body.password,
      role
    });
    standaloneAuthStore.secureDatabaseFiles();
    return sendJson(res, 201, { ok: true, user });
  }
  if (req.method === 'POST' && parts.length === 6 && parts[5] === 'disable') {
    const user = standaloneAuthStore.disableUser(decodeRoutePart(parts[4]));
    return sendJson(res, 200, { ok: true, user });
  }
  if (req.method === 'POST' && parts.length === 6 && parts[5] === 'password-reset') {
    const result = standaloneAuthStore.createPasswordResetToken({
      userId: decodeRoutePart(parts[4]),
      actorUserId: auth.user.id
    });
    return sendJson(res, 200, { ok: true, ...result });
  }
  if (req.method === 'POST' && parts.length === 6 && parts[5] === 'credits') {
    const userId = decodeRoutePart(parts[4]);
    const body = await readJsonBody(req);
    const credits = standaloneAuthStore.adjustCredits({
      userId,
      amount: body.amount,
      reason: body.reason,
      referenceId: body.referenceId
    });
    return sendJson(res, 200, {
      ok: true,
      user: standaloneAuthStore.getUserWithBilling(userId),
      credits
    });
  }

  res.setHeader('Allow', 'GET, POST, OPTIONS');
  return sendJson(res, 405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
}

async function handler(req, res) {
  let releaseUserData;
  const corsAllowed = sendCors(req, res);
  if (req.method === 'OPTIONS') {
    res.writeHead(corsAllowed ? 204 : 403);
    res.end();
    return;
  }
  if (!corsAllowed) {
    return sendJson(res, 403, { ok: false, error: 'ORIGIN_NOT_ALLOWED' });
  }

  const { url, parts } = parseRoute(req);
  if (parts.join('/') === 'studio-api/health') {
    let creditsEnabled = false;
    try {
      const st = await fs.stat(DATA_DIR);
      if (!st.isDirectory()) {
        throw new Error('DATA_DIR_NOT_DIRECTORY');
      }
      if (standaloneAuthStore) {
        creditsEnabled = standaloneAuthStore.getBillingSettings().creditsEnabled;
      }
    } catch {
      return sendJson(res, 503, { ok: false, error: 'STORAGE_UNHEALTHY' });
    }
    return sendJson(res, 200, {
      ok: true,
      service: 'image-agent-studio-history',
      legacyService: 'ai-image-workbench-history',
      version: SERVICE_VERSION,
      authMode: AUTH_MODE,
      gatewayConfigured: AUTH_MODE === 'gateway' && gatewayAuth.config.configured,
      providerType: AUTH_MODE === 'standalone' ? providerProfile(PROVIDER_TYPE).type : '',
      providerConfigured: AUTH_MODE === 'standalone' ? (!USER_PROVIDER_ONLY && Boolean(PROVIDER_BASE_URL && PROVIDER_API_KEY)) : false,
      videoConfigured: AUTH_MODE === 'standalone' ? (!USER_PROVIDER_ONLY && Boolean(PROVIDER_BASE_URL && PROVIDER_API_KEY)) : false,
      providerMode: AUTH_MODE === 'standalone' && USER_PROVIDER_ONLY ? 'per-user' : 'server',
      userProviderOnly: USER_PROVIDER_ONLY,
      creditsEnabled,
      jobConcurrency: JOB_CONCURRENCY,
      startedAt: new Date(SERVICE_STARTED_AT).toISOString()
    });
  }

  if (parts[0] !== 'studio-api' || !['gateway', 'auth', 'history', 'session', 'generation-jobs', 'model-sync', 'prompt', 'library', 'library-assets', 'community-prompts', 'prompt-presets', 'video-inspirations', 'backup', 'agent'].includes(parts[1])) {
    return sendJson(res, 404, { ok: false, error: 'NOT_FOUND' });
  }

  try {
    const hasAuthHeader = Boolean(String(req.headers.authorization || '').trim());

    if (parts[1] === 'gateway') {
      if (AUTH_MODE !== 'gateway' || req.method !== 'GET') return sendJson(res, 404, { ok: false, error: 'NOT_FOUND' });
      if (parts.length === 3 && parts[2] === 'config') return sendJson(res, 200, { ok: true, ...gatewayAuth.config });
      const auth = await authenticate(req);
      if (parts.length === 4 && ['auth/me', 'user/profile'].includes(parts.slice(2).join('/'))) {
        return sendJson(res, 200, { code: 0, data: auth.user });
      }
      if (parts[2] === 'keys' && [3, 4].includes(parts.length)) {
        const token = bearerToken(req);
        const data = parts.length === 3
          ? await gatewayAuth.keys(token, auth.user.id)
          : await gatewayAuth.key(token, auth.user.id, parts[3]);
        return sendJson(res, 200, { code: 0, data });
      }
      return sendJson(res, 404, { ok: false, error: 'NOT_FOUND' });
    }

    if (parts[1] === 'auth') {
      if (req.method === 'POST' && parts.length === 3 && parts[2] === 'embedded') {
        return await handleEmbeddedAuthRoute(req, res, parts);
      }
      return await handleStandaloneAuthRoute(req, res, parts, url);
    }

    if (!hasAuthHeader && req.method === 'GET' && parts[0] === 'studio-api' && parts[1] === 'library' && parts.length === 2) {
      const { payload } = await readLibrary(null);
      return sendJson(res, 200, paginateLibraryPayload(payload, url));
    }

    if (!hasAuthHeader && req.method === 'GET' && parts[0] === 'studio-api' && parts.length === 3) {
      if (parts[1] === 'library') {
        const id = cleanLibraryId(decodeURIComponent(parts[2]));
        const { rawCases } = await readLibrary(null);
        const item = rawCases.find((caseItem) => String(caseItem.id) === id);
        if (!item) return sendJson(res, 404, { ok: false, error: 'LIBRARY_ITEM_NOT_FOUND' });
        return sendJson(res, 200, { ok: true, case: sanitizeLibraryDetail(item) });
      }
      if (parts[1] === 'prompt-presets') {
        const id = cleanLibraryId(decodeURIComponent(parts[2]));
        const item = PROMPT_PRESETS.find((preset) => preset.id === id);
        if (!item) return sendJson(res, 404, { ok: false, error: 'PROMPT_PRESET_NOT_FOUND' });
        return sendJson(res, 200, { ok: true, preset: sanitizePromptPresetDetail(item) });
      }
      if (parts[1] === 'video-inspirations') {
        const id = cleanLibraryId(decodeURIComponent(parts[2]));
        const item = VIDEO_INSPIRATIONS.find((inspiration) => inspiration.id === id);
        if (!item) return sendJson(res, 404, { ok: false, error: 'VIDEO_INSPIRATION_NOT_FOUND' });
        return sendJson(res, 200, { ok: true, inspiration: sanitizeVideoInspirationDetail(item) });
      }
    }

    if (req.method === 'GET' && parts[0] === 'studio-api' && parts[1] === 'library-assets') {
      return serveLibraryAsset(req, res, null, parts);
    }

    let auth;
    try {
      auth = await authenticate(req);
    } catch (authError) {
      const guestAuth = authenticateGuestBYOK(req, parts);
      if (!guestAuth) throw authError;
      auth = guestAuth;
    }
    const isGenerationJobStream = parts[1] === 'generation-jobs' && parts[2] === 'stream';
    // Lock the whole read/modify/write operation, including shared asset copies.
    // Generation runners take the same lock only when committing their history.
    // SSE stream must never hold userDataLocks across a long-lived connection.
    if (['history', 'session', 'community-prompts', 'backup', 'generation-jobs', 'library'].includes(parts[1]) && !isGenerationJobStream) {
      releaseUserData = await userDataLocks.acquire(auth.userKey);
      await recoverUserRestore(auth);
    }

    if (req.method === 'GET' && parts[0] === 'studio-api' && parts[1] === 'agent' && parts[2] === 'context' && parts.length === 3) {
      const requestedSessionId = text(url.searchParams.get('sessionId'), 120);
      const sessionSnapshot = requestedSessionId
        ? await readSession(auth, requestedSessionId)
        : await readSession(auth);
      const [jobs, records] = await Promise.all([readJobs(auth), readRecords(auth)]);
      return sendJson(res, 200, {
        ok: true,
        serviceVersion: SERVICE_VERSION,
        authMode: AUTH_MODE,
        readOnly: true,
        user: {
          id: auth.user?.id || '',
          email: auth.user?.email || '',
          name: auth.user?.name || ''
        },
        session: sessionSnapshot ? {
          sessionId: sessionSnapshot.sessionId || requestedSessionId || '',
          label: sessionSnapshot.label || '',
          prompt: text(sessionSnapshot.prompt, 4000),
          aspectRatio: sessionSnapshot.aspectRatio || '',
          size: sessionSnapshot.size || '',
          quality: sessionSnapshot.quality || '',
          resolutionTier: sessionSnapshot.resolutionTier || '',
          count: Number(sessionSnapshot.count || 1),
          selectedModel: sessionSnapshot.selectedModel || '',
          selectedCanvasId: sessionSnapshot.selectedCanvasId || '',
          updatedAt: sessionSnapshot.updatedAt || ''
        } : null,
        recentJobs: (Array.isArray(jobs) ? jobs : []).slice(0, 10).map((job) => ({
          id: job.id,
          sessionId: job.sessionId || '',
          status: job.status,
          stage: job.stage || job.status,
          mode: job.mode || 'image',
          model: job.model || '',
          prompt: text(job.prompt, 500),
          resultCount: Array.isArray(job.results) ? job.results.length : 0,
          createdAt: job.createdAt || '',
          updatedAt: job.updatedAt || ''
        })),
        recentHistory: (Array.isArray(records) ? records : []).slice(0, 10).map((rec) => ({
          id: rec.id,
          prompt: text(rec.prompt, 500),
          model: rec.model || '',
          aspect: rec.aspect || '',
          createdAt: rec.createdAt || '',
          assetCount: Array.isArray(rec.resultUrls) ? rec.resultUrls.length : 0
        })),
        endpoints: {
          agentContext: '/studio-api/agent/context',
          generationJobs: '/studio-api/generation-jobs',
          generationJobsStream: '/studio-api/generation-jobs/stream',
          reversePrompt: '/studio-api/prompt/reverse',
          critiquePrompt: '/studio-api/prompt/critique',
          library: '/studio-api/library'
        }
      });
    }

    if (req.method === 'GET' && parts[1] === 'community-prompts' && parts[3] === 'assets' && parts.length === 5) {
      const assetAuth = await publicPromptStore.assetAuth(auth, parts[2], parts[4]);
      if (!assetAuth) return sendJson(res, 404, { ok: false, error: 'ASSET_NOT_FOUND' });
      return serveAsset(req, res, assetAuth, ['studio-api', 'history', parts[2], 'assets', parts[4]]);
    }

    if (parts[1] === 'prompt') {
      return await handleStandalonePromptRoute(req, res, parts, auth);
    }

    if (req.method === 'POST' && parts[0] === 'studio-api' && parts[1] === 'model-sync' && parts.length === 2) {
      const body = await readJsonBody(req);
      if (AUTH_MODE === 'standalone' && body.apiKeySource === 'platform') {
        if (auth.isGuest) return sendJson(res, 401, { ok: false, error: 'AUTH_REQUIRED' });
        const catalog = standaloneAuthStore.platformProviders.catalog(standaloneAuthStore.getBillingSettings().creditsEnabled);
        const provider = catalog.providers.find((item) => item.id === body.platformProviderId);
        if (!provider) throw new PlatformProviderError('PLATFORM_PROVIDER_UNAVAILABLE', 403);
        return sendJson(res, 200, { ok: true, models: { data: provider.models } });
      }
      let apiKey;
      let gatewayBaseUrl;
      let profile;
      if (AUTH_MODE === 'standalone') {
        ({ apiKey, gatewayBaseUrl, profile } = standaloneProviderRuntime(body, auth.user.id, { isGuest: Boolean(auth.isGuest) }));
      } else {
        apiKey = text(body.apiKey, 4000);
        profile = gatewayRuntimeProfile(body.providerType || body.providerId);
        gatewayBaseUrl = AUTH_MODE === 'gateway' ? gatewayRuntimeBase(body.gatewayBaseUrl) : normalizeGatewayBaseUrl(body.gatewayBaseUrl || AI_GATEWAY_BASE_URL, profile.type);
      }
      if (!apiKey) return sendJson(res, 400, { ok: false, error: 'MODEL_SYNC_API_KEY_REQUIRED' });
      const models = await fetchGatewayModels(apiKey, gatewayBaseUrl, profile.type, req.signal);
      return sendJson(res, 200, { ok: true, models: annotateProviderModels(models, profile.type) });
    }

    if (req.method === 'GET' && parts[0] === 'studio-api' && parts[1] === 'backup' && parts.length === 2) {
      const backup = await buildUserBackup(auth, 'manual');
      const stamp = backup.createdAt.replace(/[:.]/g, '-');
      return sendDownloadJson(res, `image-agent-studio-backup-${stamp}.json`, backup);
    }

    if (req.method === 'POST' && parts[0] === 'studio-api' && parts[1] === 'backup' && parts[2] === 'restore' && parts.length === 3) {
      const body = await readJsonBody(req);
      const jobs = await readJobs(auth);
      const queue = jobQueues.get(auth.userKey);
      if (queue?.running || queue?.items?.length || jobs.some((job) => JOB_ACTIVE_STATUSES.has(job.status))) {
        return sendJson(res, 409, { ok: false, error: 'BACKUP_RESTORE_JOBS_ACTIVE' });
      }
      const result = await restoreUserBackup(auth, body);
      return sendJson(res, 200, result);
    }

    if (req.method === 'GET' && parts[0] === 'studio-api' && parts[1] === 'session' && parts.length === 2) {
      const sessionId = text(url.searchParams.get('sessionId'), 120);
      let session = await readSession(auth, sessionId);
      if (sessionId && !session) {
        const legacySession = await readSession(auth);
        session = legacySession?.sessionId === sessionId ? legacySession : null;
      }
      return sendJson(res, 200, { ok: true, session });
    }

    if (req.method === 'POST' && parts[0] === 'studio-api' && parts[1] === 'session' && parts.length === 2) {
      const body = await readJsonBody(req);
      const requestedSessionId = text(url.searchParams.get('sessionId'), 120);
      const session = await sanitizeSession(auth, { ...body, sessionId: body?.sessionId || requestedSessionId });
      const sessionId = text(session.sessionId || requestedSessionId, 120);
      await writeSession(auth, session, sessionId);
      return sendJson(res, 200, { ok: true, session });
    }

    if (req.method === 'DELETE' && parts[0] === 'studio-api' && parts[1] === 'session' && parts.length === 2) {
      const sessionId = text(url.searchParams.get('sessionId'), 120);
      await fs.rm(sessionPathForId(auth, sessionId), { force: true });
      await fs.rm(path.join(auth.userDir, 'assets', sessionAssetId(sessionId)), { recursive: true, force: true });
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === 'GET' && parts[0] === 'studio-api' && parts[1] === 'generation-jobs' && parts[2] === 'stream' && parts.length === 3) {
      const sessionId = text(url.searchParams.get('sessionId'), 120);
      const jobs = await readJobs(auth);
      const filtered = sessionId ? jobs.filter((job) => job.sessionId === sessionId) : jobs;
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no'
      });
      res.write(`event: snapshot\ndata: ${JSON.stringify({ ok: true, jobs: filtered.slice(0, 40) })}\n\n`);
      const listener = { res, sessionId };
      if (!jobStreamListeners.has(auth.userKey)) {
        jobStreamListeners.set(auth.userKey, new Set());
      }
      jobStreamListeners.get(auth.userKey).add(listener);
      const heartbeat = setInterval(() => {
        try {
          res.write(': keepalive\n\n');
        } catch {
          clearInterval(heartbeat);
          jobStreamListeners.get(auth.userKey)?.delete(listener);
        }
      }, 20000);
      heartbeat.unref?.();
      req.on('close', () => {
        clearInterval(heartbeat);
        const set = jobStreamListeners.get(auth.userKey);
        if (set) {
          set.delete(listener);
          if (!set.size) jobStreamListeners.delete(auth.userKey);
        }
      });
      return;
    }

    if (req.method === 'GET' && parts[0] === 'studio-api' && parts[1] === 'generation-jobs' && parts.length === 2) {
      const sessionId = text(url.searchParams.get('sessionId'), 120);
      const requestedLimit = Math.max(1, Number(url.searchParams.get('limit') || 40));
      const jobs = await readJobs(auth);
      await recoverPersistedVideoJobs(auth, jobs);
      const filtered = sessionId ? jobs.filter((job) => job.sessionId === sessionId) : jobs;
      return sendJson(res, 200, { ok: true, jobs: truncateNodeJobsPreservingProtected(filtered, requestedLimit, JOB_ACTIVE_STATUSES) });
    }

    if (req.method === 'POST' && parts[0] === 'studio-api' && parts[1] === 'generation-jobs' && parts.length === 2) {
      const body = await readJsonBody(req);
      const job = buildJobRecord(body);
      const result = await withUserJobLock(auth, async () => {
        const jobs = await readJobsUnlocked(auth);
        const existingById = jobs.find((item) => item.id === job.id);
        if (existingById) return { job: existingById, duplicate: true };

        const runtime = buildJobRuntime(body, auth, job);
        if (AUTH_MODE === 'gateway') job.providerFamily = runtime.profile.type;
        if (AUTH_MODE === 'standalone') {
          job.apiKeySource = runtime.apiKeySource;
          job.platformProviderId = runtime.platformProviderId || '';
          if (runtime.apiKeySource === 'platform') {
            job.providerId = runtime.profile.type;
            job.providerFamily = runtime.profile.type;
            job.providerLabel = runtime.providerLabel;
          }
        }
        if (job.route === 'edits' && !runtime.images.length) {
          const error = new Error('REFERENCE_IMAGE_REQUIRED');
          error.status = 400;
          throw error;
        }
        runtime.plan = buildJobInvocationPlan(job, runtime);
        job.fingerprint = serverJobFingerprint(job, runtime, body.request || body);
        job.endpoint = providerPublicEndpoint(runtime.plan.endpoint);
        job.invocationAdapter = runtime.plan.adapter;
        if (job.fingerprint) {
          const existing = jobs.find((item) => (
            item.fingerprint === job.fingerprint
            && item.sessionId === job.sessionId
            && JOB_ACTIVE_STATUSES.has(item.status)
          ));
          if (existing) return { job: existing, duplicate: true };
        }
        job.billing = reserveJobCredits(auth, job, runtime);
        try {
          await writeJobsUnlocked(auth, [job, ...jobs.filter((item) => item.id !== job.id)]);
        } catch (error) {
          if (job.billing) refundJobCredits(auth, job, 'enqueue_failed');
          throw error;
        }
        return { job, runtime, duplicate: false };
      });
      if (result.duplicate) return sendJson(res, 202, { ok: true, job: result.job, duplicate: true });
      emitJobStreamEvent(auth.userKey, 'job', result.job);
      try {
        enqueueGenerationJob(auth, result.job, result.runtime);
      } catch (error) {
        if (result.job.billing) {
          const billing = refundJobCredits(auth, result.job, 'enqueue_failed');
          await updateJob(auth, result.job.id, { billing });
        }
        throw error;
      }
      return sendJson(res, 202, { ok: true, job: result.job });
    }

    if (req.method === 'GET' && parts[0] === 'studio-api' && parts[1] === 'generation-jobs' && parts.length === 3) {
      const jobId = cleanJobId(parts[2]);
      const jobs = await readJobs(auth);
      const job = jobs.find((item) => item.id === jobId);
      if (!job) return sendJson(res, 404, { ok: false, error: 'GENERATION_JOB_NOT_FOUND' });
      await recoverPersistedVideoJobs(auth, [job]);
      return sendJson(res, 200, { ok: true, job });
    }

    if (req.method === 'DELETE' && parts[0] === 'studio-api' && parts[1] === 'generation-jobs' && parts.length === 3) {
      const jobId = cleanJobId(parts[2]);
      const jobs = await readJobs(auth);
      const currentJob = jobs.find((item) => item.id === jobId);
      if (!currentJob) return sendJson(res, 404, { ok: false, error: 'GENERATION_JOB_NOT_FOUND' });
      if (!JOB_ACTIVE_STATUSES.has(currentJob.status)) {
        return sendJson(res, 200, { ok: true, job: currentJob });
      }
      const key = jobRuntimeKey(auth, jobId);
      const controller = activeJobControllers.get(key);
      const queue = jobQueues.get(auth.userKey);
      const queued = Boolean(queue?.items?.some((item) => item.jobId === jobId));
      if (queue?.items?.length) {
        queue.items = queue.items.filter((item) => item.jobId !== jobId);
      }
      if (controller) controller.abort(new Error('JOB_CANCELED'));
      const upstreamMayHaveAccepted = Boolean(controller) || !queued;
      const status = upstreamMayHaveAccepted ? 'unknown' : 'canceled';
      const billing = upstreamMayHaveAccepted
        ? markJobBillingUnknown(auth, currentJob, 'canceled_after_dispatch')
        : refundJobCredits(auth, currentJob, 'canceled_before_dispatch');
      const job = await updateJob(auth, jobId, {
        status,
        stage: status,
        completedAt: new Date().toISOString(),
        billing,
        error: {
          code: upstreamMayHaveAccepted ? 'JOB_CANCELED_UPSTREAM_UNKNOWN' : 'JOB_CANCELED',
          message: upstreamMayHaveAccepted
            ? 'The job was canceled locally after dispatch. The upstream result and billing require reconciliation.'
            : 'The queued job was canceled before dispatch.'
        }
      });
      return sendJson(res, 200, { ok: true, job });
    }

    if (req.method === 'GET' && parts[0] === 'studio-api' && parts[1] === 'library' && parts.length === 2) {
      const { payload } = await readLibrary(auth);
      return sendJson(res, 200, paginateLibraryPayload(payload, url));
    }

    if (req.method === 'GET' && parts[0] === 'studio-api' && parts[1] === 'library' && parts.length === 3) {
      const id = cleanLibraryId(decodeURIComponent(parts[2]));
      const { rawCases } = await readLibrary(auth);
      const item = rawCases.find((caseItem) => String(caseItem.id) === id);
      if (!item) return sendJson(res, 404, { ok: false, error: 'LIBRARY_ITEM_NOT_FOUND' });
      return sendJson(res, 200, { ok: true, case: sanitizeLibraryDetail(item) });
    }

    if (req.method === 'GET' && parts[0] === 'studio-api' && parts[1] === 'community-prompts' && parts.length === 2) {
      const items = await readVisibleCommunityPrompts(auth);
      return sendJson(res, 200, { ok: true, items });
    }

    if (req.method === 'POST' && parts[0] === 'studio-api' && parts[1] === 'community-prompts' && parts.length === 2) {
      const body = await readJsonBody(req);
      if (body.visibility === 'public' && body.publicationConfirmed !== true) {
        return sendJson(res, 400, { ok: false, error: 'PUBLICATION_CONFIRMATION_REQUIRED' });
      }
      const prompt = promptText(body.prompt);
      if (!prompt) return sendJson(res, 400, { ok: false, error: 'PROMPT_REQUIRED' });
      const now = new Date().toISOString();
      const id = `share-${randomUUID()}`;
      const image = await storeSharedResultUrl(auth, id, body.image);
      const item = sanitizeCommunityPrompt({
        id,
        title: body.title,
        prompt,
        generationPrompt: body.generationPrompt || body.generation?.generationPrompt || prompt,
        promptPreview: body.promptPreview || prompt,
        category: body.category || 'Community Prompts',
        note: body.note,
        image,
        imageAlt: body.imageAlt,
        generation: body.generation,
        tags: body.tags,
        visibility: body.visibility === 'public' ? 'public' : 'private',
        createdAt: now,
        updatedAt: now,
        sourceName: 'User shared'
      });
      if (body.visibility === 'public') {
        try {
          const published = await publicPromptStore.publish(auth, item);
          return sendJson(res, 200, { ok: true, item: published });
        } finally {
          // Publication owns an independent global copy, not this staging asset.
          await fs.rm(path.join(auth.userDir, 'assets', id), { recursive: true, force: true }).catch(() => {});
        }
      }
      const items = await readCommunityPrompts(auth);
      const nextItems = await writeCommunityPrompts(auth, [item, ...items.filter((entry) => entry.id !== item.id)]);
      return sendJson(res, 200, { ok: true, item: nextItems[0] });
    }

    if (req.method === 'DELETE' && parts[1] === 'community-prompts' && parts.length === 3) {
      await publicPromptStore.withdraw(auth, cleanLibraryId(decodeURIComponent(parts[2])));
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === 'POST' && parts[0] === 'studio-api' && parts[1] === 'community-prompts' && parts.length === 4 && parts[3] === 'reaction') {
      const id = cleanLibraryId(decodeURIComponent(parts[2]));
      const body = await readJsonBody(req);
      const action = text(body.action, 20);
      if (/^share-[a-f0-9-]{36}$/.test(parts[2])) {
        const published = await publicPromptStore.react(auth, id, action);
        if (published) return sendJson(res, 200, { ok: true, item: published });
      }
      const items = await readCommunityPrompts(auth);
      const index = items.findIndex((item) => String(item.id) === id);
      if (index < 0) return sendJson(res, 404, { ok: false, error: 'COMMUNITY_PROMPT_NOT_FOUND' });
      const item = { ...items[index] };
      const reactions = { ...(item.reactions || {}) };
      if (action === 'up' || action === 'down') {
        const previous = item.userReaction;
        if (previous && reactions[previous] > 0) reactions[previous] -= 1;
        item.userReaction = previous === action ? '' : action;
        if (item.userReaction) reactions[item.userReaction] = Math.max(0, Number(reactions[item.userReaction] || 0)) + 1;
      } else if (action === 'copy') {
        item.copied = Math.max(0, Number(item.copied || 0)) + 1;
      } else if (action === 'share') {
        item.shared = Math.max(0, Number(item.shared || 0)) + 1;
      } else {
        return sendJson(res, 400, { ok: false, error: 'ACTION_NOT_SUPPORTED' });
      }
      item.reactions = reactions;
      item.updatedAt = new Date().toISOString();
      items[index] = item;
      await writeCommunityPrompts(auth, items);
      return sendJson(res, 200, { ok: true, item: sanitizeCommunityPrompt(item) });
    }

    if (req.method === 'GET' && parts[0] === 'studio-api' && parts[1] === 'prompt-presets' && parts.length === 3) {
      const id = cleanLibraryId(decodeURIComponent(parts[2]));
      const item = PROMPT_PRESETS.find((preset) => preset.id === id);
      if (!item) return sendJson(res, 404, { ok: false, error: 'PROMPT_PRESET_NOT_FOUND' });
      return sendJson(res, 200, { ok: true, preset: sanitizePromptPresetDetail(item) });
    }

    if (req.method === 'GET' && parts[0] === 'studio-api' && parts[1] === 'video-inspirations' && parts.length === 3) {
      const id = cleanLibraryId(decodeURIComponent(parts[2]));
      const item = VIDEO_INSPIRATIONS.find((inspiration) => inspiration.id === id);
      if (!item) return sendJson(res, 404, { ok: false, error: 'VIDEO_INSPIRATION_NOT_FOUND' });
      return sendJson(res, 200, { ok: true, inspiration: sanitizeVideoInspirationDetail(item) });
    }

    if (req.method === 'GET' && parts[0] === 'studio-api' && parts[1] === 'library-assets') {
      return serveLibraryAsset(req, res, auth, parts);
    }

    if (auth.isGuest) {
      if (req.method === 'GET' && parts.length === 5 && parts[3] === 'assets') {
        return serveAsset(req, res, auth, parts);
      }
      return sendJson(res, 401, { ok: false, error: 'AUTH_REQUIRED' });
    }

    if (req.method === 'GET' && parts.length === 2) {
      const records = await readRecords(auth);
      const limit = Math.max(1, Math.min(HISTORY_LIMIT, Number(url.searchParams.get('limit') || 30)));
      const offset = Math.max(0, Number(url.searchParams.get('offset') || 0));
      const page = records.slice(offset, offset + limit);
      const nextOffset = offset + page.length < records.length ? offset + page.length : null;
      return sendJson(res, 200, { ok: true, records: page, total: records.length, nextOffset });
    }

    if (req.method === 'POST' && parts.length === 2) {
      const body = await readJsonBody(req);
      const record = await sanitizeRecord(auth, body);
      const records = await readRecords(auth);
      const nextRecords = [record, ...records.filter((item) => item.id !== record.id)].slice(0, HISTORY_LIMIT);
      await writeRecords(auth, nextRecords);
      return sendJson(res, 200, { ok: true, record });
    }

    if (req.method === 'DELETE' && parts.length === 2) {
      const records = await readRecords(auth);
      await preserveLegacySharedAssets(auth, records.map((record) => record.id));
      await Promise.all(records.map((record) => removeRecordAssets(auth, record.id)));
      await writeRecords(auth, []);
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === 'DELETE' && parts.length === 3) {
      const recordId = cleanRecordId(parts[2]);
      const records = await readRecords(auth);
      await preserveLegacySharedAssets(auth, [recordId]);
      await removeRecordAssets(auth, recordId);
      await writeRecords(auth, records.filter((item) => item.id !== recordId));
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === 'GET' && parts.length === 5 && parts[3] === 'assets') {
      return serveAsset(req, res, auth, parts);
    }

    res.setHeader('Allow', 'GET, POST, DELETE, OPTIONS');
    return sendJson(res, 405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
  } catch (error) {
    const status = error.status || 500;
    if (error.retryAfterMs) {
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil(error.retryAfterMs / 1000))));
    }
    const message = status >= 500 && status !== 502 && status !== 503
      ? 'STUDIO_HISTORY_FAILED'
      : redactProviderSecret(error.code || error.message);
    if (status >= 500) {
      console.warn('Studio history service failed', {
        message: redactProviderSecret(String(error?.code || error?.message || 'unknown').slice(0, 240))
      });
    }
    return sendJson(res, status, {
      ok: false,
      error: message,
      ...(status < 500 && error.details && typeof error.details === 'object'
        ? { details: redactProviderValue(error.details) }
        : {})
    });
  } finally {
    releaseUserData?.();
  }
}

const server = http.createServer((req, res) => {
  handler(req, res).catch((error) => {
    console.warn('Unhandled studio history error', {
      message: redactProviderSecret(String(error?.message || 'unknown').slice(0, 240))
    });
    sendJson(res, 500, { ok: false, error: 'STUDIO_HISTORY_FAILED' });
  });
});

server.listen(PORT, HOST, () => {
  console.log(`image-agent-studio history service listening on http://${HOST}:${server.address().port}/studio-api`);
  console.log(`Data directory: ${DATA_DIR}`);
  console.log(`Auth mode: ${AUTH_MODE}`);
  if (AUTH_MODE === 'standalone') {
    console.log(`Registration mode: ${AUTH_REGISTRATION_MODE}`);
    const effectiveProviderMode = AUTH_MODE === 'standalone' && USER_PROVIDER_ONLY ? 'per-user' : 'server';
    console.log(`Provider mode: ${effectiveProviderMode}`);
    console.log(`Server-managed provider configured: ${effectiveProviderMode === 'server' && Boolean(PROVIDER_BASE_URL && PROVIDER_API_KEY)}`);
    console.log(`Provider type: ${providerProfile(PROVIDER_TYPE).type}`);
  } else {
    console.log(`AI gateway base URL: ${AI_GATEWAY_BASE_URL}`);
  }
});
