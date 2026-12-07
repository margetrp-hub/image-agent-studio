export const APPEARANCE_BUNDLES = Object.freeze([
  {
    id: 'ios-liquid-glass',
    design: 'ios',
    palette: 'ios',
    mode: 'light',
    labelKey: 'appearance.bundleIosLight',
    fallbackLabel: 'Glisse · 浅色玻璃',
    badge: 'iOS 27',
    swatches: ['#e8f0fc', '#007aff'],
    glass: true
  },
  {
    id: 'ios-liquid-dark',
    design: 'ios',
    palette: 'ios',
    mode: 'dark',
    labelKey: 'appearance.bundleIosDark',
    fallbackLabel: 'Glisse · 深空夜幕',
    badge: 'Night',
    swatches: ['#090b10', '#0a84ff'],
    glass: true
  },
  {
    id: 'liquid-black-gold',
    design: 'ios',
    palette: 'black-gold',
    mode: 'dark',
    labelKey: 'appearance.bundleBlackGold',
    fallbackLabel: '黑金流光玻璃',
    badge: '24K',
    swatches: ['#0b0a08', '#d4af37'],
    glass: true
  },
  {
    id: 'glass-jade',
    design: 'glass',
    palette: 'jade',
    mode: 'light',
    labelKey: 'appearance.bundleJadeGlass',
    fallbackLabel: '流璃 · 翡翠青',
    swatches: ['#edf6f4', '#0f766e'],
    glass: true
  },
  {
    id: 'material-glacier',
    design: 'material',
    palette: 'glacier',
    mode: 'light',
    labelKey: 'appearance.bundleMaterialLight',
    fallbackLabel: 'Google M3 · 浅色',
    swatches: ['#f0f4f9', '#0e63e5'],
    glass: false
  },
  {
    id: 'geist-monochrome',
    design: 'geist',
    palette: 'neutral-black',
    mode: 'dark',
    labelKey: 'appearance.bundleGeistDark',
    fallbackLabel: '极简线框 · 黑曜',
    swatches: ['#090a0d', '#e5e7eb'],
    glass: false
  }
]);

export const APPEARANCE_DESIGNS = Object.freeze([
  { value: 'ios', labelKey: 'appearance.designIos', fallbackLabel: 'Glisse 液态玻璃', descKey: 'appearance.designIosDesc', fallbackDesc: 'iOS 27 通透折射与胶囊控件' },
  { value: 'glass', labelKey: 'appearance.designGlass', fallbackLabel: '流璃磨砂', descKey: 'appearance.designGlassDesc', fallbackDesc: '轻盈冷感磨砂与微色散晕光' },
  { value: 'material', labelKey: 'appearance.designMaterial', fallbackLabel: 'Google M3', descKey: 'appearance.designMaterialDesc', fallbackDesc: '色调分层与柔和立体浮影' },
  { value: 'geist', labelKey: 'appearance.designGeist', fallbackLabel: '极简线框', descKey: 'appearance.designGeistDesc', fallbackDesc: '锐利几何边框与精密网格' },
  { value: 'atelier', labelKey: 'appearance.designAtelier', fallbackLabel: '织光展陈', descKey: 'appearance.designAtelierDesc', fallbackDesc: '暖宣纸韵律与舒展视界' }
]);

export const APPEARANCE_PALETTES = Object.freeze([
  { value: 'ios', labelKey: 'appearance.paletteIos', fallbackLabel: '苹果蓝', swatch: '#007aff' },
  { value: 'jade', labelKey: 'appearance.paletteJade', fallbackLabel: '翡翠青', swatch: '#0f766e' },
  { value: 'glacier', labelKey: 'appearance.paletteGlacier', fallbackLabel: '冰川蓝', swatch: '#0e63e5' },
  { value: 'black-gold', labelKey: 'appearance.paletteBlackGold', fallbackLabel: '黑金流光', swatch: '#d4af37' },
  { value: 'iris', labelKey: 'appearance.paletteIris', fallbackLabel: '暮光紫', swatch: '#675bb2' },
  { value: 'vermilion', labelKey: 'appearance.paletteVermilion', fallbackLabel: '和纸朱印', swatch: '#c2412d' },
  { value: 'mineral', labelKey: 'appearance.paletteMineral', fallbackLabel: '莫兰迪石青', swatch: '#355a66' },
  { value: 'neutral-black', labelKey: 'appearance.paletteNeutral', fallbackLabel: '中性墨黑', swatch: '#282828' }
]);

export const APPEARANCE_FONTS = Object.freeze([
  { value: 'geist', labelKey: 'appearance.fontGeist', fallbackLabel: '极简现代', sample: 'Aa' },
  { value: 'system', labelKey: 'appearance.fontSystem', fallbackLabel: '系统原生', sample: 'Aa' },
  { value: 'editorial', labelKey: 'appearance.fontEditorial', fallbackLabel: '雅致衬线', sample: '文' },
  { value: 'mono', labelKey: 'appearance.fontMono', fallbackLabel: '极客等宽', sample: '01' }
]);

export const APPEARANCE_DENSITIES = Object.freeze([
  { value: 'comfortable', labelKey: 'appearance.densityComfortable', fallbackLabel: '舒适留白', descKey: 'appearance.densityComfortableDesc', fallbackDesc: '均衡舒展比例' },
  { value: 'compact', labelKey: 'appearance.densityCompact', fallbackLabel: '紧凑高效', descKey: 'appearance.densityCompactDesc', fallbackDesc: '高密多行视野' }
]);

export const APPEARANCE_FONT_STOPS = Object.freeze([
  { value: 13, labelKey: 'appearance.sizeXs', fallbackLabel: '精巧' },
  { value: 14, labelKey: 'appearance.sizeSm', fallbackLabel: '紧凑' },
  { value: 15, labelKey: 'appearance.sizeMd', fallbackLabel: '标准' },
  { value: 16, labelKey: 'appearance.sizeLg', fallbackLabel: '舒展' },
  { value: 17, labelKey: 'appearance.sizeXl', fallbackLabel: '偏大' },
  { value: 18, labelKey: 'appearance.size2xl', fallbackLabel: '大号' }
]);

export function formatFontSizeLabel(value, t) {
  const stop = APPEARANCE_FONT_STOPS.find((item) => item.value === value);
  if (stop) return t(stop.labelKey, stop.fallbackLabel);
  return `${value}px`;
}
