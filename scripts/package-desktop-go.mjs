import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { cp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const root = process.cwd();
const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const version = pkg.version || '1.0.33';

const embedDistDir = join(root, 'apps', 'desktop-go', 'internal', 'webui', 'dist');
const outDir = join(root, 'release', 'desktop-go');
const winStageDir = join(outDir, 'staging-desktop-windows-amd64');
const linuxStageDir = join(outDir, 'staging-server-linux-amd64');

const desktopZipName = `image-agent-studio-desktop-go-v${version}-windows-amd64.zip`;
const desktopZipPath = join(outDir, desktopZipName);
const serverTarName = `image-agent-studio-server-go-v${version}-linux-amd64.tar.gz`;
const serverTarPath = join(outDir, serverTarName);

function run(cmd, args, cwd = root, extraEnv = {}) {
  execFileSync(cmd, args, {
    cwd,
    stdio: 'inherit',
    env: { ...process.env, ...extraEnv }
  });
}

async function cleanEmbedDist() {
  await mkdir(embedDistDir, { recursive: true });
  const entries = await readdir(embedDistDir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (entry.name === '.gitkeep') continue;
    await rm(join(embedDistDir, entry.name), { recursive: true, force: true });
  }
}

async function writeSha256(filePath) {
  const bytes = await readFile(filePath);
  const digest = createHash('sha256').update(bytes).digest('hex');
  const fileName = filePath.split(/[\\/]/).at(-1);
  const shaPath = `${filePath}.sha256`;
  await writeFile(shaPath, `${digest}  ${fileName}\n`, 'utf8');
  return { digest, shaPath };
}

function archiveDir(sourceDir, outFile, format) {
  if (process.platform === 'win32') {
    if (format === 'zip') {
      execFileSync('tar.exe', ['-a', '-cf', outFile, '-C', sourceDir, '.'], { stdio: 'inherit' });
    } else {
      execFileSync('tar.exe', ['-czf', outFile, '-C', sourceDir, '.'], { stdio: 'inherit' });
    }
    return;
  }
  if (format === 'zip') {
    execFileSync('zip', ['-qr', outFile, '.'], { cwd: sourceDir, stdio: 'inherit' });
  } else {
    execFileSync('tar', ['-czf', outFile, '-C', sourceDir, '.'], { stdio: 'inherit' });
  }
}

async function exists(p) {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}

async function main() {
  try {
    console.log(`[desktop-go] Building workstation frontend for embedded desktop v${version}...`);
    const npmBin = process.platform === 'win32' ? 'cmd.exe' : 'npm';
    const buildArgs = process.platform === 'win32' ? ['/c', 'npm', 'run', 'build'] : ['run', 'build'];
    run(npmBin, buildArgs, root, {
      STUDIO_BASE_PATH: '/',
      VITE_STUDIO_STANDALONE: 'false',
      VITE_STUDIO_GATEWAY_PROXY: 'false'
    });

    await cleanEmbedDist();
    await cp(join(root, 'dist'), embedDistDir, { recursive: true });
    // Copy library image directory if present locally so embedded desktop ships offline presets cleanly
    const publicImages = join(root, 'public', 'images');
    if (await exists(publicImages)) {
      await cp(publicImages, join(embedDistDir, 'images'), { recursive: true });
    }
    const localDataImages = join(root, 'data', 'image-library');
    if (await exists(localDataImages)) {
      await cp(localDataImages, join(embedDistDir, 'images'), { recursive: true });
    }

    const desktopGoDir = join(root, 'apps', 'desktop-go');
    const serverGoDir = join(root, 'apps', 'server-go');

    console.log('[desktop-go] Running go vet and go test...');
    run('go', ['vet', './...'], desktopGoDir);
    run('go', ['test', '-v', './...'], desktopGoDir);

    await rm(winStageDir, { recursive: true, force: true });
    await rm(linuxStageDir, { recursive: true, force: true });
    await mkdir(winStageDir, { recursive: true });
    await mkdir(linuxStageDir, { recursive: true });
    await mkdir(outDir, { recursive: true });

    const desktopExePath = join(winStageDir, 'Image-Agent-Studio-Desktop.exe');
    console.log('[desktop-go] Compiling Windows GUI executable (CGO_ENABLED=0)...');
    run('go', [
      'build', '-trimpath',
      '-ldflags', `-s -w -H windowsgui -X main.version=${version}`,
      '-o', desktopExePath,
      './cmd/studio-desktop'
    ], desktopGoDir, { CGO_ENABLED: '0', GOOS: 'windows', GOARCH: 'amd64' });

    if (process.platform === 'win32') {
      console.log('[desktop-go] Running --headless-check self-verification on built executable...');
      const checkOut = execFileSync(desktopExePath, ['--headless-check', '--data-dir', join(outDir, '.headless-check-data')], {
        encoding: 'utf8'
      });
      console.log(checkOut.trim());
      await rm(join(outDir, '.headless-check-data'), { recursive: true, force: true });
    }

    await cp(join(desktopGoDir, 'README.md'), join(winStageDir, 'README.md'));
    await rm(desktopZipPath, { force: true });
    archiveDir(winStageDir, desktopZipPath, 'zip');
    const desktopSha = await writeSha256(desktopZipPath);

    const serverBinPath = join(linuxStageDir, 'studio-server');
    console.log('[server-go] Cross-compiling Linux production server (CGO_ENABLED=0)...');
    run('go', [
      'build', '-trimpath',
      '-ldflags', '-s -w',
      '-o', serverBinPath,
      './cmd/studio-server'
    ], serverGoDir, { CGO_ENABLED: '0', GOOS: 'linux', GOARCH: 'amd64' });
    await cp(join(serverGoDir, 'README.md'), join(linuxStageDir, 'README.md'));
    await rm(serverTarPath, { force: true });
    archiveDir(linuxStageDir, serverTarPath, 'tgz');
    const serverSha = await writeSha256(serverTarPath);

    await rm(winStageDir, { recursive: true, force: true });
    await rm(linuxStageDir, { recursive: true, force: true });

    console.log(JSON.stringify({
      ok: true,
      version,
      desktopPackage: resolve(desktopZipPath),
      desktopSha256: desktopSha.digest,
      serverPackage: resolve(serverTarPath),
      serverSha256: serverSha.digest
    }, null, 2));
  } finally {
    await cleanEmbedDist();
  }
}

main().catch((err) => {
  console.error(err?.stack || err);
  process.exit(1);
});
