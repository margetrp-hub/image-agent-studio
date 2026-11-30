import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildQuickstartSubprocessArgs, loadOpsEnv, parseEnvFile, parseOpsCliArgs } from './ops-env.mjs';

const trackedKeys = ['STUDIO_ENV_FILE', 'STUDIO_PORT', 'STUDIO_GATEWAY_TYPE', 'STUDIO_AUTH_MODE', 'AI_GATEWAY_BASE_URL'];

function withCleanEnv(fn) {
  const backup = Object.fromEntries(trackedKeys.map((k) => [k, process.env[k]]));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ias-ops-env-'));
  fs.mkdirSync(path.join(dir, 'deploy', 'quickstart'), { recursive: true });
  for (const k of trackedKeys) delete process.env[k];
  try {
    fn(dir);
  } finally {
    for (const k of trackedKeys) {
      if (backup[k] === undefined) delete process.env[k];
      else process.env[k] = backup[k];
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('loadOpsEnv selects root .env ahead of quickstart env and preserves non-empty process.env', () => {
  withCleanEnv((dir) => {
    process.env.STUDIO_GATEWAY_TYPE = 'existing-env';
    fs.writeFileSync(path.join(dir, '.env'), 'STUDIO_PORT=9000\nSTUDIO_GATEWAY_TYPE=sub2api\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'deploy', 'quickstart', '.env.quickstart'), 'STUDIO_PORT=8080\nSTUDIO_AUTH_MODE=local\n', 'utf8');
    const loaded = loadOpsEnv(dir);
    assert.equal(loaded.STUDIO_PORT, '9000');
    assert.equal(loaded.STUDIO_GATEWAY_TYPE, 'existing-env');
    assert.equal(loaded.STUDIO_AUTH_MODE, undefined);
  });
});

test('loadOpsEnv falls back to quickstart env when root .env is absent', () => {
  withCleanEnv((dir) => {
    fs.writeFileSync(path.join(dir, 'deploy', 'quickstart', '.env.quickstart'), 'STUDIO_PORT=8082\nSTUDIO_AUTH_MODE=local\n', 'utf8');
    const loaded = loadOpsEnv(dir);
    assert.equal(loaded.STUDIO_PORT, '8082');
    assert.equal(loaded.STUDIO_AUTH_MODE, 'local');
  });
});

test('loadOpsEnv ignores root .env when quickstartOnly is true', () => {
  withCleanEnv((dir) => {
    fs.writeFileSync(path.join(dir, '.env'), 'STUDIO_PORT=9999\nAI_GATEWAY_BASE_URL=https://root.example\n', 'utf8');
    const loadedWithoutQuickstart = loadOpsEnv(dir, { quickstartOnly: true });
    assert.equal(loadedWithoutQuickstart.STUDIO_PORT, undefined);
    assert.equal(loadedWithoutQuickstart.AI_GATEWAY_BASE_URL, undefined);

    fs.writeFileSync(path.join(dir, 'deploy', 'quickstart', '.env.quickstart'), 'STUDIO_PORT=8081\nSTUDIO_AUTH_MODE=local\n', 'utf8');
    const loadedWithQuickstart = loadOpsEnv(dir, { quickstartOnly: true });
    assert.equal(loadedWithQuickstart.STUDIO_PORT, '8081');
    assert.equal(loadedWithQuickstart.STUDIO_AUTH_MODE, 'local');
    assert.equal(loadedWithQuickstart.AI_GATEWAY_BASE_URL, undefined);
  });
});

test('loadOpsEnv prioritizes explicit STUDIO_ENV_FILE even when quickstartOnly is true', () => {
  withCleanEnv((dir) => {
    const customEnv = path.join(dir, 'custom.env');
    fs.writeFileSync(customEnv, 'STUDIO_PORT=7777\nSTUDIO_AUTH_MODE=gateway\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'deploy', 'quickstart', '.env.quickstart'), 'STUDIO_PORT=8080\n', 'utf8');
    process.env.STUDIO_ENV_FILE = customEnv;
    const loaded = loadOpsEnv(dir, { quickstartOnly: true });
    assert.equal(loaded.STUDIO_PORT, '7777');
    assert.equal(loaded.STUDIO_AUTH_MODE, 'gateway');

    process.env.STUDIO_ENV_FILE = path.join(dir, 'does-not-exist.env');
    assert.throws(() => loadOpsEnv(dir), /does not exist/i);
  });
});

test('parseOpsCliArgs separates --quickstart flag from positional backup path', () => {
  assert.deepEqual(parseOpsCliArgs(['--quickstart', 'backups/snap.json']), {
    quickstartOnly: true,
    positionalArgs: ['backups/snap.json']
  });
  assert.deepEqual(parseOpsCliArgs(['backups/snap.json', '--quickstart']), {
    quickstartOnly: true,
    positionalArgs: ['backups/snap.json']
  });
  assert.deepEqual(parseOpsCliArgs(['backups/snap.json']), {
    quickstartOnly: false,
    positionalArgs: ['backups/snap.json']
  });
});

test('buildQuickstartSubprocessArgs forwards --quickstart only when quickstart mode is active', () => {
  assert.deepEqual(buildQuickstartSubprocessArgs('scripts/ops-backup.mjs', true), [
    'scripts/ops-backup.mjs',
    '--quickstart'
  ]);
  assert.deepEqual(buildQuickstartSubprocessArgs('scripts/ops-self-check.mjs', false), [
    'scripts/ops-self-check.mjs'
  ]);
});

test('parseEnvFile strips inline comments on unquoted values while preserving hashes inside quotes', () => {
  const parsed = parseEnvFile([
    'STUDIO_PORT=8080 # local port override',
    'STUDIO_BASE_PATH="/app-studio/" # subpath comment',
    "STUDIO_SECRET='sec#ret#123' # trailing comment",
    'AI_GATEWAY_BASE_URL=https://api.example.com/v1#keep-fragment'
  ].join('\n'));
  assert.equal(parsed.STUDIO_PORT, '8080');
  assert.equal(parsed.STUDIO_BASE_PATH, '/app-studio/');
  assert.equal(parsed.STUDIO_SECRET, 'sec#ret#123');
  assert.equal(parsed.AI_GATEWAY_BASE_URL, 'https://api.example.com/v1#keep-fragment');
});
