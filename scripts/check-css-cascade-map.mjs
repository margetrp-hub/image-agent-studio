import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const studioEntry = path.join(root, 'src/studio.jsx');
const expectedCssImports = [
  './studio.css',
  './styles/studio.polish-legacy.css',
  './styles/studio.canvas-workspace.css',
  './styles/studio.composer-workspace.css',
  './styles/studio.composer-shell.css',
  './styles/studio.queue-progress.css',
  './styles/studio.composer-layout.css',
  './styles/studio.reference-panel.css',
  './styles/studio.composer-conversation.css',
  './styles/studio.interactions.css',
  './styles/studio.final-state.css',
  './styles/studio.composer-final.css',
  './styles/studio.imageforge-polish.css',
  './styles/studio.composer-codex.css',
  './styles/studio.workstation-shell.css',
  './styles/studio.embedded.css',
  './styles/studio.composer-state-polish.css',
  './styles/studio.apple-refinement.css',
  './styles/studio.single-flow.css',
  './styles/studio.typography.css'
];
// 12 lazy-loaded stylesheets bundled inside async modal/workspace chunks (must not appear in studio.jsx entry);
// the remaining 9 componentLayeredCssFiles below belong to statically imported UI components (e.g., canvas toolbar, primitives).
const lazyCssImports = [
  './styles/studio.provider-settings.css',
  './styles/studio.provider-library.css',
  './styles/studio.gallery-workspace-base.css',
  './styles/studio.gallery-cards.css',
  './styles/studio.gallery-filters.css',
  './styles/studio.prompt-lightbox.css',
  './styles/studio.modal.css',
  './styles/studio.inspiration-share.css',
  './styles/studio.regenerate-dialog.css',
  './styles/studio.generation-confirm-dialog.css',
  './styles/studio.workflow-board.css',
  './styles/studio.first-run.css',
  './styles/studio.auto-tune-config.css',
  './styles/studio.auto-tune-critique.css',
  './styles/studio.toast.css',
  './styles/studio.auth-dialog.css',
  './styles/studio.canvas-composer-ai.css',
  '../ui/appearance-picker.css'
];
const cssBudgets = {
  'src/styles/studio.canvas-view-toolbar.css': {
    lines: 42,
    important: 0
  },
  'src/studio.css': {
    lines: 1690,
    important: 0
  },
  'src/styles/studio.gallery-workspace-base.css': {
    lines: 325,
    important: 0
  },
  'src/styles/studio.polish-legacy.css': {
    lines: 1920,
    important: 22
  },
  'src/styles/studio.canvas-workspace.css': {
    lines: 2115,
    important: 6
  },
  'src/styles/studio.composer-workspace.css': {
    lines: 3400,
    important: 15
  },
  'src/styles/studio.composer-shell.css': {
    lines: 1325,
    important: 225
  },
  'src/styles/studio.queue-progress.css': {
    lines: 416,
    important: 23
  },
  'src/styles/studio.composer-layout.css': {
    lines: 230,
    important: 26
  },
  'src/styles/studio.reference-panel.css': {
    lines: 1365,
    important: 26
  },
  'src/styles/studio.composer-conversation.css': {
    lines: 1965,
    important: 116
  },
  'src/styles/studio.provider-settings.css': {
    lines: 470,
    important: 69
  },
  'src/styles/studio.interactions.css': {
    lines: 300,
    important: 51
  },
  'src/styles/studio.gallery-cards.css': {
    lines: 400,
    important: 95
  },
  'src/styles/studio.gallery-filters.css': {
    lines: 148,
    important: 8
  },
  'src/styles/studio.prompt-lightbox.css': {
    lines: 68,
    important: 12
  },
  'src/styles/studio.modal.css': {
    lines: 185,
    important: 40
  },
  'src/styles/studio.inspiration-share.css': {
    lines: 34,
    important: 5
  },
  'src/styles/studio.final-state.css': {
    lines: 472,
    important: 37
  },
  'src/styles/studio.regenerate-dialog.css': {
    lines: 182,
    important: 91
  },
  'src/styles/studio.generation-confirm-dialog.css': {
    lines: 340,
    important: 0
  },
  'src/styles/studio.composer-final.css': {
    lines: 3225,
    important: 180
  },
  'src/styles/studio.imageforge-polish.css': {
    lines: 396,
    important: 20
  },
  'src/styles/studio.composer-codex.css': {
    lines: 1905,
    important: 252
  },
  'src/styles/studio.workstation-shell.css': {
    lines: 960,
    important: 52
  },
  'src/styles/studio.embedded.css': {
    lines: 60,
    important: 0
  },
  'src/styles/studio.composer-state-polish.css': {
    lines: 740,
    important: 89
  },
  'src/styles/studio.apple-refinement.css': {
    lines: 925,
    important: 154
  },
  'src/styles/studio.workflow-board.css': {
    lines: 560,
    important: 7
  },
  'src/styles/studio.typography.css': {
    lines: 48,
    important: 0
  },
  'src/styles/studio.single-flow.css': {
    lines: 1035,
    important: 3
  },
  'src/styles/studio.first-run.css': {
    lines: 492,
    important: 56
  },
  'src/styles/studio.provider-library.css': {
    lines: 575,
    important: 83
  },
  'src/ui/primitives.css': {
    lines: 290,
    important: 0
  },
  'src/ui/appearance-picker.css': {
    lines: 330,
    important: 0
  },
  'src/styles/studio.account-billing.css': {
    lines: 28,
    important: 0
  },
  'src/styles/studio.command-palette.css': {
    lines: 295,
    important: 0
  },
  'src/styles/studio.compare-overlay.css': {
    lines: 230,
    important: 0
  },
  'src/styles/studio.gallery-cards-responsive.css': {
    lines: 40,
    important: 2
  },
  'src/styles/studio.provider-connections.css': {
    lines: 236,
    important: 10
  },
  'src/styles/studio.provider-settings-responsive.css': {
    lines: 84,
    important: 9
  },
  'src/styles/studio.provider-settings-sync.css': {
    lines: 120,
    important: 14
  },
  'src/styles/studio.auto-tune.css': {
    lines: 140,
    important: 0
  },
  'src/styles/studio.auto-tune-config.css': {
    lines: 90,
    important: 0
  },
  'src/styles/studio.auto-tune-critique.css': {
    lines: 140,
    important: 0
  },
  'src/styles/studio.toast.css': {
    lines: 240,
    important: 0
  },
  'src/styles/studio.motion-polish.css': {
    lines: 340,
    important: 0
  },
  'src/styles/studio.auth-dialog.css': {
    lines: 360,
    important: 0
  },
  'src/styles/studio.canvas-composer-ai.css': {
    lines: 520,
    important: 0
  }
};
const selectorOwnership = [
  {
    file: 'src/studio.css',
    pattern: /\.canvasQueue/,
    message: 'Canvas queue styles belong in src/styles/studio.queue-progress.css.'
  },
  {
    file: 'src/studio.css',
    pattern: /\.(settingsOverlay|settingsDialog|providerSummary|manualFields|keyList|legacyProviderToggle|providerChoiceGrid|providerSettingsGroup|settingsCallConfig|settingsModelSync)/,
    message: 'Provider/settings styles belong in src/styles/studio.provider-settings.css.'
  }
];

function readText(file) {
  return fs.readFileSync(path.join(root, file), 'utf8');
}

function countMatches(body, pattern) {
  return Array.from(body.matchAll(pattern)).length;
}

function collectSelectors(body) {
  const withoutComments = String(body || '').replace(/\/\*[\s\S]*?\*\//g, '');
  const selectors = [];
  let i = 0;
  let depth = 0;
  let keyframeDepth = null;
  let prelude = '';
  while (i < withoutComments.length) {
    const ch = withoutComments[i];
    if (ch === '{') {
      const clean = prelude.replace(/\s+/g, ' ').trim();
      if (clean && /^@(?:-\w+-)?keyframes\b/i.test(clean)) {
        if (keyframeDepth === null) keyframeDepth = depth;
      } else if (clean && !clean.startsWith('@') && keyframeDepth === null) {
        clean.split(',').map((s) => s.trim()).filter(Boolean).forEach((s) => selectors.push(s));
      }
      prelude = '';
      depth++;
    } else if (ch === '}') {
      prelude = '';
      depth = Math.max(0, depth - 1);
      if (keyframeDepth !== null && depth <= keyframeDepth) keyframeDepth = null;
    } else if (ch === ';') {
      prelude = '';
    } else {
      prelude += ch;
    }
    i++;
  }
  return selectors;
}

const entryBody = readText('src/studio.jsx');
const workflowStoryboardBody = readText('src/studio/components/workflowStoryboard.jsx');
const cssImports = Array.from(entryBody.matchAll(/import\s+['"](.+?\.css)['"];?/g)).map((match) => match[1]);
const baseImportIndex = cssImports.indexOf('./studio.css');
const failures = [];

function inspectTopLevelCssLayers(rawBody) {
  const body = String(rawBody || '').replace(/^\uFEFF/, '');
  let i = 0;
  let line = 1;
  let depth = 0;
  let prelude = '';
  let preludeLine = 1;
  const usedLayers = new Set();
  const unlayeredSamples = [];

  while (i < body.length) {
    const ch = body[i];
    if (ch === '\n') {
      line++;
      if (depth === 0 && prelude) prelude += ' ';
      i++;
      continue;
    }
    if (ch === '/' && body[i + 1] === '*') {
      const end = body.indexOf('*/', i + 2);
      const comment = end === -1 ? body.slice(i) : body.slice(i, end + 2);
      line += countMatches(comment, /\n/g);
      i = end === -1 ? body.length : end + 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const q = ch;
      let j = i + 1;
      while (j < body.length) {
        if (body[j] === '\\') {
          j += 2;
          continue;
        }
        if (body[j] === '\n') line++;
        if (body[j] === q) {
          j++;
          break;
        }
        j++;
      }
      if (depth === 0) prelude += body.slice(i, j);
      i = j;
      continue;
    }
    if (ch === '{') {
      if (depth === 0) {
        const clean = prelude.trim();
        const layerMatch = clean.match(/^@layer\s+([a-zA-Z0-9_-]+)$/);
        if (layerMatch) {
          usedLayers.add(layerMatch[1]);
        } else {
          unlayeredSamples.push(`line ${preludeLine}: ${clean.slice(0, 64)}`);
        }
        prelude = '';
      }
      depth++;
      i++;
      continue;
    }
    if (ch === '}') {
      depth = Math.max(0, depth - 1);
      i++;
      continue;
    }
    if (ch === ';' && depth === 0) {
      const clean = prelude.trim();
      const declMatch = clean.match(/^@layer\s+([a-zA-Z0-9_,\s-]+)$/);
      if (declMatch) {
        if (clean.includes(',') && !clean.endsWith(declaredLayerHeader.slice(0, -1))) {
          // Reject multi-layer reordering statements outside entry stylesheet
          unlayeredSamples.push(`line ${preludeLine}: ${clean.slice(0, 64)};`);
        }
        declMatch[1].split(',').map((s) => s.trim()).filter(Boolean).forEach((name) => usedLayers.add(name));
      } else if (clean) {
        unlayeredSamples.push(`line ${preludeLine}: ${clean.slice(0, 64)};`);
      }
      prelude = '';
      i++;
      continue;
    }
    if (depth === 0) {
      if (!prelude && !/\s/.test(ch)) {
        preludeLine = line;
      }
      if (prelude || !/\s/.test(ch)) {
        prelude += ch;
      }
    }
    i++;
  }

  return { usedLayers: Array.from(usedLayers), unlayeredSamples };
}

const declaredLayers = ['mobile-canvas-composer', 'tokens', 'base', 'components', 'utilities', 'workbench'];
const declaredLayerHeader = `@layer ${declaredLayers.join(', ')};`;
const entryCss = readText('src/studio.css');
if (!entryCss.includes(declaredLayerHeader)) {
  failures.push(`src/studio.css must declare ${declaredLayerHeader}`);
}
for (const layerName of ['tokens', 'base', 'components', 'utilities']) {
  const m = entryCss.match(new RegExp(`@layer\\s+${layerName}\\s*\\{([\\s\\S]*?)\\n\\}`));
  if (!m || !m[1].trim()) {
    failures.push(`src/studio.css must populate @layer ${layerName}.`);
  }
}

const componentLayeredCssFiles = [
  'src/ui/primitives.css',
  'src/ui/appearance-picker.css',
  'src/styles/studio.account-billing.css',
  'src/styles/studio.auth-dialog.css',
  'src/styles/studio.auto-tune.css',
  'src/styles/studio.auto-tune-config.css',
  'src/styles/studio.auto-tune-critique.css',
  'src/styles/studio.canvas-composer-ai.css',
  'src/styles/studio.canvas-view-toolbar.css',
  'src/styles/studio.command-palette.css',
  'src/styles/studio.compare-overlay.css',
  'src/styles/studio.first-run.css',
  'src/styles/studio.gallery-workspace-base.css',
  'src/styles/studio.gallery-cards.css',
  'src/styles/studio.gallery-cards-responsive.css',
  'src/styles/studio.gallery-filters.css',
  'src/styles/studio.generation-confirm-dialog.css',
  'src/styles/studio.inspiration-share.css',
  'src/styles/studio.modal.css',
  'src/styles/studio.motion-polish.css',
  'src/styles/studio.prompt-lightbox.css',
  'src/styles/studio.provider-connections.css',
  'src/styles/studio.provider-library.css',
  'src/styles/studio.provider-settings.css',
  'src/styles/studio.provider-settings-responsive.css',
  'src/styles/studio.provider-settings-sync.css',
  'src/styles/studio.regenerate-dialog.css',
  'src/styles/studio.toast.css',
  'src/styles/studio.workflow-board.css'
];

const layeredWorkstationCssFiles = [
  ...expectedCssImports.map((expectedImport) => (
    expectedImport === './studio.css' ? 'src/studio.css' : `src/${expectedImport.slice(2)}`
  )),
  ...componentLayeredCssFiles
];

for (const relFile of layeredWorkstationCssFiles) {
  if (!fs.existsSync(path.join(root, relFile))) {
    failures.push(`Missing workstation layered CSS file: ${relFile}`);
    continue;
  }
  const raw = readText(relFile);
  if (raw.charCodeAt(0) === 0xFEFF) {
    failures.push(`${relFile} starts with UTF-8 BOM; remove BOM bytes.`);
  }
  const inspection = inspectTopLevelCssLayers(raw);
  if (inspection.unlayeredSamples.length > 0) {
    failures.push(`${relFile} contains top-level unlayered CSS rules (${inspection.unlayeredSamples.slice(0, 3).join('; ')}). Wrap every workstation stylesheet rule inside a declared @layer.`);
  }
  for (const usedLayer of inspection.usedLayers) {
    if (!declaredLayers.includes(usedLayer)) {
      failures.push(`${relFile} uses undeclared @layer "${usedLayer}". Register it in src/studio.css header.`);
    }
  }
}

const standalonePageCssFiles = [
  'src/admin/platformProviders.css',
  'src/styles/studio.admin.css',
  'src/styles/studio.foundation.css',
  'src/styles/studio.login.css'
];

const standalonePageMaxLines = {
  'src/admin/platformProviders.css': 300,
  'src/styles/studio.admin.css': 1200,
  'src/styles/studio.foundation.css': 600,
  'src/styles/studio.login.css': 600
};

for (const standaloneFile of standalonePageCssFiles) {
  if (!fs.existsSync(path.join(root, standaloneFile))) {
    failures.push(`Missing standalone entrypoint CSS file: ${standaloneFile}`);
    continue;
  }
  const rawStandalone = readText(standaloneFile);
  if (rawStandalone.charCodeAt(0) === 0xFEFF) {
    failures.push(`${standaloneFile} starts with UTF-8 BOM; remove BOM bytes.`);
  }
  const lineCount = rawStandalone.split(/\r?\n/).length;
  if (lineCount < 5) {
    failures.push(`${standaloneFile} is unexpectedly empty (${lineCount} lines).`);
  }
  const budget = standalonePageMaxLines[standaloneFile];
  if (budget && lineCount > budget) {
    failures.push(`${standaloneFile} has ${lineCount} lines, exceeding ${budget} line budget.`);
  }
}

function collectAllCssPaths(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectAllCssPaths(full, out);
    else if (entry.name.endsWith('.css')) out.push(full);
  }
  return out;
}
for (const cssPath of collectAllCssPaths(path.join(root, 'src'))) {
  const rel = path.relative(root, cssPath).replaceAll(path.sep, '/');
  const raw = fs.readFileSync(cssPath, 'utf8');
  if (/@import\b/i.test(raw)) {
    failures.push(`${rel} contains @import; all CSS files under src/ must use direct module imports.`);
  }
}

if (baseImportIndex === -1) {
  failures.push('src/studio.jsx must import ./studio.css.');
} else if (baseImportIndex !== 0) {
  failures.push('src/studio.jsx must import ./studio.css before every override layer.');
}

expectedCssImports.forEach((expectedImport, expectedIndex) => {
  const actualIndex = cssImports.indexOf(expectedImport);
  if (actualIndex === -1) {
    failures.push(`src/studio.jsx must import ${expectedImport}.`);
    return;
  }
  if (actualIndex !== expectedIndex) {
    failures.push(`${expectedImport} must be CSS import #${expectedIndex + 1}.`);
  }
});

if (cssImports.length !== expectedCssImports.length) {
  failures.push(`src/studio.jsx should have ${expectedCssImports.length} CSS imports, found ${cssImports.length}.`);
}

if (cssImports.at(-1) !== './styles/studio.typography.css') {
  failures.push('src/studio.jsx must import ./styles/studio.typography.css last so typography remains consistent across the workstation.');
}

lazyCssImports.forEach((lazyImport) => {
  if (cssImports.includes(lazyImport)) {
    failures.push(`${lazyImport} should stay lazy-loaded with its owning component instead of the studio entry.`);
  }
});

if (!workflowStoryboardBody.includes("import '../../styles/studio.workflow-board.css';")) {
  failures.push('WorkflowStoryboard must own the lazy-loaded workflow board stylesheet.');
}

const selectorCounts = new Map();
const report = layeredWorkstationCssFiles.map((file) => {
  if (!fs.existsSync(path.join(root, file))) {
    failures.push(`Missing CSS file: ${file}`);
    return null;
  }

  const body = readText(file);
  const selectors = collectSelectors(body);
  selectors.forEach((selector) => {
    selectorCounts.set(selector, (selectorCounts.get(selector) || 0) + 1);
  });

  const item = {
    file,
    lines: body.split(/\r?\n/).length,
    rules: selectors.length,
    important: countMatches(body, /!important/g),
    mobileMedia: countMatches(body, /@media\s*\(max-width:\s*760px\)/g)
  };

  const budget = cssBudgets[file];
  if (!budget) {
    failures.push(`${file} is missing a line/!important debt budget in cssBudgets.`);
  }
  if (budget?.lines && item.lines > budget.lines) {
    failures.push(`${file} has ${item.lines} lines, above the current debt ceiling of ${budget.lines}. Move styles into owned modules instead of growing the base file.`);
  }
  if (budget?.important !== undefined && item.important > budget.important) {
    failures.push(`${file} has ${item.important} !important rules, above the current debt ceiling of ${budget.important}.`);
  }

  selectorOwnership
    .filter((rule) => rule.file === file)
    .forEach((rule) => {
      if (rule.pattern.test(body)) {
        failures.push(`${rule.message} Found forbidden selector pattern ${rule.pattern} in ${file}.`);
      }
    });

  return item;
}).filter(Boolean);

const duplicateSelectors = Array.from(selectorCounts.entries())
  .filter(([, count]) => count > 4)
  .sort((a, b) => b[1] - a[1])
  .slice(0, 20)
  .map(([selector, count]) => ({ selector, count }));

console.log(JSON.stringify({
  cssImports,
  files: report,
  duplicateSelectors
}, null, 2));

if (failures.length) {
  console.error(`CSS cascade map check failed:\n${failures.map((item) => `- ${item}`).join('\n')}`);
  process.exit(1);
}
