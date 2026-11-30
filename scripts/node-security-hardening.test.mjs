import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { stripSetCookieAttributes } from './studio-service/standaloneProviderConnections.js';

async function freePort() {
  const srv = net.createServer();
  srv.listen(0, '127.0.0.1');
  await once(srv, 'listening');
  const port = srv.address().port;
  await new Promise((resolve) => srv.close(resolve));
  return port;
}

async function waitForHealth(baseUrl) {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/studio-api/health`);
      if (res.ok) return;
    } catch {
      // retry until ready
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out waiting for health on ${baseUrl}`);
}

test('stripSetCookieAttributes strips cookie attributes and preserves multi-cookie pairs', () => {
  const headers = new Headers();
  headers.append('set-cookie', 'session=tok-123; Path=/; Expires=Wed, 21 Oct 2026 07:28:00 GMT; HttpOnly; SameSite=Lax');
  headers.append('set-cookie', 'csrf=xyz-789; Path=/; Secure');
  assert.equal(stripSetCookieAttributes(headers), 'session=tok-123; csrf=xyz-789');

  const fallbackHeaders = {
    get(name) {
      return name === 'set-cookie'
        ? 'sid=alpha; Path=/; Expires=Wed, 21 Oct 2026 07:28:00 GMT; HttpOnly, cid=beta; Secure'
        : '';
    }
  };
  assert.equal(stripSetCookieAttributes(fallbackHeaders), 'sid=alpha; cid=beta');
});

test('Node local 0.0.0.0 service enforces loopback/Host guard, strict CORS, and persistent .local-workspace-token', async () => {
  const root = process.cwd();
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'node-sec-guard-'));
  const port = await freePort();
  const child = spawn(process.execPath, ['scripts/image-agent-studio-history-service.mjs'], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      STUDIO_HISTORY_PORT: String(port),
      STUDIO_HISTORY_HOST: '0.0.0.0',
      STUDIO_AUTH_MODE: 'local',
      STUDIO_DATA_DIR: dataDir,
      STUDIO_ALLOWED_ORIGINS: `http://localhost:${port},https://studio.example.com`
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  try {
    await waitForHealth(`http://127.0.0.1:${port}`);
    const persistedToken = (await fs.readFile(path.join(dataDir, '.local-workspace-token'), 'utf8')).trim();
    assert.match(persistedToken, /^[0-9a-f]{64}$/);

    const unauthRes = await fetch(`http://127.0.0.1:${port}/studio-api/history?limit=1`, {
      headers: { Authorization: 'Bearer wrong-token' }
    });
    assert.equal(unauthRes.status, 401);

    const authRes = await fetch(`http://127.0.0.1:${port}/studio-api/history?limit=1`, {
      headers: { Authorization: `Bearer ${persistedToken}` }
    });
    assert.equal(authRes.status, 200);

    const spoofedCorsRes = await fetch(`http://127.0.0.1:${port}/studio-api/health`, {
      headers: {
        Origin: 'https://evil.example.com',
        'X-Forwarded-Host': 'evil.example.com'
      }
    });
    assert.equal(spoofedCorsRes.status, 403);
  } finally {
    child.kill('SIGTERM');
    await fs.rm(dataDir, { recursive: true, force: true }).catch(() => {});
  }
});

test('Node zero-config 0.0.0.0 local container allows loopback Host and blocks non-loopback Host DNS rebinding', async () => {
  const root = process.cwd();
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'node-zero-guard-'));
  const port = await freePort();
  const child = spawn(process.execPath, ['scripts/image-agent-studio-history-service.mjs'], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      STUDIO_HISTORY_PORT: String(port),
      STUDIO_HISTORY_HOST: '0.0.0.0',
      STUDIO_AUTH_MODE: 'local',
      STUDIO_DATA_DIR: dataDir,
      STUDIO_ALLOWED_ORIGINS: `http://localhost:${port},http://127.0.0.1:${port}`
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  try {
    await waitForHealth(`http://127.0.0.1:${port}`);
    const loopbackRes = await fetch(`http://localhost:${port}/studio-api/history?limit=1`, {
      headers: { Authorization: 'Bearer local-zero-client' }
    });
    assert.equal(loopbackRes.status, 200);

    const evilHostStatus = await new Promise((resolve, reject) => {
      const req = http.request({
        host: '127.0.0.1',
        port,
        path: '/studio-api/history?limit=1',
        method: 'GET',
        headers: {
          Host: `evil.example.com:${port}`,
          Authorization: 'Bearer local-zero-client'
        }
      }, (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode));
      });
      req.on('error', reject);
      req.end();
    });
    assert.equal(evilHostStatus, 401);
  } finally {
    child.kill('SIGTERM');
    await fs.rm(dataDir, { recursive: true, force: true }).catch(() => {});
  }
});
