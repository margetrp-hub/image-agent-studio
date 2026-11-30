import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const failures = [];

function read(file) {
  return fs.readFileSync(path.join(root, file), 'utf8');
}

function mustInclude(file, text, reason) {
  const body = read(file);
  if (!body.includes(text)) {
    failures.push(`${file}: missing ${JSON.stringify(text)} (${reason})`);
  }
}

function mustMatch(file, pattern, reason) {
  const body = read(file);
  if (!pattern.test(body)) {
    failures.push(`${file}: does not match ${pattern} (${reason})`);
  }
}

function mustNotInclude(file, text, reason) {
  const body = read(file);
  if (body.includes(text)) {
    failures.push(`${file}: contains forbidden ${JSON.stringify(text)} (${reason})`);
  }
}

function mustScriptInclude(scriptName, command, reason) {
  const pkg = JSON.parse(read('package.json'));
  const script = pkg.scripts?.[scriptName] || '';
  if (!script.includes(command)) {
    failures.push(`package.json: script ${scriptName} missing ${JSON.stringify(command)} (${reason})`);
  }
}

function checkServiceRuntimePackage() {
  const rootPackage = JSON.parse(read('package.json'));
  const servicePackage = JSON.parse(read('deploy/service-runtime/package.json'));
  const dependencies = Object.keys(servicePackage.dependencies || {}).sort();
  if (dependencies.join(',') !== 'undici') {
    failures.push(`deploy/service-runtime/package.json: expected only undici, found ${dependencies.join(',') || 'none'} (service installs must exclude frontend and build dependencies)`);
  }
  if (servicePackage.version !== rootPackage.version) {
    failures.push('deploy/service-runtime/package.json: version must match package.json (service packages and health metadata must describe the same release)');
  }
  if (rootPackage.dependencies?.vite || rootPackage.dependencies?.['@vitejs/plugin-react']) {
    failures.push('package.json: Vite and its React plugin must remain devDependencies (build tools must not enter production installs)');
  }
  const expectedVersion = rootPackage.version;
  const dockerfile = read('Dockerfile');
  const dockerVersion = dockerfile.match(/^ARG STUDIO_VERSION=([^\r\n]+)/m)?.[1]?.trim();
  if (dockerVersion !== expectedVersion) {
    failures.push(`Dockerfile: ARG STUDIO_VERSION=${dockerVersion || 'missing'} must match package.json (${expectedVersion})`);
  }
  const envExample = read('.env.example');
  const envVersion = envExample.match(/^STUDIO_VERSION=([^\r\n]+)/m)?.[1]?.trim();
  if (envVersion !== expectedVersion) {
    failures.push(`.env.example: STUDIO_VERSION=${envVersion || 'missing'} must match package.json (${expectedVersion})`);
  }
  const compose = read('docker-compose.yml');
  const composeMatches = [...compose.matchAll(/STUDIO_VERSION:\s*\$\{STUDIO_VERSION:-([^}]+)\}/g)].map((m) => m[1].trim());
  if (!composeMatches.length || composeMatches.some((v) => v !== expectedVersion)) {
    failures.push(`docker-compose.yml: all STUDIO_VERSION defaults (${composeMatches.join(', ') || 'none'}) must match package.json (${expectedVersion})`);
  }
  const liteCompose = read('deploy/lite/compose.yml');
  const liteComposeMatches = [...liteCompose.matchAll(/STUDIO_VERSION:\s*\$\{STUDIO_VERSION:-([^}]+)\}/g)].map((m) => m[1].trim());
  if (!liteComposeMatches.length || liteComposeMatches.some((v) => v !== expectedVersion)) {
    failures.push(`deploy/lite/compose.yml: all STUDIO_VERSION defaults (${liteComposeMatches.join(', ') || 'none'}) must match package.json (${expectedVersion})`);
  }
}

checkServiceRuntimePackage();

mustInclude('Dockerfile', 'ARG STUDIO_BASE_PATH=/studio/', 'allinone-builder must accept custom STUDIO_BASE_PATH build arg');

mustMatch('vite.config.js', /base:\s*process\.env\.STUDIO_BASE_PATH\s*\|\|\s*process\.env\.VITE_BASE_PATH\s*,/, 'Vite must let CLI --base or STUDIO_BASE_PATH control /studio/ builds');

mustInclude('docker-compose.yml', 'VITE_BASE_PATH: ${VITE_BASE_PATH:-/studio/}', 'Docker web image should build for /studio/');
mustInclude('docker-compose.yml', 'STUDIO_BASE_PATH: ${STUDIO_BASE_PATH:-/studio/}', 'Docker web image should build with matching Studio base path');
mustInclude('docker-compose.yml', 'STUDIO_HISTORY_UPSTREAM: http://studio-history:8787', 'Nginx must proxy the history service container');
mustInclude('docker-compose.yml', 'STUDIO_AUTH_MODE: ${STUDIO_AUTH_MODE:-gateway}', 'Docker should default to gateway-owned authentication');
mustInclude('docker-compose.yml', 'STUDIO_AUTH_REGISTRATION_MODE: ${STUDIO_AUTH_REGISTRATION_MODE:-open}', 'Docker should default to user self-registration');
mustInclude('docker-compose.yml', 'studio-data:/data', 'History, sessions, jobs, and generated assets must persist in a volume');
mustInclude('docker-compose.yml', 'STUDIO_JOB_CONCURRENCY: ${STUDIO_JOB_CONCURRENCY:-0}', 'Server-side queue concurrency must default to no Workbench-side cap');
mustInclude('docker-compose.yml', 'STUDIO_GATEWAY_FETCH_TIMEOUT_MS: ${STUDIO_GATEWAY_FETCH_TIMEOUT_MS:-2640000}', 'Gateway fetch timeout must outlast slow native image jobs');

mustInclude('deploy/docker-nginx.conf.template', 'location /studio/', 'Docker Nginx must serve the Studio route');
mustInclude('deploy/docker-nginx.conf.template', 'try_files $uri $uri/ /studio.html;', 'Studio route must SPA-fallback to studio.html');
mustInclude('deploy/docker-nginx.conf.template', 'location /studio-api/', 'Docker Nginx must expose the persistence API');
mustInclude('deploy/docker-nginx.conf.template', 'proxy_pass ${STUDIO_HISTORY_UPSTREAM};', 'Persistence API must proxy to studio-history');
mustNotInclude('deploy/docker-nginx.conf.template', 'location /v1/', 'Standalone browser traffic must stay behind the authenticated Studio API');
mustNotInclude('deploy/docker-nginx.conf.template', 'location /api/', 'Standalone Nginx must not expose a legacy account gateway');
mustNotInclude('deploy/docker-nginx.conf.template', 'location /login', 'Standalone Nginx must use the Studio-owned login page');
mustInclude('deploy/docker-nginx.conf.template', 'client_max_body_size ${STUDIO_NGINX_CLIENT_MAX_BODY_SIZE};', 'Reference image uploads need an explicit body limit');

mustInclude('deploy/sync-from-git.sh', 'REPO_DIR="${REPO_DIR:-/opt/image-agent-studio-repo}"', 'Git sync should default to the standard repository root');
mustInclude('deploy/sync-from-git.sh', 'STATIC_DIR="${STATIC_DIR:-/var/www/image-agent-studio}"', 'Git sync should default to the standard static root');
mustInclude('deploy/sync-from-git.sh', 'SERVICE_DIR="${SERVICE_DIR:-/opt/image-agent-studio}"', 'Git sync should default to the standard service root');
mustInclude('deploy/sync-from-git.sh', 'DATA_DIR="${DATA_DIR:-/var/lib/image-agent-studio}"', 'Git sync should default to the standard persistent data root');
mustInclude('deploy/sync-from-git.sh', 'SERVICE_NAME="${SERVICE_NAME:-image-agent-studio-history}"', 'Git sync should default to the standard systemd service name');
mustInclude('deploy/sync-from-git.sh', 'deploy/service-runtime/package.json', 'Git sync must install the minimal service runtime manifest');
mustNotInclude('deploy/sync-from-git.sh', 'cp -a "$REPO_DIR/package.json" "$REPO_DIR/package-lock.json" "$SERVICE_DIR/"', 'Git sync must not install frontend and build dependencies in the service directory');
mustInclude('deploy/sync-from-git.sh', 'rm -rf "$STATIC_DIR/studio-assets"', 'Git sync should replace hashed assets without deleting the persistent data directory');
mustInclude('deploy/sync-from-git.sh', 'if [ ! -f "$REPO_DIR/dist/admin.html" ]; then', 'Lightweight upgrades must remove a stale generated admin page');
mustInclude('deploy/sync-from-git.sh', 'rm -f "$STATIC_DIR/admin.html"', 'Lightweight upgrades must not retain a previously published admin entry');
mustInclude('deploy/sync-from-git.sh', 'STUDIO_DATA_DIR=$DATA_DIR', 'Git sync must preserve and reuse the configured persistent data directory');
mustInclude('deploy/sync-from-git.sh', 'CLEAN_STALE_DROPINS', 'Git sync must provide an explicit, backup-first cleanup path for stale systemd drop-ins');
mustInclude('deploy/sync-from-git.sh', '10-runtime.conf', 'Git sync must archive the manual runtime drop-in during explicit consolidation');
mustInclude('deploy/sync-from-git.sh', 'LEGACY_UNIT_DROPIN_DIR', 'Git sync must archive drop-ins belonging to the retired service name');
mustInclude('deploy/sync-from-git.sh', 'STUDIO_HISTORY_PORT', 'Git sync must make the history service port explicit');
mustInclude('deploy/sync-from-git.sh', 'STUDIO_AUTH_REGISTRATION_MODE', 'Git sync must keep standalone registration mode explicit');
mustInclude('deploy/sync-from-git.sh', 'STUDIO_PROVIDER_TYPE', 'Git sync must keep the server provider family explicit');
mustInclude('deploy/sync-from-git.sh', 'STUDIO_PROVIDER_BASE_URL', 'Git sync must keep the server provider endpoint explicit');
mustInclude('deploy/sync-from-git.sh', 'STUDIO_VERSION', 'Git sync must keep the service version visible in health responses');
mustInclude('deploy/sync-from-git.sh', '40-hardening.conf', 'Git sync must install the service hardening drop-in');
mustInclude('deploy/sync-from-git.sh', 'ReadWritePaths=$DATA_DIR', 'Service hardening must preserve the configured persistent data directory');
mustInclude('deploy/sync-from-git.sh', 'INSTALL_MANUAL_UPGRADE', 'Git sync must install the administrator-triggered updater without enabling a timer');
mustNotInclude('deploy/sync-from-git.sh', 'INSTALL_AUTO_UPGRADE', 'Git sync must not retain the silent auto-upgrade switch');
mustInclude('deploy/manual-upgrade.sh', 'REQUEST_FILE', 'Manual updater must consume the fixed administrator request file');
mustInclude('deploy/image-agent-studio-manual-upgrade.path', 'PathExists=/var/lib/image-agent-studio/manual-update/request', 'Systemd must wait for the administrator request file');
mustNotInclude('deploy/image-agent-studio-manual-upgrade.path', 'OnUnitActiveSec', 'Manual updater must not use a timer interval');
mustInclude('deploy/sync-from-git.sh', 'curl -fsS "$HEALTH_URL"', 'Git sync must verify the local history service health endpoint');
mustInclude('deploy/sync-from-git.sh', 'scripts/image-agent-studio-history-service.mjs', 'Git sync must deploy the standard service wrapper');
mustInclude('deploy/sync-from-git.sh', 'deploy/image-agent-studio-history.service', 'Git sync must deploy the standard systemd unit');
mustInclude('deploy/image-agent-studio-history.service', 'Environment=STUDIO_AUTH_MODE=gateway', 'Systemd must use gateway-owned authentication by default');
mustInclude('deploy/image-agent-studio-history.service', 'Environment=STUDIO_GATEWAY_AUTH=api-key', 'Systemd must use the same lightweight credential mode as Docker');
mustInclude('deploy/image-agent-studio-history.service', 'EnvironmentFile=-/etc/image-agent-studio.env', 'Systemd must allow explicit configuration for new and existing installations');
mustInclude('deploy/sync-from-git.sh', 'deploy/nginx-image-agent-studio.conf', 'Git sync must deploy the standard Nginx snippet');
mustInclude('deploy/install.sh', 'bash "$REPO_DIR/deploy/sync-from-git.sh"', 'Install helper must use the Git sync deploy path');
mustInclude('deploy/install.sh', 'INSTALL_MANUAL_UPGRADE="${INSTALL_MANUAL_UPGRADE:-0}"', 'Lightweight installs must not enable the legacy admin-triggered updater');
mustInclude('deploy/upgrade.sh', 'bash "$REPO_DIR/deploy/backup.sh"', 'Upgrade helper must back up before syncing by default');
mustInclude('deploy/backup.sh', 'DATA_DIR="${DATA_DIR:-/var/lib/image-agent-studio}"', 'Backup helper must use the standard data root by default');
mustInclude('deploy/restore.sh', 'DATA_DIR="${DATA_DIR:-/var/lib/image-agent-studio}"', 'Restore helper must use the standard data root by default');
mustInclude('deploy/self-check.sh', '/studio-api/health', 'Self-check helper must verify the history API');
mustInclude('deploy/nginx-image-agent-studio.conf', 'alias /var/www/image-agent-studio/;', 'Standard Nginx static root must match Git sync default STATIC_DIR');
mustInclude('deploy/nginx-image-agent-studio.conf', 'location = /studio/admin.html', 'Missing admin pages must not fall back to the Studio application');
mustInclude('deploy/nginx-image-agent-studio.conf', 'alias /var/www/image-agent-studio/studio-assets/;', 'Standard Nginx asset root must match Git sync default STATIC_DIR');
mustInclude('deploy/nginx-image-agent-studio.conf', 'proxy_pass http://127.0.0.1:8787/studio-api/;', 'Standard Nginx must proxy the Studio persistence API to the local service');
mustInclude('deploy/nginx-image-agent-studio.conf', 'Strict-Transport-Security', 'Standard HTTPS deployment guidance must include HSTS');
mustNotInclude('deploy/nginx-image-agent-studio.conf', 'location /v1/', 'Standard standalone Nginx must not expose a provider directly');
mustNotInclude('deploy/nginx-image-agent-studio.conf', 'location /api/', 'Standard standalone Nginx must not expose a legacy account gateway');
mustNotInclude('deploy/nginx-image-agent-studio.conf', 'location /login', 'Standard standalone Nginx must use the Studio-owned login page');
mustInclude('deploy/nginx-sub2api-studio.conf', 'alias /var/www/ohlaoo-studio/;', 'Nginx static root must match the Git sync default STATIC_DIR');
mustInclude('deploy/nginx-sub2api-studio.conf', 'alias /var/www/ohlaoo-studio/studio-assets/;', 'Nginx asset root must match the Git sync default STATIC_DIR');
mustInclude('deploy/nginx-sub2api-studio.conf', 'proxy_pass http://127.0.0.1:8787/studio-api/;', 'Nginx must proxy the Studio persistence API to the local service');
mustInclude('deploy/nginx-sub2api-studio.conf', 'location /v1/images/', 'Nginx must expose image generation and edits through the same public origin');
mustInclude('deploy/nginx-sub2api-studio.conf', 'location /v1/models', 'Nginx must expose model sync for NewAPI/OpenAI-compatible playgrounds');

mustInclude('scripts/package-release.mjs', 'image-agent-studio-core-update-${stamp}.zip', 'Release packages should use the Image Agent Studio name');
mustInclude('scripts/package-release.mjs', 'image-agent-studio-service-update-${stamp}.zip', 'Service packages should use the Image Agent Studio name');
mustInclude('README.md', 'image-agent-studio-core-update-*.zip', 'README must document the new package name');
mustInclude('README.zh-CN.md', 'image-agent-studio-core-update-*.zip', 'Chinese README must document the new package name');
mustInclude('deploy/UPDATE-SERVER.zh-CN.md', 'image-agent-studio-core-update-YYYYMMDD-HHMMSS.zip', 'VPS update guide must prefer the new package name');
mustInclude('package.json', '"package:desktop:go": "node scripts/package-desktop-go.mjs"', 'Go Windows desktop packaging must be reproducible from npm scripts');
mustInclude('package.json', '"build:studio": "node scripts/build-studio.mjs"', 'Studio subpath builds must use a cross-platform build entrypoint');
mustInclude('scripts/build-studio.mjs', "process.env.STUDIO_BASE_PATH = '/studio/'", 'Studio build helper must set the deployed base path explicitly');
mustInclude('scripts/package-desktop-go.mjs', 'desktop-go-v', 'Go desktop packager must build versioned Windows desktop archive');
mustInclude('scripts/package-desktop-go.mjs', 'server-go-v', 'Go desktop packager must build versioned Linux Go server archive');
mustInclude('docs/WINDOWS-DESKTOP.zh-CN.md', 'npm run package:desktop:go', 'Windows desktop packaging doc must show the Go desktop build command');

mustInclude('Dockerfile', 'COPY --from=builder /app/dist /usr/share/nginx/html', 'Web image must serve built assets');
mustInclude('Dockerfile', 'ARG VITE_AI_GATEWAY_BASE_URL=', 'Docker web build must accept provider-neutral gateway base URL');
mustInclude('Dockerfile', 'ARG VITE_AI_GATEWAY_MODEL_BASE_URL=', 'Docker web build must accept provider-neutral model gateway base URL');
mustInclude('Dockerfile', 'ARG VITE_AI_IMAGE_ROUTE=auto', 'Docker web build must default provider-neutral image routing to auto');
mustInclude('Dockerfile', 'ENV VITE_AI_GATEWAY_BASE_URL=$VITE_AI_GATEWAY_BASE_URL', 'Docker web build must expose provider-neutral gateway base URL to Vite');
mustInclude('Dockerfile', 'ENV VITE_AI_GATEWAY_MODEL_BASE_URL=$VITE_AI_GATEWAY_MODEL_BASE_URL', 'Docker web build must expose provider-neutral model gateway base URL to Vite');
mustInclude('Dockerfile', 'ARG VITE_SUB2API_BASE_URL=', 'Docker web build must keep legacy Sub2API build args for upgrades');
mustInclude('Dockerfile', 'COPY scripts/image-agent-studio-history-service.mjs', 'History image must include the standard service wrapper');
mustInclude('Dockerfile', 'COPY deploy/service-runtime/package*.json ./', 'History image must install only the service runtime dependencies');
mustInclude('Dockerfile', 'CMD ["node", "scripts/image-agent-studio-history-service.mjs"]', 'History image must start the standard persistence service wrapper');
mustInclude('Dockerfile', 'ENV STUDIO_DATA_DIR=/data', 'History image must write to the mounted data volume');

mustInclude('.dockerignore', 'node_modules', 'Docker context must not include local dependencies');
mustInclude('.dockerignore', 'dist', 'Docker context must not include stale build output');
mustInclude('.dockerignore', '.image-sub2api-studio-data', 'Docker context must not include local persisted data');
mustInclude('.dockerignore', '.env', 'Docker context must not include local secrets');
mustInclude('.dockerignore', 'output', 'Docker context must not include Playwright screenshots');
mustInclude('.dockerignore', 'release', 'Docker context must not include generated release packages');
mustInclude('.dockerignore', 'apps/desktop-go/internal/webui/dist/*', 'Docker context must not include embedded Go desktop build output');

mustInclude('.env.example', 'STUDIO_AUTH_MODE=gateway', 'Example config must default to gateway-owned authentication');
mustInclude('.env.example', 'STUDIO_AUTH_REGISTRATION_MODE=open', 'Example config must default to user self-registration');
mustInclude('.env.example', 'STUDIO_PROVIDER_BASE_URL=', 'Example config must document the server-owned provider URL');
mustInclude('.env.example', 'STUDIO_PROVIDER_TYPE=', 'Example config must document the server-owned provider family');
mustInclude('.env.example', 'STUDIO_ALLOWED_ORIGINS=http://localhost:8080,http://127.0.0.1:8080', 'Example config must document local origin allow-listing');
mustInclude('.env.example', 'https://studio.example.com', 'Example config must also document production HTTPS origin allow-listing');
mustInclude('.env.example', 'STUDIO_MAX_BODY_BYTES=125829120', 'Example config must match the 120 MiB server body limit');

mustInclude('package.json', '"check:docker": "node scripts/check-docker-compose.mjs"', 'Docker Compose config must have a dedicated parsed-config check');
mustInclude('package.json', '"check:docs": "node scripts/check-doc-encoding.mjs"', 'Documentation encoding must have a dedicated pre-release check');
mustInclude('package.json', '"check:html": "node scripts/check-html-entrypoints.mjs"', 'HTML entrypoints must have a dedicated pre-release check');
mustInclude('package.json', '"check:source": "node scripts/check-source-encoding.mjs"', 'Source encoding must have a dedicated pre-release check');
mustInclude('package.json', '"check:env": "node scripts/check-env-contract.mjs"', 'Runtime environment variables must have a dedicated sync check');
mustInclude('package.json', '"check:public-data": "node scripts/check-public-data.mjs"', 'Public starter data must have a dedicated structure, license, and encoding check');
mustInclude('package.json', '"check:repo": "node scripts/check-repo-clean.mjs"', 'Repository cleanliness must have a dedicated pre-release check');
mustInclude('package.json', '"check:release": "node scripts/check-release-packages.mjs"', 'Release package structure must have a dedicated check');
mustInclude('package.json', '"audit:readiness": "node scripts/audit-release-readiness.mjs"', 'Release readiness must have one explicit final audit command');
mustInclude('package.json', '"package:release": "node scripts/package-release.mjs && npm run check:release"', 'Release packaging must build packages and verify them in one command');
mustInclude('package.json', '"check:studio-base": "node scripts/check-studio-build-base.mjs"', 'Subpath builds must have a dedicated asset-base check');
mustInclude('package.json', '"check:studio-build": "npm run build:studio && npm run check:studio-base"', 'Subpath build check must rebuild before inspecting dist/studio.html');
mustInclude('package.json', '"smoke:history": "npm exec --yes --package=playwright -- node scripts/smoke-history-session.mjs"', 'Browser history/session recovery smoke must stay available');
mustInclude('package.json', '"smoke:history:idb": "npm exec --yes --package=playwright -- node scripts/smoke-history-indexeddb.mjs"', 'IndexedDB history recovery smoke must stay available');
mustInclude('package.json', '"smoke:projects": "npm exec --yes --package=playwright -- node scripts/smoke-project-session-grouping.mjs"', 'Sidebar projects must stay grouped by conversation/session');
mustInclude('package.json', '"smoke:image:route": "npm exec --yes --package=playwright -- node scripts/smoke-image-generation-route.mjs"', 'Text-to-image must keep using /v1/images/generations by default');
mustInclude('package.json', '"smoke:newapi:route": "npm exec --yes --package=playwright -- node scripts/smoke-newapi-route.mjs"', 'NewAPI Playground provider must keep using OpenAI-compatible image routes and model sync');
mustInclude('package.json', '"smoke:xai:route": "npm exec --yes --package=playwright -- node scripts/smoke-xai-provider-route.mjs"', 'xAI image and video provider routes must keep a browser contract test');
mustInclude('package.json', '"smoke:image:edit-route": "npm exec --yes --package=playwright -- node scripts/smoke-image-edit-route.mjs"', 'Reference image editing must keep using /v1/images/edits');
mustInclude('package.json', '"smoke:references": "npm exec --yes --package=playwright -- node scripts/smoke-reference-upload-preview.mjs"', 'Reference upload previews must stay visible and inspectable');
mustInclude('package.json', '"smoke:provider:security": "npm exec --yes --package=playwright -- node scripts/smoke-provider-settings-security.mjs"', 'Manual provider API keys must never persist in localStorage');
mustInclude('package.json', '"smoke:composer:layout": "npm exec --yes --package=playwright -- node scripts/smoke-composer-layout.mjs"', 'Bottom composer layout must stay non-overlapping on desktop and mobile');
mustInclude('package.json', '"smoke:canvas:performance": "npm exec --yes --package=playwright -- node scripts/smoke-canvas-performance.mjs"', 'Large canvas performance smoke must stay available');
mustInclude('package.json', '"smoke:canvas:blob-cleanup": "npm exec --yes --package=playwright -- node scripts/smoke-canvas-blob-cleanup.mjs"', 'Canvas blob URL cleanup smoke must stay available');
mustInclude('package.json', '"smoke:history:windowing": "npm exec --yes --package=playwright -- node scripts/smoke-history-windowing.mjs"', 'History gallery windowing smoke must stay available');
mustInclude('package.json', '"smoke:inspiration:windowing": "npm exec --yes --package=playwright -- node scripts/smoke-inspiration-windowing.mjs"', 'Video inspiration gallery windowing smoke must stay available');
mustInclude('package.json', '"smoke:template:windowing": "npm exec --yes --package=playwright -- node scripts/smoke-template-windowing.mjs"', 'Template gallery windowing smoke must stay available');
mustInclude('package.json', '"smoke:language:en": "npm exec --yes --package=playwright -- node scripts/smoke-language-english.mjs"', 'English UI smoke must stay available');
mustInclude('package.json', '"smoke:persistence": "node scripts/smoke-history-service-persistence.mjs"', 'Persistence, cancel, restart, and key-leak smoke must stay available');
mustInclude('package.json', '"smoke:docker": "node scripts/smoke-docker-runtime.mjs"', 'Docker runtime smoke must stay available for container deployment verification');

[
  'npm run build',
  'npm run check:studio-build',
  'npm run check:providers',
  'npm run check:deploy',
  'npm run check:docker',
  'npm run check:docs',
  'npm run check:html',
  'npm run check:source',
  'npm run check:i18n',
  'npm run check:env',
  'npm run check:public-data',
  'npm run check:repo',
  'npm run smoke:persistence',
  'npm run smoke:gateway:auth',
  'npm run smoke:history',
  'npm run smoke:history:idb',
  'npm run smoke:projects',
  'npm run smoke:history:queue',
  'npm run smoke:image:route',
  'npm run smoke:newapi:route',
  'npm run smoke:xai:route',
  'npm run smoke:image:edit-route',
  'npm run smoke:session:modes',
  'npm run smoke:references',
  'npm run smoke:provider:security',
  'npm run smoke:composer:layout',
  'npm run smoke:canvas:performance',
  'npm run smoke:canvas:blob-cleanup',
  'npm run smoke:history:windowing',
  'npm run smoke:inspiration:windowing',
  'npm run smoke:template:windowing',
  'npm run smoke:language:en'
].forEach((command) => {
  mustScriptInclude('check:local', command, 'Local pre-release gate must cover build, routing, Docker config, persistence, browser recovery, queue recovery, IndexedDB history recovery, history gallery windowing, inspiration gallery windowing, and template gallery windowing');
});

if (failures.length) {
  console.error(`Deployment config check failed:\n${failures.map((item) => `- ${item}`).join('\n')}`);
  process.exit(1);
}

console.log('Deployment config check passed.');
