export const QUICK_PROVIDER_PRESETS = Object.freeze([
  Object.freeze({
    id: 'openai',
    labelKey: 'presets.openai',
    fallbackLabel: 'OpenAI 官方',
    providerId: 'official-openai',
    defaultName: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    imageGenerationModel: 'gpt-image-2',
    imageEditModel: 'gpt-image-2',
    requiresCustomEndpoint: false
  }),
  Object.freeze({
    id: 'gemini',
    labelKey: 'presets.gemini',
    fallbackLabel: 'Google Gemini',
    providerId: 'gemini-compatible',
    defaultName: 'Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com',
    imageGenerationModel: 'gemini-3.1-flash-image',
    imageEditModel: 'gemini-3.1-flash-image',
    requiresCustomEndpoint: false
  }),
  Object.freeze({
    id: 'xai',
    labelKey: 'presets.xai',
    fallbackLabel: 'xAI Grok',
    providerId: 'xai-compatible',
    defaultName: 'xAI Grok',
    baseUrl: 'https://api.x.ai/v1',
    imageGenerationModel: 'grok-imagine-image',
    imageEditModel: 'grok-imagine-image',
    requiresCustomEndpoint: false
  }),
  Object.freeze({
    id: 'openrouter',
    labelKey: 'presets.openrouter',
    fallbackLabel: 'OpenRouter',
    providerId: 'openai-compatible',
    defaultName: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    imageGenerationModel: 'google/gemini-2.5-flash-image-preview',
    imageEditModel: 'google/gemini-2.5-flash-image-preview',
    requiresCustomEndpoint: false
  }),
  Object.freeze({
    id: 'newapi',
    labelKey: 'presets.newapi',
    fallbackLabel: 'NewAPI / 聚合站',
    providerId: 'newapi-compatible',
    defaultName: 'NewAPI',
    baseUrl: '',
    imageGenerationModel: 'gpt-image-2',
    imageEditModel: 'gpt-image-2',
    requiresCustomEndpoint: true
  }),
  Object.freeze({
    id: 'sub2api',
    labelKey: 'presets.sub2api',
    fallbackLabel: 'Sub2API',
    providerId: 'sub2api-compatible',
    defaultName: 'Sub2API',
    baseUrl: '',
    imageGenerationModel: 'gpt-image-2',
    imageEditModel: 'gpt-image-2',
    requiresCustomEndpoint: true
  }),
  Object.freeze({
    id: 'custom',
    labelKey: 'presets.custom',
    fallbackLabel: '自定义兼容接口',
    providerId: 'openai-compatible',
    defaultName: 'Custom API',
    baseUrl: '',
    imageGenerationModel: 'gpt-image-2',
    imageEditModel: 'gpt-image-2',
    requiresCustomEndpoint: true
  })
]);

export const STARTER_PROMPT_PRESETS = Object.freeze([
  Object.freeze({
    id: 'product',
    titleKey: 'presets.starterProductTitle',
    fallbackTitle: '极简产品静物',
    promptKey: 'presets.starterProductPrompt',
    fallbackPrompt: '磨砂陶瓷香薰瓶置于浅灰石材桌面，清晨窗边柔和侧光，自然投影，干净留白构图，高质感商业静物摄影'
  }),
  Object.freeze({
    id: 'street',
    titleKey: 'presets.starterStreetTitle',
    fallbackTitle: '雨夜电影街景',
    promptKey: 'presets.starterStreetPrompt',
    fallbackPrompt: '雨后的城市巷口夜景，湿润柏油路面反射暖色店招与青色霓虹，35mm 电影胶片质感，景深柔和，16:9'
  }),
  Object.freeze({
    id: 'watercolor',
    titleKey: 'presets.starterWatercolorTitle',
    fallbackTitle: '温柔水彩插画',
    promptKey: 'presets.starterWatercolorPrompt',
    fallbackPrompt: '阳光洒满的玻璃花房与橘猫，水彩手绘绘本风格，细腻纸张纹理，柔和鼠尾草绿与奶油白色调，温暖治愈'
  })
]);

export const VIDEO_STARTER_PRESETS = Object.freeze([
  Object.freeze({
    id: 'video-rain-street',
    titleKey: 'single.videoStarterRainTitle',
    fallbackTitle: '雨夜航拍街景',
    promptKey: 'single.videoStarterRainPrompt',
    fallbackPrompt: '电影级航拍慢推镜头，雨夜霓虹都市街道，湿润沥青路面反射暖橙与青蓝灯光，行人打伞穿行，浅景深 35mm 胶片质感，画面平稳流畅。'
  }),
  Object.freeze({
    id: 'video-macro-drop',
    titleKey: 'single.videoStarterMacroTitle',
    fallbackTitle: '微距水珠慢镜',
    promptKey: 'single.videoStarterMacroPrompt',
    fallbackPrompt: '超高速微距慢动作，清晨阳光透过绿叶，一滴晶莹水珠从叶尖滑落并溅起细密水花，柔和焦外光斑，自然光学质感。'
  }),
  Object.freeze({
    id: 'video-sunset-road',
    titleKey: 'single.videoStarterRoadTitle',
    fallbackTitle: '日落公路跟拍',
    promptKey: 'single.videoStarterRoadPrompt',
    fallbackPrompt: '低角度平滑跟拍镜头，海岸公路金色日落时分，复古敞篷车沿悬崖弯道匀速驶过，海面波光粼粼，宽银幕电影调色。'
  })
]);
