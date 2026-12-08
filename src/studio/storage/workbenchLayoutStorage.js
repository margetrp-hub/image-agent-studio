// Persists which workbench panels are open/folded so the user's last layout is
// restored on reload. The composer parameter editor is intentionally session-only:
// generation settings are reviewed from the generate confirmation dialog, not
// restored as a large panel on every visit.

const WORKBENCH_LAYOUT_KEY = 'image-sub2api-studio:workbench-layout:v7';
const LEGACY_WORKBENCH_LAYOUT_KEYS = [];

const DEFAULT_LAYOUT = Object.freeze({
  prompt: false,
  references: true,
  parameters: true,
  parametersRail: false,
  bottomComposer: true,
  composerParameters: false,
  composerFolded: false,
  flowMode: 'single',
  workflowView: 'board'
});

function isCompactViewport() {
  return typeof window !== 'undefined' && Number(window.innerWidth || 0) > 0 && window.innerWidth <= 900;
}

export function loadWorkbenchLayout() {
  const defaultRefsOpen = !isCompactViewport();
  try {
    const raw = localStorage.getItem(WORKBENCH_LAYOUT_KEY)
      || LEGACY_WORKBENCH_LAYOUT_KEYS.map((key) => localStorage.getItem(key)).find(Boolean)
      || 'null';
    const stored = JSON.parse(raw);
    return {
      prompt: stored?.prompt === true,
      references: isCompactViewport() ? false : (stored ? stored.references !== false : defaultRefsOpen),
      parameters: stored?.parameters !== false,
      parametersRail: stored?.parametersRail === true,
      bottomComposer: stored?.bottomComposer !== false,
      composerParameters: false,
      composerFolded: stored?.composerFolded === true,
      flowMode: stored?.flowMode === 'canvas' ? 'canvas' : 'single',
      workflowView: stored?.workflowView === 'canvas'
        || (stored?.flowMode === 'canvas' && stored?.workflowView == null)
        ? 'canvas'
        : 'board'
    };
  } catch {
    return { ...DEFAULT_LAYOUT, references: defaultRefsOpen };
  }
}

export function saveWorkbenchLayout(layout) {
  try {
    localStorage.setItem(WORKBENCH_LAYOUT_KEY, JSON.stringify(layout));
  } catch {
    // Layout state is optional; keep the in-memory UI responsive even if storage fails.
  }
}
