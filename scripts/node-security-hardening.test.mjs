import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { stripSetCookieAttributes } from './studio-service/standaloneProviderConnections.js';
import {
  clientIpFromRequest,
  evaluateCors,
  isIpInCidr,
  isLoopbackHostHeader,
  isLoopbackOrPrivateIp,
  truncateNodeJobsPreservingProtected
} from './studio-service/networkSecurity.js';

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
    const tokenFilePath = path.join(dataDir, '.local-workspace-token');
    const persistedToken = (await fs.readFile(tokenFilePath, 'utf8')).trim();
    assert.match(persistedToken, /^[0-9a-f]{64}$/);
    if (process.platform !== 'win32') {
      const st = await fs.stat(tokenFilePath);
      assert.equal(st.mode & 0o777, 0o600);
    }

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

test('Node security helpers enforce IPv6 CIDR, right-to-left XFF, scheme-strict CORS, and active/refund job retention', () => {
  assert.equal(isIpInCidr('2001:db8::abcd', '2001:db8::/32'), true);
  assert.equal(isIpInCidr('2001:db9::1', '2001:db8::/32'), false);
  assert.equal(isLoopbackOrPrivateIp('fc00::1234'), true);
  assert.equal(isLoopbackOrPrivateIp('fd12:3456::1'), true);
  assert.equal(isLoopbackOrPrivateIp('fe80::1'), true);

  // Right-to-left XFF walks past trusted hops and rejects invalid non-IP headers.
  assert.equal(
    clientIpFromRequest({
      socket: { remoteAddress: '10.0.0.5' },
      headers: { 'x-forwarded-for': 'not-an-ip, 203.0.113.9, 10.0.0.2' }
    }, ['10.0.0.0/8']),
    '203.0.113.9'
  );
  assert.equal(
    clientIpFromRequest({
      socket: { remoteAddress: '10.0.0.5' },
      headers: { 'x-forwarded-for': 'garbage-value', 'x-real-ip': 'not-an-ip' }
    }, ['10.0.0.0/8']),
    '10.0.0.5'
  );

  // Scheme-strict CORS prevents plaintext http:// Origin from matching an https:// terminated request.
  const crossScheme = evaluateCors({
    socket: { remoteAddress: '10.0.0.5' },
    headers: {
      origin: 'http://studio.example.com',
      host: 'studio.example.com',
      'x-forwarded-proto': 'https'
    }
  }, { authMode: 'standalone', allowedOrigins: [], trustedProxies: ['10.0.0.0/8'] });
  assert.equal(crossScheme.allowed, false);

  const sameScheme = evaluateCors({
    socket: { remoteAddress: '10.0.0.5' },
    headers: {
      origin: 'https://studio.example.com',
      host: 'studio.example.com',
      'x-forwarded-proto': 'https'
    }
  }, { authMode: 'standalone', allowedOrigins: [], trustedProxies: ['10.0.0.0/8'] });
  assert.equal(sameScheme.allowed, true);

  const retained = truncateNodeJobsPreservingProtected([
    { id: 'done-1', status: 'completed' },
    { id: 'done-2', status: 'failed' },
    { id: 'disp-1', status: 'dispatching' },
    { id: 'refund-1', status: 'canceled', billing: { refundPending: true } }
  ], 1, new Set(['queued', 'dispatching', 'gateway', 'upstream', 'image', 'video', 'saving']));
  assert.deepEqual(retained.map((j) => j.id), ['disp-1', 'refund-1']);

  // Hex IPv4-mapped IPv6, ::ffff:/104 CIDR, bare ::1 host, XFF invalid-hop cutoff, and X-Forwarded-Host rejection
  assert.equal(isLoopbackOrPrivateIp('::ffff:7f00:1'), true);
  assert.equal(isLoopbackOrPrivateIp('0:0:0:0:0:ffff:10.0.0.5'), true);
  assert.equal(isIpInCidr('::ffff:10.1.2.3', '::ffff:10.0.0.0/104'), true);
  assert.equal(isLoopbackHostHeader('::1'), true);
  assert.equal(clientIpFromRequest({
    socket: { remoteAddress: '10.0.0.5' },
    headers: { 'x-forwarded-for': '198.51.100.77, not-an-ip, 10.0.0.9' }
  }, ['10.0.0.0/8']), '10.0.0.5');

  const spoofedForwardedHost = evaluateCors({
    socket: { remoteAddress: '10.0.0.5' },
    headers: {
      origin: 'https://evil.example.com',
      host: 'studio.example.com',
      'x-forwarded-host': 'evil.example.com',
      'x-forwarded-proto': 'https'
    }
  }, { authMode: 'standalone', allowedOrigins: [], trustedProxies: ['10.0.0.0/8'] });
  assert.equal(spoofedForwardedHost.allowed, false);

  const mixedCaseSameOrigin = evaluateCors({
    socket: { remoteAddress: '10.0.0.5' },
    headers: {
      origin: 'https://Studio.Example.com',
      host: 'studio.example.com',
      'x-forwarded-proto': 'https'
    }
  }, { authMode: 'standalone', allowedOrigins: [], trustedProxies: ['10.0.0.0/8'] });
  assert.equal(mixedCaseSameOrigin.allowed, true);
});

test('Node local runtime blocks manual client SSRF targets and preserves protected jobs on disk with 0600 permissions', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-node-ssrf-disk-'));
  const child = spawn(process.execPath, ['scripts/image-agent-studio-history-service.mjs'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: '0',
      STUDIO_AUTH_MODE: 'local',
      STUDIO_DATA_DIR: dataDir,
      STUDIO_JOB_LIMIT: '1',
      STUDIO_ALLOW_PRIVATE_PROVIDER_URLS: 'false'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let baseUrl = '';
  const stderr = [];
  child.stderr.on('data', (d) => stderr.push(d.toString()));
  try {
    baseUrl = await new Promise((resolve, reject) => {
      let buf = '';
      const timer = setTimeout(() => reject(new Error(`Timeout: ${buf} ${stderr.join('')}`)), 10_000);
      child.stdout.on('data', (chunk) => {
        buf += chunk.toString();
        const match = buf.match(/listening on (http:\/\/[^\s]+)/);
        if (match) {
          clearTimeout(timer);
          resolve(new URL(match[1]).origin);
        }
      });
    });

    const localUserKey = createHash('sha256').update('local:local-browser-client').digest('hex');
    const userDir = path.join(dataDir, 'users', localUserKey);
    const jobsPath = path.join(userDir, 'jobs.json');
    const { atomicWriteJson } = await import('./studio-service/jsonFiles.js');
    await fs.mkdir(userDir, { recursive: true });
    await atomicWriteJson(jobsPath, [
      { id: 'done-old', status: 'completed', prompt: 'old' },
      { id: 'disp-disk', status: 'dispatching', prompt: 'active', updatedAt: new Date().toISOString() },
      { id: 'refund-disk', status: 'canceled', prompt: 'refund', billing: { refundPending: true } }
    ]);
    if (process.platform !== 'win32') {
      assert.equal((await fs.stat(jobsPath)).mode & 0o777, 0o600);
    }

    const listRes = await fetch(`${baseUrl}/studio-api/generation-jobs`, {
      headers: { Authorization: 'Bearer local-browser-client' }
    });
    assert.equal(listRes.status, 200);
    const listData = await listRes.json();
    assert.deepEqual(listData.jobs.map((j) => j.id), ['disp-disk', 'refund-disk']);

    const ssrfRes = await fetch(`${baseUrl}/studio-api/model-sync`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer local-browser-client',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        apiKey: 'test-key',
        providerId: 'openai-compatible',
        gatewayBaseUrl: 'http://169.254.169.254/latest/meta-data/'
      })
    });
    assert.equal(ssrfRes.status, 400);
    const ssrfBody = await ssrfRes.json();
    assert.equal(ssrfBody.error, 'INVALID_PROVIDER_URL');

    const corsPreflight = await fetch(`${baseUrl}/studio-api/history`, {
      method: 'OPTIONS',
      headers: { Origin: baseUrl }
    });
    assert.match(String(corsPreflight.headers.get('access-control-allow-headers') || ''), /X-Client-Request-ID/i);
  } finally {
    child.kill('SIGTERM');
    await fs.rm(dataDir, { recursive: true, force: true }).catch(() => {});
  }
});
