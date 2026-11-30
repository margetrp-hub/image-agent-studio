import fs from 'node:fs/promises';
import path from 'node:path';
import { fetchStudioEndpoint, loadOpsEnv, parseOpsCliArgs } from './ops-env.mjs';

const { quickstartOnly } = parseOpsCliArgs();
loadOpsEnv(process.cwd(), { quickstartOnly });
const token = process.env.STUDIO_BACKUP_TOKEN || process.env.STUDIO_API_TOKEN || process.env.STUDIO_AUTH_TOKEN || '';
const outputDir = path.resolve(process.env.STUDIO_BACKUP_DIR || 'backups');

if (!token) {
  throw new Error('Set STUDIO_BACKUP_TOKEN (or define it in .env) before running backup.');
}

const { response } = await fetchStudioEndpoint('/studio-api/backup', {
  headers: { Authorization: `Bearer ${token}` },
  signal: AbortSignal.timeout(120000)
});
const text = await response.text();
if (!response.ok) {
  throw new Error(`Backup failed: HTTP ${response.status}\n${text.slice(0, 1000)}`);
}

let payload;
try {
  payload = JSON.parse(text);
} catch {
  throw new Error(`Backup response was not JSON.\n${text.slice(0, 1000)}`);
}

await fs.mkdir(outputDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const filePath = path.join(outputDir, `image-agent-studio-backup-${stamp}.json`);
await fs.writeFile(filePath, JSON.stringify(payload, null, 2));

console.log(JSON.stringify({
  ok: true,
  filePath,
  counts: payload.counts || {},
  serviceVersion: payload.serviceVersion || ''
}, null, 2));
