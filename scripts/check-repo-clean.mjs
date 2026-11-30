import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { builtinModules } from 'node:module';
import path from 'node:path';
import { parse } from '@babel/parser';

const root = process.cwd();
const failures = [];

function git(args) {
  return execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe']
  }).trim();
}

function read(file) {
  return fs.readFileSync(path.join(root, file), 'utf8');
}

function fail(message) {
  failures.push(message);
}

function matchesAny(value, patterns) {
  const normalized = value.replace(/\\/g, '/');
  return patterns.some((pattern) => pattern.test(normalized));
}

const trackedFiles = git(['ls-files'])
  .split(/\r?\n/)
  .map((item) => item.trim())
  .filter(Boolean);

const forbiddenTrackedPatterns = [
  /^node_modules\//,
  /^dist\//,
  /^release\//,
  /^output\//,
  /^tmp\//,
  /^\.tmp\//,
  /^\.image-sub2api-studio-data\//,
  /^\.ohlaoo-studio-data\//,
  /^\.playwright-cli\//,
  /(^|\/)\.env$/,
  /(^|\/)\.env\.(?!example$|quickstart\.example$)/,
  /\.zip$/,
  /\.zip\.csupload$/
];

const forbiddenTracked = trackedFiles.filter((file) => matchesAny(file, forbiddenTrackedPatterns));
if (forbiddenTracked.length) {
  fail(`Generated, local, or secret-like files are tracked:\n${forbiddenTracked.map((file) => `  - ${file}`).join('\n')}`);
}

const ignoredTracked = git(['ls-files', '-c', '-i', '--exclude-standard'])
  .split(/\r?\n/)
  .map((item) => item.trim())
  .filter(Boolean);
if (ignoredTracked.length) {
  fail(`Files ignored by .gitignore are still tracked:\n${ignoredTracked.map((file) => `  - ${file}`).join('\n')}`);
}

const requiredIgnoreEntries = [
  'node_modules/',
  'dist/',
  'release/',
  'output/',
  'tmp/',
  '.tmp/',
  '.image-sub2api-studio-data/',
  '.playwright-cli/',
  '*.zip'
];

for (const ignoreFile of ['.gitignore', '.dockerignore']) {
  const body = read(ignoreFile);
  for (const entry of requiredIgnoreEntries) {
    const dockerEntry = entry.endsWith('/') ? entry.slice(0, -1) : entry;
    if (!body.includes(entry) && !body.includes(dockerEntry)) {
      fail(`${ignoreFile} is missing ${entry}`);
    }
  }
}

const secretPatterns = [
  /\bsk-[A-Za-z0-9_-]{20,}\b/g,
  /\bAIza[0-9A-Za-z_-]{35}\b/g,
  /\bgh[pousr]_[A-Za-z0-9_]{36,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/g
];
const secretAllowList = new Set();

const secretHits = [];
for (const file of trackedFiles) {
  if (secretAllowList.has(file)) continue;
  if (/\.(png|jpe?g|webp|gif|svg|ico|woff2?|ttf|zip|gz)$/i.test(file)) continue;
  let body = '';
  try {
    body = read(file);
  } catch {
    continue;
  }
  const hits = secretPatterns.flatMap((pattern) => [...body.matchAll(pattern)].map((match) => match[0]));
  if (hits.length) {
    secretHits.push({ file, hits: [...new Set(hits)] });
  }
}

if (secretHits.length) {
  fail(`Possible API keys found in tracked files:\n${secretHits.map((item) => `  - ${item.file}: ${item.hits.join(', ')}`).join('\n')}`);
}

const domainLeakAllowList = new Set([
  'docs/NAMING-LINES.md',
  'scripts/check-repo-clean.mjs'
]);
const userFacingBrandCheckPatterns = [
  /^README(\.zh-CN)?\.md$/,
  /^QUICKSTART(\.zh-CN)?\.md$/,
  /^public\//,
  /^src\/admin\//,
  /^docs\/(?!NAMING-LINES\.md$)/
];
const brandLeaks = [];
for (const file of trackedFiles) {
  if (/\.(png|jpe?g|webp|ico|woff2?|ttf|zip|gz)$/i.test(file)) continue;
  let body = '';
  try {
    body = read(file);
  } catch {
    continue;
  }
  const lower = body.toLowerCase();
  if (!domainLeakAllowList.has(file) && (lower.includes('catfk.com') || lower.includes('ohlao.cfd'))) {
    brandLeaks.push(`${file}: contains legacy deployment domain (catfk.com/ohlao.cfd)`);
  }
  if (matchesAny(file, userFacingBrandCheckPatterns) && lower.includes('ohlaoo')) {
    brandLeaks.push(`${file}: contains legacy brand string "ohlaoo" in user-facing surface`);
  }
}
if (brandLeaks.length) {
  fail(`Legacy brand or domain leaks found in tracked files:\n${brandLeaks.map((item) => `  - ${item}`).join('\n')}`);
}

// Verify every *.test.mjs file across scripts/, src/, and packages/ is registered in package.json check:unit.
const pkg = JSON.parse(read('package.json'));
const unitCmd = String(pkg?.scripts?.['check:unit'] || '');
const registeredTests = new Set(unitCmd.split(/\s+/).filter((token) => token.endsWith('.test.mjs')));
const allRepoTests = [];
for (const dirName of ['scripts', 'src', 'packages']) {
  const walkTests = (dirPath) => {
    for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      const full = path.join(dirPath, entry.name);
      if (entry.isDirectory()) walkTests(full);
      else if (entry.name.endsWith('.test.mjs')) {
        allRepoTests.push(path.relative(root, full).replaceAll(path.sep, '/'));
      }
    }
  };
  if (fs.existsSync(path.join(root, dirName))) walkTests(path.join(root, dirName));
}
for (const testFile of allRepoTests.sort()) {
  if (!registeredTests.has(testFile)) {
    fail(`Test file "${testFile}" exists in repo but is missing from package.json scripts["check:unit"].`);
  }
}
for (const regFile of registeredTests) {
  if (!fs.existsSync(path.join(root, regFile))) {
    fail(`package.json scripts["check:unit"] references missing test file "${regFile}".`);
  }
}

// Verify all static bare imports/requires across vite.config.js, src/, scripts/, and packages/ are declared in package.json.
const runtimeDeps = new Set(Object.keys(pkg.dependencies || {}));
const allDeclaredDeps = new Set([
  ...runtimeDeps,
  ...Object.keys(pkg.devDependencies || {})
]);
const nodeBuiltins = new Set(builtinModules.map((mod) => mod.replace(/^node:/, '')));
const toPackageName = (specifier) => {
  if (!specifier || specifier.startsWith('.') || specifier.startsWith('/') || specifier.startsWith('node:')) return '';
  if (specifier.startsWith('@')) {
    const parts = specifier.split('/');
    return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : specifier;
  }
  return specifier.split('/')[0];
};
const staticStringValue = (argNode) => {
  if (!argNode) return '';
  if (argNode.type === 'StringLiteral') return argNode.value;
  if (argNode.type === 'TemplateLiteral' && argNode.expressions.length === 0 && argNode.quasis.length === 1) {
    return argNode.quasis[0].value.cooked || '';
  }
  return '';
};
const sourceFilesForDepCheck = ['vite.config.js'];
for (const dirName of ['src', 'scripts', 'packages']) {
  const walkSources = (dirPath) => {
    for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      const full = path.join(dirPath, entry.name);
      if (entry.isDirectory()) walkSources(full);
      else if (/\.(js|jsx|mjs|cjs)$/.test(entry.name)) {
        sourceFilesForDepCheck.push(path.relative(root, full).replaceAll(path.sep, '/'));
      }
    }
  };
  if (fs.existsSync(path.join(root, dirName))) walkSources(path.join(root, dirName));
}
for (const relFile of sourceFilesForDepCheck.sort()) {
  const fullPath = path.join(root, relFile);
  if (!fs.existsSync(fullPath)) continue;
  let ast;
  try {
    ast = parse(fs.readFileSync(fullPath, 'utf8'), { sourceType: 'unambiguous', plugins: ['jsx'] });
  } catch (err) {
    fail(`Failed to parse ${relFile} for dependency audit: ${err.message}`);
    continue;
  }
  const createRequireAliases = new Set(['require']);
  const specifiers = new Set();
  const visit = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(visit); return; }
    if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier' && node.init?.type === 'CallExpression') {
      const calleeName = node.init.callee?.type === 'Identifier' ? node.init.callee.name : '';
      if (calleeName === 'createRequire') createRequireAliases.add(node.id.name);
    }
    if ((node.type === 'ImportDeclaration' || node.type === 'ExportNamedDeclaration' || node.type === 'ExportAllDeclaration') && node.source?.type === 'StringLiteral') {
      specifiers.add(node.source.value);
    } else if (node.type === 'ImportExpression') {
      const spec = staticStringValue(node.source);
      if (spec) specifiers.add(spec);
    } else if (node.type === 'CallExpression') {
      const spec = staticStringValue(node.arguments?.[0]);
      if (spec) {
        const c = node.callee;
        const isDirectReq = c?.type === 'Identifier' && (createRequireAliases.has(c.name) || c.name === 'require');
        const isReqResolve = c?.type === 'MemberExpression' && !c.computed && c.object?.type === 'Identifier'
          && createRequireAliases.has(c.object.name) && c.property?.type === 'Identifier' && c.property.name === 'resolve';
        if (isDirectReq || isReqResolve || c?.type === 'Import') specifiers.add(spec);
      }
    }
    for (const key of Object.keys(node)) {
      if (key === 'loc' || key === 'start' || key === 'end' || key === 'extra') continue;
      visit(node[key]);
    }
  };
  visit(ast.program);
  const isSrcRuntimeFile = relFile.startsWith('src/') && !/\.test\.[cm]?js$/.test(relFile);
  for (const spec of specifiers) {
    const depName = toPackageName(spec);
    if (!depName || nodeBuiltins.has(depName)) continue;
    if (isSrcRuntimeFile && !runtimeDeps.has(depName)) {
      fail(`Runtime frontend file ${relFile} imports non-production dependency "${depName}" via "${spec}" (must be in package.json dependencies).`);
    } else if (!allDeclaredDeps.has(depName)) {
      fail(`Phantom dependency "${depName}" imported via "${spec}" in ${relFile} is not declared in package.json dependencies or devDependencies.`);
    }
  }
}

if (failures.length) {
  console.error(`Repository cleanliness check failed:\n${failures.map((item) => `- ${item}`).join('\n')}`);
  process.exit(1);
}

console.log('Repository cleanliness check passed.');
