// Persists theme mode and appearance preferences across the workstation.
const THEME_KEY = 'image-sub2api-studio:theme:v1';
const ADMIN_THEME_KEY = 'image-agent-studio:theme:v1';
const LEGACY_THEME_KEY = 'ohlaoo-studio:theme:v1';
const APPEARANCE_KEY = 'image-sub2api-studio:appearance:v1';

export const VALID_DESIGNS = ['ios', 'glass', 'material', 'geist', 'atelier'];
export const VALID_PALETTES = ['ios', 'jade', 'glacier', 'black-gold', 'iris', 'vermilion', 'mineral', 'neutral-black'];
export const VALID_FONTS = ['geist', 'system', 'editorial', 'mono'];
export const VALID_DENSITIES = ['comfortable', 'compact'];

export const DEFAULT_APPEARANCE = Object.freeze({
  design: 'ios',
  palette: 'ios',
  font: 'geist',
  density: 'comfortable',
  fontSize: 15
});

export function loadTheme() {
  try {
    const stored = localStorage.getItem(THEME_KEY) || localStorage.getItem(ADMIN_THEME_KEY) || localStorage.getItem(LEGACY_THEME_KEY);
    if (stored === 'dark' || stored === 'light') return stored;
  } catch {
    // Ignore storage failures and fall back to a stable default.
  }
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
    return 'dark';
  }
  return 'light';
}

export function saveTheme(theme) {
  if (theme !== 'dark' && theme !== 'light') return;
  try {
    localStorage.setItem(THEME_KEY, theme);
    localStorage.setItem(ADMIN_THEME_KEY, theme);
  } catch {
    // Theme is a UI preference; don't break rendering if storage is unavailable.
  }
}

export function normalizeAppearance(raw = {}) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const rawSize = Number(source.fontSize);
  const fontSize = Number.isFinite(rawSize)
    ? Math.max(13, Math.min(18, Math.round(rawSize)))
    : DEFAULT_APPEARANCE.fontSize;
  return {
    design: VALID_DESIGNS.includes(source.design) ? source.design : DEFAULT_APPEARANCE.design,
    palette: VALID_PALETTES.includes(source.palette) ? source.palette : DEFAULT_APPEARANCE.palette,
    font: VALID_FONTS.includes(source.font) ? source.font : DEFAULT_APPEARANCE.font,
    density: VALID_DENSITIES.includes(source.density) ? source.density : DEFAULT_APPEARANCE.density,
    fontSize
  };
}

export function loadAppearance() {
  try {
    const raw = localStorage.getItem(APPEARANCE_KEY);
    if (!raw) return { ...DEFAULT_APPEARANCE };
    return normalizeAppearance(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_APPEARANCE };
  }
}

export function saveAppearance(appearance) {
  const normalized = normalizeAppearance(appearance);
  try {
    localStorage.setItem(APPEARANCE_KEY, JSON.stringify(normalized));
  } catch {
    // Ignore storage quota or privacy-mode failures.
  }
  return normalized;
}

export function resetAppearanceStorage() {
  try {
    localStorage.removeItem(APPEARANCE_KEY);
  } catch {
    // Ignore storage cleanup failures.
  }
  return { ...DEFAULT_APPEARANCE };
}
