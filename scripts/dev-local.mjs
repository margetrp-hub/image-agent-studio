import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const serverGoDir = path.join(root, 'apps', 'server-go');
const checkOnly = process.argv.includes('--check');
const backendHost = '127.0.0.1';
const backendPort = process.env.STUDIO_HISTORY_PORT || '8787';
const vitePort = process.env.VITE_PORT || '5173';
const dataDir = process.env.STUDIO_DATA_DIR || path.join(root, '.image-sub2api-studio-data');

function detectGoExecutable() {
  const candidates = [
    process.env.STUDIO_GO_BIN,
    process.env.GO_BIN,
    'go',
    process.platform === 'win32' ? 'C:\\Program Files\\Go\\bin\\go.exe' : '/usr/local/go/bin/go'
  ].filter(Boolean);
  for (const bin of candidates) {
    try {
      execFileSync(bin, ['version'], { stdio: 'ignore' });
      return bin;
    } catch {
      // try next candidate
    }
  }
  return '';
}

function buildGoEnv(goBin) {
  const env = { ...process.env };
  if (path.isAbsolute(goBin)) {
    const binDir = path.dirname(goBin);
    const goRoot = path.dirname(binDir);
    env.GOROOT = env.GOROOT || goRoot;
    env.PATH = `${binDir}${path.delimiter}${env.PATH || ''}`;
  }
  return env;
}

const backendEnv = {
  ...process.env,
  STUDIO_RUNTIME_MODE: process.env.STUDIO_RUNTIME_MODE || 'production',
  STUDIO_AUTH_MODE: process.env.STUDIO_AUTH_MODE || 'local',
  STUDIO_ALLOW_PRIVATE_PROVIDER_URLS: process.env.STUDIO_ALLOW_PRIVATE_PROVIDER_URLS || 'true',
  STUDIO_HISTORY_HOST: backendHost,
  STUDIO_HISTORY_PORT: backendPort,
  STUDIO_DATA_DIR: dataDir,
  STUDIO_LIBRARY_DIR: path.join(root, 'public'),
  STUDIO_LIBRARY_ASSET_DIR: path.join(root, 'public', 'image-library'),
  STUDIO_ALLOWED_ORIGINS: Array.from(new Set([
    `http://127.0.0.1:${vitePort}`,
    `http://localhost:${vitePort}`,
    ...String(process.env.STUDIO_ALLOWED_ORIGINS || '')
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)
  ])).join(',')
};

const goBin = detectGoExecutable();
const children = [];
let shuttingDown = false;

function stopChild(child) {
  if (!child || child.exitCode !== null || child.killed) return;
  if (process.platform === 'win32') {
    try {
      execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      return;
    } catch {
      // fall through
    }
  }
  child.kill('SIGTERM');
}

function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) stopChild(child);
  setTimeout(() => process.exit(exitCode), 250).unref();
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

let backendProc;
if (goBin) {
  const goEnv = { ...buildGoEnv(goBin), ...backendEnv };
  console.log(`[dev:local] Starting pure-Go server on http://${backendHost}:${backendPort} ...`);
  backendProc = spawn(goBin, ['run', './cmd/studio-server'], {
    cwd: serverGoDir,
    env: goEnv,
    stdio: 'inherit'
  });
} else {
  console.log(`[dev:local] Go toolchain not found; falling back to Node history service on http://${backendHost}:${backendPort} ...`);
  backendProc = spawn(process.execPath, [path.join(root, 'scripts', 'image-agent-studio-history-service.mjs')], {
    cwd: root,
    env: backendEnv,
    stdio: 'inherit'
  });
}
children.push(backendProc);

backendProc.on('exit', (code) => {
  if (!shuttingDown) shutdown(code ?? 1);
});

async function waitForHealth() {
  const url = `http://${backendHost}:${backendPort}/studio-api/health`;
  const startedAt = Date.now();
  const deadline = startedAt + 90_000;
  let nextHintAt = startedAt + 6_000;
  while (Date.now() < deadline) {
    if (backendProc.exitCode !== null) {
      throw new Error(`Backend process exited early with code ${backendProc.exitCode}`);
    }
    try {
      const resp = await fetch(url);
      if (resp.ok) {
        const data = await resp.json();
        if (data?.ok) return data;
      }
    } catch {
      // keep polling
    }
    if (goBin && Date.now() >= nextHintAt) {
      console.log('[dev:local] Waiting for pure-Go server compilation (first run compiles SQLite WAL and may take ~30s)...');
      nextHintAt = Date.now() + 8_000;
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Backend failed to pass healthcheck at ${url}`);
}

try {
  const health = await waitForHealth();
  console.log(`[dev:local] Backend ready (runtime=${health.runtime || 'node'}, authMode=${health.authMode || backendEnv.STUDIO_AUTH_MODE}).`);
  if (checkOnly) {
    shutdown(0);
  } else {
    const viteBin = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js');
    if (!fs.existsSync(viteBin)) {
      throw new Error('Vite is missing. Run npm ci first.');
    }
    const viteProc = spawn(process.execPath, [viteBin, '--host', '127.0.0.1', '--port', vitePort], {
      cwd: root,
      env: {
        ...process.env,
        STUDIO_DEV_LOCAL: 'true',
        STUDIO_AUTH_MODE: backendEnv.STUDIO_AUTH_MODE,
        STUDIO_HISTORY_BASE_URL: `http://${backendHost}:${backendPort}`,
        VITE_STUDIO_GATEWAY_PROXY: 'false',
        VITE_STUDIO_STANDALONE: process.env.VITE_STUDIO_STANDALONE || (backendEnv.STUDIO_AUTH_MODE === 'standalone' ? 'true' : 'false'),
        VITE_DEV_LOCAL_RUNTIME: 'true'
      },
      stdio: 'inherit'
    });
    children.push(viteProc);
    viteProc.on('exit', (code) => {
      if (!shuttingDown) shutdown(code ?? 1);
    });
    console.log(`\n  Studio URL: http://127.0.0.1:${vitePort}/studio.html`);
    if (backendEnv.STUDIO_AUTH_MODE === 'standalone') {
      console.log(`  Admin URL:  http://127.0.0.1:${vitePort}/admin.html`);
      console.log('  Standalone setup: configure STUDIO_MASTER_KEY or run `npm run auth:create-admin` after bootstrap.\n');
    } else {
      console.log('');
    }
  }
} catch (error) {
  console.error(`[dev:local] ${error.message}`);
  shutdown(1);
}
