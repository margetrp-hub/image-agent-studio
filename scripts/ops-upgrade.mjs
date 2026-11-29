import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { loadOpsEnv } from './ops-env.mjs';

const opsEnv = { ...loadOpsEnv() };

function run(command, args, options = {}) {
  console.log(`$ ${[command, ...args].join(' ')}`);
  execFileSync(command, args, { stdio: 'inherit', env: opsEnv, ...options });
}

const envFile = process.env.STUDIO_ENV_FILE || (fs.existsSync('.env') ? '.env' : '');
const composeArgs = [
  'compose',
  ...(process.env.STUDIO_COMPOSE_FILE ? ['-f', process.env.STUDIO_COMPOSE_FILE] : []),
  ...(envFile ? ['--env-file', envFile] : [])
];
const shouldBackup = process.env.STUDIO_SKIP_BACKUP !== 'true';
const shouldPull = process.env.STUDIO_SKIP_PULL !== 'true';

if (shouldBackup) {
  run(process.execPath, ['scripts/ops-backup.mjs']);
}

if (shouldPull) {
  run('docker', [...composeArgs, 'pull', '--ignore-buildable']);
}
run('docker', [...composeArgs, 'build']);
run('docker', [...composeArgs, 'up', '-d']);
run(process.execPath, ['scripts/ops-self-check.mjs']);
