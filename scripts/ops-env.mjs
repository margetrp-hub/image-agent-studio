import fs from 'node:fs';
import path from 'node:path';

export function parseEnvFile(body) {
  const result = {};
  for (const rawLine of String(body || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const normalized = line.startsWith('export ') ? line.slice(7).trim() : line;
    const eqIndex = normalized.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = normalized.slice(0, eqIndex).trim();
    let value = normalized.slice(eqIndex + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (key) result[key] = value;
  }
  return result;
}

export function parseOpsCliArgs(argv = process.argv.slice(2)) {
  const quickstartOnly = argv.includes('--quickstart');
  const positionalArgs = argv.filter((arg) => arg !== '--quickstart');
  return { quickstartOnly, positionalArgs };
}

export function buildQuickstartSubprocessArgs(scriptPath, quickstartOnly = false) {
  return quickstartOnly ? [scriptPath, '--quickstart'] : [scriptPath];
}

export function loadOpsEnv(cwd = process.cwd(), options = {}) {
  const { quickstartOnly = false } = options || {};
  const quickstartRel = path.join('deploy', 'quickstart', '.env.quickstart');
  const candidates = [
    process.env.STUDIO_ENV_FILE,
    quickstartOnly ? '' : (fs.existsSync(path.join(cwd, '.env')) ? '.env' : ''),
    fs.existsSync(path.join(cwd, quickstartRel)) ? quickstartRel : ''
  ].filter(Boolean);
  for (const rel of candidates) {
    const abs = path.isAbsolute(rel) ? rel : path.join(cwd, rel);
    if (!fs.existsSync(abs)) continue;
    const parsed = parseEnvFile(fs.readFileSync(abs, 'utf8'));
    for (const [k, v] of Object.entries(parsed)) {
      if (process.env[k] === undefined || process.env[k] === '') {
        process.env[k] = v;
      }
    }
    break;
  }
  return process.env;
}

export function resolveExplicitApiBaseUrl(env = process.env) {
  const explicit = env.STUDIO_HISTORY_BASE_URL || env.STUDIO_API_BASE_URL || env.STUDIO_PUBLIC_BASE_URL || env.STUDIO_BASE_URL || '';
  return String(explicit).trim().replace(/\/+$/, '');
}

export async function fetchStudioEndpoint(pathname, init = {}, env = process.env) {
  const explicit = resolveExplicitApiBaseUrl(env);
  if (explicit) {
    const response = await fetch(`${explicit}${pathname}`, init);
    return { baseUrl: explicit, response };
  }
  const primary = `http://127.0.0.1:${env.STUDIO_PORT || '8080'}`;
  try {
    const response = await fetch(`${primary}${pathname}`, init);
    return { baseUrl: primary, response };
  } catch (error) {
    const fallback = `http://127.0.0.1:${env.STUDIO_HISTORY_PORT || '8787'}`;
    try {
      const response = await fetch(`${fallback}${pathname}`, init);
      return { baseUrl: fallback, response };
    } catch {
      throw error;
    }
  }
}
