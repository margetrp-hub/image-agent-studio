import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { loadOpsEnv } from './ops-env.mjs';

const cliArgs = new Set(process.argv.slice(2));
const useQuickstart = cliArgs.has('--quickstart');
const hasRootEnv = fs.existsSync('.env');
const quickstartEnv = fs.existsSync('deploy/quickstart/.env.quickstart') ? 'deploy/quickstart/.env.quickstart' : '';

if (useQuickstart && !process.env.STUDIO_ENV_FILE && quickstartEnv) {
  process.env.STUDIO_ENV_FILE = quickstartEnv;
}

const opsEnv = { ...loadOpsEnv(process.cwd(), { quickstartOnly: useQuickstart }) };

function run(command, args, options = {}) {
  console.log(`$ ${[command, ...args].join(' ')}`);
  execFileSync(command, args, { stdio: 'inherit', env: opsEnv, ...options });
}

const composeFile = process.env.STUDIO_COMPOSE_FILE
  || (useQuickstart || (!hasRootEnv && quickstartEnv) ? 'deploy/quickstart/docker-compose.go.yml' : '');
const envFile = process.env.STUDIO_ENV_FILE
  || (composeFile === 'deploy/quickstart/docker-compose.go.yml' ? quickstartEnv : (hasRootEnv ? '.env' : ''));
const composeArgs = [
  'compose',
  ...(composeFile ? ['-f', composeFile] : []),
  ...(envFile ? ['--env-file', envFile] : [])
];
const shouldBackup = process.env.STUDIO_SKIP_BACKUP !== 'true' && !cliArgs.has('--skip-backup');
const shouldPull = process.env.STUDIO_SKIP_PULL !== 'true' && !cliArgs.has('--skip-pull');
const backupToken = opsEnv.STUDIO_BACKUP_TOKEN || opsEnv.STUDIO_API_TOKEN || opsEnv.STUDIO_AUTH_TOKEN || '';

if (shouldBackup) {
  if (!backupToken) {
    console.log('Skipping remote ops:backup (no STUDIO_BACKUP_TOKEN configured; back up your Docker volume or STUDIO_DATA_DIR manually before upgrading).');
  } else {
    run(process.execPath, ['scripts/ops-backup.mjs']);
  }
}

if (shouldPull) {
  run('docker', [...composeArgs, 'pull', '--ignore-buildable']);
}
run('docker', [...composeArgs, 'build']);
run('docker', [...composeArgs, 'up', '-d']);
run(process.execPath, ['scripts/ops-self-check.mjs']);
