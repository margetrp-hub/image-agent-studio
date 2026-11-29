import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const studioEntry = path.join(root, 'src/studio.jsx');
const expectedCssImports = [
  './studio.css',
  './styles/studio.polish-legacy.css',
  './styles/studio.canvas-workspace.css',
  './styles/studio.composer-workspace.css',
  './styles/studio.reference-overrides.css',
  './styles/studio.left-rail.css',
  './styles/studio.composer-shell.css',
  './styles/studio.queue-progress.css',
  './styles/studio.composer-layout.css',
  './styles/studio.reference-panel.css',
  './styles/studio.context-side-panel.css',
  './styles/studio.composer-conversation.css',
  './styles/studio.interactions.css',
  './styles/studio.final-state.css',
  './styles/studio.composer-final.css',
  './styles/studio.imageforge-polish.css',
  './styles/studio.composer-codex.css',
  './styles/studio.workstation-shell.css',
  './styles/studio.composer-state-polish.css',
  './styles/studio.canvas-composer-refinement.css',
  './styles/studio.apple-refinement.css',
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
  './styles/studio.first-run.css',
  './styles/studio.single-flow.css'
];
const expandedSubCssImports = [
  './styles/studio.canvas-workspace-core.css',
  './styles/studio.canvas-workspace-creator.css',
  './styles/studio.canvas-workspace-shell.css',
  './styles/studio.composer-state-core.css',
  './styles/studio.composer-state-responsive.css',
  './styles/studio.composer-final-tooling-locks.css',
  './styles/studio.aceternity-polish.css',
  './styles/studio.queue-interaction.css'
];
const cssFiles = [...expectedCssImports, ...expandedSubCssImports, ...lazyCssImports, './styles/studio.canvas-view-toolbar.css', './styles/studio.canvas-composer-mobile.css'].map((importPath) => (
  importPath === './studio.css'
    ? 'src/studio.css'
    : `src/${importPath.slice(2)}`
));
const cssBudgets = {
  'src/styles/studio.canvas-composer-mobile.css': {
    lines: 120,
    important: 72
  },
  'src/styles/studio.canvas-view-toolbar.css': {
    lines: 36,
    important: 0
  },
  'src/studio.css': {
    lines: 2456,
    important: 0
  },
  'src/styles/studio.polish-legacy.css': {
    lines: 4220,
    important: 1063
  },
  'src/styles/studio.canvas-workspace.css': {
    lines: 8,
    important: 0
  },
  'src/styles/studio.composer-workspace.css': {
    lines: 4990,
    important: 907
  },
  'src/styles/studio.reference-overrides.css': {
    lines: 244,
    important: 56
  },
  'src/styles/studio.left-rail.css': {
    lines: 99,
    important: 54
  },
  'src/styles/studio.composer-shell.css': {
    lines: 1900,
    important: 1006
  },
  'src/styles/studio.queue-progress.css': {
    lines: 529,
    important: 228
  },
  'src/styles/studio.composer-layout.css': {
    lines: 245,
    important: 117
  },
  'src/styles/studio.reference-panel.css': {
    lines: 1627,
    important: 845
  },
  'src/styles/studio.context-side-panel.css': {
    lines: 183,
    important: 105
  },
  'src/styles/studio.composer-conversation.css': {
    lines: 2648,
    important: 1349
  },
  'src/styles/studio.provider-settings.css': {
    lines: 430,
    important: 69
  },
  'src/styles/studio.interactions.css': {
    lines: 295,
    important: 58
  },
  'src/styles/studio.gallery-cards.css': {
    lines: 348,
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
    lines: 570,
    important: 209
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
    lines: 3830,
    important: 1685
  },
  'src/styles/studio.imageforge-polish.css': {
    lines: 391,
    important: 142
  },
  'src/styles/studio.composer-codex.css': {
    lines: 2005,
    important: 1050
  },
  'src/styles/studio.workstation-shell.css': {
    lines: 976,
    important: 533
  },
  'src/styles/studio.composer-state-polish.css': {
    lines: 8,
    important: 0
  },
  'src/styles/studio.canvas-composer-refinement.css': {
    lines: 170,
    important: 60
  },
  'src/styles/studio.apple-refinement.css': {
    lines: 570,
    important: 355
  },
  'src/styles/studio.workflow-board.css': {
    lines: 528,
    important: 7
  },
  'src/styles/studio.typography.css': {
    lines: 40,
    important: 0
  },
  'src/styles/studio.canvas-workspace-core.css': { lines: 1200, important: 0 },
  'src/styles/studio.canvas-workspace-creator.css': { lines: 455, important: 4 },
  'src/styles/studio.canvas-workspace-shell.css': { lines: 665, important: 25 },
  'src/styles/studio.composer-state-core.css': { lines: 305, important: 170 },
  'src/styles/studio.composer-state-responsive.css': { lines: 120, important: 52 },
  'src/styles/studio.composer-final-tooling-locks.css': { lines: 85, important: 55 },
  'src/styles/studio.aceternity-polish.css': { lines: 155, important: 15 },
  'src/styles/studio.queue-interaction.css': { lines: 70, important: 20 },
  'src/styles/studio.single-flow.css': { lines: 960, important: 18 },
  'src/styles/studio.first-run.css': { lines: 465, important: 56 },
  'src/styles/studio.provider-library.css': { lines: 575, important: 83 }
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
