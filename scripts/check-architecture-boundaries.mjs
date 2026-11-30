import fs from 'node:fs';
import path from 'node:path';
import { parse } from '@babel/parser';

const root = process.cwd();
const failures = [];

function read(file) {
  return fs.readFileSync(path.join(root, file), 'utf8');
}

function exists(file) {
  return fs.existsSync(path.join(root, file));
}

function fail(message) {
  failures.push(message);
}

function assertMissing(file, reason) {
  if (exists(file)) fail(`${file} must not exist in the workstation repo. ${reason}`);
}

function assertDoesNotInclude(file, pattern, reason) {
  const body = read(file);
  const matches = typeof pattern === 'string' ? body.includes(pattern) : pattern.test(body);
  if (matches) fail(`${file} crosses an architecture boundary. ${reason}`);
}

assertMissing('.codex-plugin', 'Codex plugin manifests belong in the separate image-agent-canvas plugin.');
assertMissing('apps/canvas', 'Canvas plugin app code belongs in the separate image-agent-canvas plugin.');
assertMissing('server/mcp', 'MCP bridge code belongs in the separate image-agent-canvas plugin.');

const packageJson = JSON.parse(read('package.json'));
const allDependencies = {
  ...(packageJson.dependencies || {}),
  ...(packageJson.devDependencies || {})
};
for (const dependency of Object.keys(allDependencies)) {
  if (/^(tldraw|@tldraw\/|@excalidraw\/)/i.test(dependency)) {
    fail(`package.json must not depend on ${dependency}; plugin-only canvas engines belong in image-agent-canvas.`);
  }
}

const uiBoundaryFiles = [
  'src/studio.jsx',
  'src/studio/hooks/useStudioAuthAndProviders.js',
  'src/studio/hooks/useStudioLibraryAndHistory.js',
  'src/studio/components/CreationDesk.jsx',
  'src/studio/hooks/useCreationDeskState.js',
  'src/studio/hooks/useDeskViewModels.js',
  'src/studio/components/DeskCanvasPanels.jsx',
  'src/studio/components/RightContextPanel.jsx',
  'src/studio/components/DeskParameterDrawer.jsx',
  'src/studio/components/CanvasComposerSection.jsx',
  'src/studio/hooks/useDeskGenerationEngine.js',
  'src/studio/hooks/useRemoteGenerationSync.js',
  'src/studio/hooks/useDeskQueueController.js',
  'src/studio/components/settingsPanel.jsx',
  'src/studio/components/generationConfirmDialog.jsx',
  'src/studio/components/bottomComposerPanel.jsx'
];

for (const file of uiBoundaryFiles) {
  assertDoesNotInclude(file, /\bnewapi-compatible\b/i, 'Provider ids must stay inside src/studio/providers or docs.');
  assertDoesNotInclude(file, /\bsub2api-compatible\b/i, 'Legacy gateway ids must stay inside adapter docs or compatibility wrappers.');
  assertDoesNotInclude(file, /\bcodex2api\b/i, 'Codex2API-specific handling must be an adapter concern.');
  assertDoesNotInclude(file, /\bcpa-image\b/i, 'CPA Image references are learning material, not UI implementation dependencies.');
  assertDoesNotInclude(file, /\btldraw\b/i, 'tldraw belongs to the Codex plugin, not the workstation UI.');
  assertDoesNotInclude(file, /\/v1\/(?:images|responses|models|video)/i, 'Provider route endpoints must come from provider adapter plans.');
}

assertDoesNotInclude(
  'src/studio/components/settingsPanel.jsx',
  'IMAGE_PROVIDER_REGISTRY',
  'SettingsPanel should render ordered provider choices from the provider boundary, not own registry ordering.'
);
assertDoesNotInclude(
  'src/studio.jsx',
  'IMAGE_PROVIDER_REGISTRY',
  'StudioApp should consume provider helpers and adapters, not the raw provider registry.'
);
assertDoesNotInclude(
  'src/studio.jsx',
  'listGatewayModels',
  'Model sync should flow through src/studio/generation/modelSync.js.'
);
assertDoesNotInclude(
  'src/studio.jsx',
  'generationTaskFingerprint',
  'Server generation-job fingerprinting belongs in src/studio/generation, not the UI shell.'
);
assertDoesNotInclude(
  'src/studio.jsx',
  'clientRequestId:',
  'Server generation-job payload shape belongs in src/studio/generation/executor.js.'
);
assertDoesNotInclude(
  'src/studio.jsx',
  'providerFamily:',
  'Provider-family payload fields belong in the generation executor or provider adapters.'
);
assertDoesNotInclude(
  'src/studio.jsx',
  'new AiGatewayClient',
  'StudioApp should create gateway clients through src/studio/runtime/clients.js.'
);
assertDoesNotInclude(
  'src/studio.jsx',
  'new StudioHistoryClient',
  'StudioApp should create history clients through src/studio/runtime/clients.js.'
);

// Full-repo AST circular dependency & unidirectional layer guard across src/**/*.{js,jsx}
function walkSourceFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkSourceFiles(full));
    else if (/\.(js|jsx)$/.test(entry.name) && !/\.test\.m?js$/.test(entry.name)) out.push(full);
  }
  return out;
}

function resolveImportTarget(fromFile, specifier) {
  if (!specifier || !specifier.startsWith('.')) return null;
  const base = path.resolve(path.dirname(fromFile), specifier);
  for (const cand of [base, `${base}.js`, `${base}.jsx`, path.join(base, 'index.js'), path.join(base, 'index.jsx')]) {
    if (fs.existsSync(cand) && fs.statSync(cand).isFile()) return path.relative(root, cand).replace(/\\/g, '/');
  }
  return null;
}

const sourceFiles = walkSourceFiles(path.join(root, 'src'));
const importGraph = new Map();
for (const absFile of sourceFiles) {
  const rel = path.relative(root, absFile).replace(/\\/g, '/');
  const code = fs.readFileSync(absFile, 'utf8');
  const ast = parse(code, { sourceType: 'module', plugins: ['jsx'] });
  const deps = [];
  for (const node of ast.program.body) {
    if ((node.type === 'ImportDeclaration' || node.type === 'ExportNamedDeclaration' || node.type === 'ExportAllDeclaration') && node.source?.value) {
      const target = resolveImportTarget(absFile, node.source.value);
      if (target) deps.push(target);
    }
  }
  importGraph.set(rel, deps);
  if (/^src\/studio\/(util|api|providers)\//.test(rel)) {
    for (const dep of deps) {
      if (/^src\/studio\/(components|hooks)\//.test(dep)) {
        fail(`Layer inversion: ${rel} must not import upper layer ${dep}.`);
      }
    }
  }
}

const visitState = new Map();
const stack = [];
for (const node of importGraph.keys()) {
  if (visitState.get(node) === 2) continue;
  const dfs = (cur) => {
    visitState.set(cur, 1);
    stack.push(cur);
    for (const next of importGraph.get(cur) || []) {
      const st = visitState.get(next) || 0;
      if (st === 1) {
        const cycleStart = stack.indexOf(next);
        fail(`Circular module dependency detected: ${[...stack.slice(cycleStart), next].join(' -> ')}`);
      } else if (st === 0) {
        dfs(next);
      }
    }
    stack.pop();
    visitState.set(cur, 2);
  };
  dfs(node);
}

if (failures.length) {
  console.error(`Architecture boundary check failed:\n${failures.map((item) => `- ${item}`).join('\n')}`);
  process.exit(1);
}

console.log('Architecture boundary check passed.');
