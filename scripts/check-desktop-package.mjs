import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();

function read(relativePath) {
  return fs.readFileSync(path.join(root, relativePath), 'utf8');
}

function exists(relativePath) {
  return fs.existsSync(path.join(root, relativePath));
}

function fail(message) {
  console.error(message);
  process.exitCode = 1;
}

function mustInclude(file, needle, message) {
  if (!read(file).includes(needle)) fail(`${file}: ${message}`);
}

function mustNotInclude(file, needle, message) {
  if (read(file).includes(needle)) fail(`${file}: ${message}`);
}

function mustExist(relativePath, message) {
  if (!exists(relativePath)) fail(`${relativePath}: ${message}`);
}

function mustBeMissing(relativePath, message) {
  if (exists(relativePath)) fail(`${relativePath}: ${message}`);
}

mustInclude('package.json', '"package:desktop:go": "node scripts/package-desktop-go.mjs"', 'Go desktop packaging script must stay explicit.');
mustInclude('package.json', '"check:desktop:go":', 'Go desktop check script must stay explicit.');
mustNotInclude('package.json', '"electron"', 'Electron dependency has been retired.');
mustNotInclude('package.json', '"electron-builder"', 'electron-builder dependency has been retired.');
mustNotInclude('package.json', '"package:windows"', 'Legacy Electron packaging script has been retired.');
mustNotInclude('package.json', '"main": "apps/desktop/main.mjs"', 'Legacy Electron main entrypoint has been retired.');

mustBeMissing('apps/desktop', 'Legacy Electron desktop directory should stay removed.');
mustBeMissing('electron-builder.config.cjs', 'Legacy electron-builder config should stay removed.');
mustBeMissing('scripts/package-windows.mjs', 'Legacy Windows Electron packaging script should stay removed.');

[
  ['apps/desktop-go/go.mod', 'Go desktop module must exist.'],
  ['apps/desktop-go/cmd/studio-desktop/main.go', 'Go desktop main entrypoint must exist.'],
  ['apps/desktop-go/internal/gui/window_windows.go', 'Windows WebView2 window implementation must exist.'],
  ['apps/desktop-go/internal/gui/window_other.go', 'Cross-platform GUI stub must exist.'],
  ['apps/desktop-go/internal/engine/engine.go', 'Desktop embedded Go engine wrapper must exist.'],
  ['apps/desktop-go/internal/webui/webui.go', 'Desktop embedded webui assets package must exist.'],
  ['scripts/package-desktop-go.mjs', 'Go desktop packager script must exist.']
].forEach(([filePath, message]) => mustExist(filePath, message));

mustInclude('scripts/package-desktop-go.mjs', "join(root, 'release', 'desktop-go')", 'Go desktop packager must output under release/desktop-go.');
mustInclude('scripts/package-desktop-go.mjs', "join(root, 'apps', 'desktop-go', 'internal', 'webui', 'dist')", 'Go desktop packager must stage web assets into apps/desktop-go/internal/webui/dist.');
mustInclude('scripts/image-sub2api-studio-history-service.mjs', "import './image-agent-studio-history-service.mjs';", 'legacy service entry must be a thin compatibility wrapper.');
mustInclude('.gitignore', 'apps/desktop-go/internal/webui/dist/*', 'embedded Go desktop webui build artifacts must stay out of source control.');
mustInclude('.gitignore', '!apps/desktop-go/internal/webui/dist/.gitkeep', 'embedded Go desktop webui .gitkeep must stay tracked for clean Go embeds.');
mustExist('apps/desktop-go/internal/webui/dist/.gitkeep', 'embedded Go desktop webui placeholder must exist in source control.');
if (!read('.gitignore').split(/\r?\n/).map((line) => line.trim()).includes('/dist/')) {
  fail('.gitignore: must anchor /dist/ at repo root so nested dist/.gitkeep placeholders remain trackable.');
}

if (process.exitCode) process.exit(process.exitCode);
console.log('Desktop package check passed.');
