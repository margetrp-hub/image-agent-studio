import { loadOpsEnv, parseOpsCliArgs } from './ops-env.mjs';

const { quickstartOnly } = parseOpsCliArgs();
loadOpsEnv(process.cwd(), { quickstartOnly });
const rawBindHost = String(process.env.STUDIO_BIND_HOST || '').trim();
const defaultHost = rawBindHost && rawBindHost !== '0.0.0.0' && rawBindHost !== '::' ? rawBindHost : '127.0.0.1';
const normalizedDefaultHost = defaultHost.includes(':') && !defaultHost.startsWith('[') ? `[${defaultHost}]` : defaultHost;
const baseUrl = String(process.env.STUDIO_PUBLIC_BASE_URL || process.env.STUDIO_BASE_URL || `http://${normalizedDefaultHost}:${process.env.STUDIO_PORT || '8080'}`).replace(/\/+$/, '');
const historyBaseUrl = String(process.env.STUDIO_HISTORY_BASE_URL || `${baseUrl}`).replace(/\/+$/, '');
const rawBasePath = String(process.env.STUDIO_BASE_PATH || '/studio/').trim() || '/studio/';
const studioBasePath = rawBasePath === '/' ? '/' : `/${rawBasePath.replace(/^\/+|\/+$/g, '')}/`;

async function assertFetch(url, matcher, label) {
  const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
  const text = await response.text();
  if (!response.ok || !matcher(response, text)) {
    throw new Error(`${label} check failed: ${url}\nHTTP ${response.status}\n${text.slice(0, 1000)}`);
  }
  return { status: response.status, text };
}

const studio = await assertFetch(
  `${baseUrl}${studioBasePath}`,
  (_response, text) => text.includes('studio-assets') || text.includes('studio-root'),
  'Studio page'
);
const health = await assertFetch(
  `${historyBaseUrl}/studio-api/health`,
  (_response, text) => text.includes('"ok":true'),
  'History service health'
);

console.log(JSON.stringify({
  ok: true,
  baseUrl,
  studioBasePath,
  historyBaseUrl,
  studioStatus: studio.status,
  health: JSON.parse(health.text)
}, null, 2));
