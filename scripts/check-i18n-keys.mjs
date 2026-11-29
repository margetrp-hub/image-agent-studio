import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dictionaries } from '../src/studio/i18n.js';
import { QUICK_PROVIDER_PRESETS, STARTER_PROMPT_PRESETS } from '../src/studio/providers/presets.js';
import { IMAGE_PROVIDER_REGISTRY } from '../src/studio/providers/registry.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sourceDirs = ['src'];
const sourceExtensions = new Set(['.js', '.jsx']);

function flattenKeys(value, prefix = '', output = new Set()) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    if (prefix) output.add(prefix);
    return output;
  }

  for (const [key, child] of Object.entries(value)) {
    const nextPrefix = prefix ? `${prefix}.${key}` : key;
    flattenKeys(child, nextPrefix, output);
  }

  return output;
}

function walkFiles(dir, files = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(fullPath, files);
    } else if (sourceExtensions.has(path.extname(entry.name))) {
      files.push(fullPath);
    }
  }
  return files;
}

function collectLiteralTranslatorKeys(filePath) {
  const source = fs.readFileSync(filePath, 'utf8');
  const keys = [];
  const matcher = /\bt\(\s*(['"])([^'"]+)\1/g;
  let match;
  while ((match = matcher.exec(source))) {
    keys.push({
      key: match[2],
      file: path.relative(root, filePath).replaceAll(path.sep, '/')
    });
  }
  return keys;
}

const languageNames = Object.keys(dictionaries);
const flattenedByLanguage = new Map(
  languageNames.map((language) => [language, flattenKeys(dictionaries[language])])
);

const problems = [];
const referenceLanguage = 'zh-CN';
const referenceKeys = flattenedByLanguage.get(referenceLanguage);

if (!referenceKeys) {
  problems.push(`Missing reference language dictionary: ${referenceLanguage}`);
}

for (const language of languageNames) {
  if (language === referenceLanguage) continue;
  const keys = flattenedByLanguage.get(language);
  for (const key of referenceKeys || []) {
    if (!keys.has(key)) {
      problems.push(`${language} is missing key: ${key}`);
    }
  }
  for (const key of keys) {
    if (!referenceKeys?.has(key)) {
      problems.push(`${language} has extra key not present in ${referenceLanguage}: ${key}`);
    }
  }
}

const literalKeys = sourceDirs
  .flatMap((dir) => walkFiles(path.join(root, dir)))
  .flatMap(collectLiteralTranslatorKeys);

const dynamicRequiredKeys = [
  ...QUICK_PROVIDER_PRESETS.map((preset) => ({ key: preset.labelKey, file: 'src/studio/providers/presets.js' })),
  ...STARTER_PROMPT_PRESETS.flatMap((preset) => [
    { key: preset.titleKey, file: 'src/studio/providers/presets.js' },
    { key: preset.promptKey, file: 'src/studio/providers/presets.js' }
  ]),
  ...IMAGE_PROVIDER_REGISTRY.map((provider) => ({ key: `providers.${provider.id}`, file: 'src/studio/providers/registry.js' }))
];

for (const { key, file } of [...literalKeys, ...dynamicRequiredKeys]) {
  for (const language of languageNames) {
    if (!flattenedByLanguage.get(language)?.has(key)) {
      problems.push(`${file} references i18n key '${key}' but ${language} does not define it`);
    }
  }
}

const zhAllowEnglishKeys = new Set([
  'app.title',
  'app.brand',
  'language.switchTo',
  'mode.mask',
  'accountBilling.kicker',
  'presets.openai',
  'presets.gemini',
  'presets.xai',
  'presets.openrouter',
  'presets.newapi',
  'presets.sub2api',
  'rail.brand',
  'rail.serverManaged',
  'composer.videoModelDefault',
  'settings.videoGatewayPlaceholder',
  'errors.forbidden',
  'errors.unauthorized',
  'errors.notFound',
  'errors.timeout',
  'errors.rateLimited'
]);

function getNestedValue(obj, dottedKey) {
  return dottedKey.split('.').reduce((acc, part) => (acc && typeof acc === 'object' ? acc[part] : undefined), obj);
}

for (const key of flattenedByLanguage.get('zh-CN') || []) {
  if (zhAllowEnglishKeys.has(key)) continue;
  const val = getNestedValue(dictionaries['zh-CN'], key);
  if (typeof val !== 'string') continue;
  const stripped = val.replace(/\{[a-zA-Z0-9_]+\}/g, '').trim();
  if (stripped && /^[\x00-\x7F]+$/.test(stripped) && /[A-Za-z]{3,}/.test(stripped)) {
    problems.push(`zh-CN value for '${key}' appears to be untranslated English: ${JSON.stringify(val)}`);
  }
}

const bareChineseDictionaryAndParserAllowlist = new Set([
  'src/studio/i18n.js',
  'src/studio/providers/presets.js',
  'src/studio/generation/modelSync.js',
  'src/studio/errors/catalog.js',
  'src/studio/errors/translations.js',
  'src/studio/util/billing.js',
  'src/studio/util/recipes.js',
  'src/studio/util/share.js',
  'src/studio/util/studioHelpers.js',
  'src/studio/util/templates.js',
  'src/studio/util/videoOptions.js',
  'src/studio/util/imageOptions.js',
  'src/studio/util/library.js',
  'src/studio/util/resultFiles.js',
  'src/studio/util/historyView.js',
  'src/studio/util/generationJobs.js',
  'src/studio/api/promptAssistantMethods.js',
  'src/studio/providers/platformCatalog.js',
  'src/studio/runtime/studioShared.js',
  'src/studio/components/inspirationUploadDialog.jsx',
  'src/studio/components/promptTools.jsx'
]);

function collectStudioJsFiles(dir, out = []) {
  for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = path.join(dir, entry.name).replaceAll(path.sep, '/');
    if (entry.isDirectory()) collectStudioJsFiles(rel, out);
    else if (/\.(js|jsx)$/.test(entry.name) && !/\.(test|contract)\./.test(entry.name)) out.push(rel);
  }
  return out;
}

const bareChineseGuardFiles = [
  'src/studioLogin.js',
  'src/studio.jsx',
  ...collectStudioJsFiles('src/studio').filter((rel) => !bareChineseDictionaryAndParserAllowlist.has(rel)).sort()
];

for (const relativeFile of bareChineseGuardFiles) {
  let content = fs.readFileSync(path.join(root, relativeFile), 'utf8');
  content = content
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1')
    .replace(/\bfallbackTranslate\(\s*t\s*,\s*(['"])[^'"]+\1\s*,\s*(['"])(?:\\.|[^\\])*?\2/g, 'fallbackTranslate(t, $1_$1, ""')
    .replace(/\b(?:t|tr|translate)\(\s*(['"`])[^'"`]+\1\s*,\s*(['"])(?:\\.|[^\\])*?\2/g, 't($1_$1, ""');
  content.split(/\r?\n/).forEach((line, index) => {
    const match = line.match(/(['"`])[^'"`\n]*[\u4e00-\u9fff]+[^'"`\n]*\1/g);
    if (match) {
      problems.push(`${relativeFile}:${index + 1} contains unlocalized Chinese string literal outside translator fallback: ${match.join(' ')}`);
    }
  });
}

if (problems.length) {
  console.error(`i18n key check failed with ${problems.length} problem(s):`);
  for (const problem of problems) {
    console.error(`- ${problem}`);
  }
  process.exit(1);
}

console.log(`i18n key check passed: ${languageNames.join(', ')} dictionaries cover ${literalKeys.length} literal t() calls, ${dynamicRequiredKeys.length} dynamic preset/provider keys, and ${bareChineseGuardFiles.length} bare-Chinese-guarded files.`);
