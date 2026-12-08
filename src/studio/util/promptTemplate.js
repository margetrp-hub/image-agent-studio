// Helpers for extracting `{argument name="..." default="..."}` prompt template
// placeholders, applying user-supplied parameter values, and producing clean
// human-readable card summaries from raw JSON or template-tagged prompts.

const ARGUMENT_TOKEN_PATTERN = /\{argument\b([^}]*)\}/gi;
const TECHNICAL_PREFIX_PATTERN = /^(?:\s*(?:\[(?:中文|English|CORE TASK|TASK|PROMPT|ROOT PROMPT)\]|<\/?instructions>|GPT-Image-2 prompt:\s*(?:please automatically generate\b[^:.]*[:.]\s*)?))+/i;

function unescapeArgAttr(raw) {
  return String(raw || '').replace(/\\(["'])/g, '$1').trim();
}

function readArgAttr(attrs, key) {
  const escapedRe = new RegExp(`\\b${key}\\s*=\\s*\\\\"([\\s\\S]*?)\\\\"`, 'i');
  const doubleRe = new RegExp(`\\b${key}\\s*=\\s*"((?:[^"\\\\]|\\\\.)*)"`, 'i');
  const singleRe = new RegExp(`\\b${key}\\s*=\\s*'((?:[^'\\\\]|\\\\.)*)'`, 'i');
  const match = attrs.match(escapedRe) || attrs.match(doubleRe) || attrs.match(singleRe);
  return match ? unescapeArgAttr(match[1]) : '';
}

export function extractPromptTemplateArgs(text) {
  const source = String(text || '');
  if (!source.includes('{argument')) return [];
  const seen = new Map();
  let match;
  ARGUMENT_TOKEN_PATTERN.lastIndex = 0;
  while ((match = ARGUMENT_TOKEN_PATTERN.exec(source)) !== null) {
    const attrs = match[1] || '';
    const name = readArgAttr(attrs, 'name');
    if (!name) continue;
    const defaultValue = readArgAttr(attrs, 'default');
    if (!seen.has(name)) {
      seen.set(name, { name, defaultValue });
    } else if (!seen.get(name).defaultValue && defaultValue) {
      seen.get(name).defaultValue = defaultValue;
    }
  }
  return [...seen.values()];
}

export function applyPromptTemplateArgs(text, values = {}) {
  const source = String(text || '');
  if (!source.includes('{argument')) return source;
  return source.replace(ARGUMENT_TOKEN_PATTERN, (_full, attrs = '') => {
    const name = readArgAttr(attrs, 'name');
    if (!name) return '';
    const defaultValue = readArgAttr(attrs, 'default');
    const custom = Object.prototype.hasOwnProperty.call(values, name)
      ? String(values[name] ?? '').trim()
      : '';
    const resolved = custom || defaultValue || name;
    const usesEscapedQuotes = /\\"/.test(attrs);
    return usesEscapedQuotes ? resolved.replace(/(?<!\\)"/g, '\\"') : resolved;
  });
}

function summarizeJsonPrompt(raw) {
  const trimmed = String(raw || '').trim();
  const pickReadable = (value) => applyPromptTemplateArgs(String(value || '')).replace(/\s+/g, ' ').trim();
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const candidateKeys = ['subject', 'title', 'type', 'theme', 'scene', 'style', 'background'];
      const parts = [];
      for (const key of candidateKeys) {
        const val = parsed[key];
        if (typeof val === 'string') {
          const clean = pickReadable(val);
          if (clean && !parts.includes(clean)) parts.push(clean);
        } else if (val && typeof val === 'object' && typeof val.subject === 'string') {
          const clean = pickReadable(val.subject);
          if (clean && !parts.includes(clean)) parts.push(clean);
        }
        if (parts.length >= 3) break;
      }
      if (!parts.length && parsed.header && typeof parsed.header === 'object') {
        for (const val of Object.values(parsed.header)) {
          if (typeof val === 'string') {
            const clean = pickReadable(val);
            if (clean) parts.push(clean);
          }
          if (parts.length >= 2) break;
        }
      }
      if (parts.length) return parts.join(' · ');
    }
  } catch {
    // Partial / template JSON (such as 160-char summaries or unescaped arguments).
  }

  const kvPairs = [];
  const kvRegex = /"(subject|title|type|theme|scene|style|headline|logo|subtitle)"\s*:\s*"((?:[^"\\]|\\.)*)"/gi;
  let kvMatch;
  while ((kvMatch = kvRegex.exec(trimmed)) !== null) {
    const clean = pickReadable(kvMatch[2].replace(/\\"/g, '"'));
    if (clean && !kvPairs.includes(clean)) kvPairs.push(clean);
    if (kvPairs.length >= 3) break;
  }
  if (kvPairs.length) return kvPairs.join(' · ');

  const anyStringRegex = /"[a-zA-Z0-9_-]+"\s*:\s*"((?:[^"\\]|\\.){3,80})"/g;
  while ((kvMatch = anyStringRegex.exec(trimmed)) !== null) {
    const clean = pickReadable(kvMatch[1].replace(/\\"/g, '"'));
    if (clean && !kvPairs.includes(clean)) kvPairs.push(clean);
    if (kvPairs.length >= 3) break;
  }
  if (kvPairs.length) return kvPairs.join(' · ');

  return trimmed.replace(/[{}\[\]"]+/g, ' ').replace(/\s+/g, ' ').trim();
}

export function readablePromptSummary(rawPrompt) {
  const raw = String(rawPrompt || '').trim();
  if (!raw) return '';
  const stripped = raw.replace(TECHNICAL_PREFIX_PATTERN, '').trim();
  const target = stripped || raw;
  if (target.startsWith('{') || /^\[\s*(?:\{|"|\[|\d|true|false|null)/.test(target)) {
    return summarizeJsonPrompt(target);
  }
  const filled = applyPromptTemplateArgs(target);
  return filled.replace(/<\/?instructions>/gi, '').replace(/\s+/g, ' ').trim();
}
