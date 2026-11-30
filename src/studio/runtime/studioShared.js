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
export const FALLBACK_VIDEO_INSPIRATIONS = [];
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
