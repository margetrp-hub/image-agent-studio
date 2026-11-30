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
  './styles/studio.composer-state-polish.css',
  './styles/studio.apple-refinement.css',
  './styles/studio.single-flow.css',
  './styles/studio.typography.css'
];
const lazyCssImports = [
  './styles/studio.provider-settings.css',
  './styles/studio.provider-library.css',
  './styles/studio.gallery-cards.css',
  './styles/studio.gallery-filters.css',
  './styles/studio.prompt-lightbox.css',
  './styles/studio.modal.css',
  './styles/studio.inspiration-share.css',
  './styles/studio.regenerate-dialog.css',
  './styles/studio.generation-confirm-dialog.css',
  './styles/studio.workflow-board.css',
  './styles/studio.first-run.css'
];
const cssFiles = [...expectedCssImports, ...lazyCssImports, './styles/studio.canvas-view-toolbar.css'].map((importPath) => (
  importPath === './studio.css'
    ? 'src/studio.css'
    : `src/${importPath.slice(2)}`
));
const cssBudgets = {
  'src/styles/studio.canvas-view-toolbar.css': {
    lines: 36,
    important: 0
  },
  'src/studio.css': {
    lines: 1960,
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
    lines: 1345,
    important: 26
  },
  'src/styles/studio.composer-conversation.css': {
    lines: 1965,
    important: 116
  },
  'src/styles/studio.provider-settings.css': {
    lines: 430,
    important: 69
  },
  'src/styles/studio.interactions.css': {
    lines: 300,
    important: 51
  },
  'src/styles/studio.gallery-cards.css': {
    lines: 350,
    important: 95
  },
  'src/styles/studio.gallery-filters.css': {
    lines: 125,
    important: 8
  },
  'src/styles/studio.prompt-lightbox.css': {
    lines: 62,
    important: 12
  },
  'src/styles/studio.modal.css': {
    lines: 84,
    important: 40
  },
  'src/styles/studio.inspiration-share.css': {
    lines: 28,
    important: 5
  },
  'src/styles/studio.final-state.css': {
    lines: 472,
    important: 37
  },
  'src/styles/studio.regenerate-dialog.css': {
    lines: 175,
    important: 91
  },
  'src/styles/studio.generation-confirm-dialog.css': {
    lines: 332,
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
    lines: 948,
    important: 52
  },
  'src/styles/studio.composer-state-polish.css': {
    lines: 740,
    important: 89
  },
  'src/styles/studio.apple-refinement.css': {
    lines: 865,
    important: 154
  },
  'src/styles/studio.workflow-board.css': {
    lines: 530,
    important: 7
  },
  'src/styles/studio.typography.css': {
    lines: 42,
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
  return Array.from(body.matchAll(/([^{}]+)\{/g))
    .flatMap((match) => {
      const prelude = match[1].trim();
      if (!prelude || prelude.startsWith('@')) return [];
      return prelude
        .split(',')
        .map((selector) => selector.trim())
        .filter(Boolean);
    });
}

const entryBody = readText('src/studio.jsx');
const workflowStoryboardBody = readText('src/studio/components/workflowStoryboard.jsx');
const cssImports = Array.from(entryBody.matchAll(/import\s+['"](.+?\.css)['"];?/g)).map((match) => match[1]);
const baseImportIndex = cssImports.indexOf('./studio.css');
const failures = [];

const entryCss = readText('src/studio.css');
if (!entryCss.includes('@layer tokens, base, components, utilities;')) {
  failures.push('src/studio.css must declare @layer tokens, base, components, utilities;.');
}
for (const layerName of ['tokens', 'base', 'components', 'utilities']) {
  const m = entryCss.match(new RegExp(`@layer\\s+${layerName}\\s*\\{([\\s\\S]*?)\\n\\}`));
  if (!m || !m[1].trim()) {
    failures.push(`src/studio.css must populate @layer ${layerName}.`);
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
const report = cssFiles.map((file) => {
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
