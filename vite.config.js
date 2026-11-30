import { defineConfig, loadEnv, normalizePath } from 'vite';
import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { minifyAndDedupeCss } from './scripts/lib/cssShadowDedupe.mjs';

function studioCssShadowDedupe() {
  return {
    name: 'studio-css-shadow-dedupe',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const renames = [];
      for (const [fileName, chunk] of Object.entries(bundle)) {
        if (chunk.type !== 'asset' || !/^studio-assets\/.*\.css$/.test(fileName)) continue;
        const raw = typeof chunk.source === 'string'
          ? chunk.source
          : Buffer.from(chunk.source).toString('utf8');
        const nextCss = minifyAndDedupeCss(raw, fileName);
        chunk.source = nextCss;
        const match = fileName.match(/^(studio-assets\/.+)-([A-Za-z0-9_-]{8})\.css$/);
        if (!match) continue;
        const nextHash = createHash('sha256').update(nextCss, 'utf8').digest('base64url').slice(0, 8);
        const nextFileName = `${match[1]}-${nextHash}.css`;
        if (nextFileName !== fileName) {
          delete bundle[fileName];
          this.emitFile({
            type: 'asset',
            fileName: nextFileName,
            source: nextCss
          });
          renames.push({
            oldFileName: fileName,
            nextFileName,
            oldBase: fileName.slice('studio-assets/'.length),
            nextBase: nextFileName.slice('studio-assets/'.length)
          });
        }
      }
      if (!renames.length) return;
      for (const item of Object.values(bundle)) {
        if (item.type === 'asset' && item.fileName.endsWith('.html')) {
          let html = typeof item.source === 'string'
            ? item.source
            : Buffer.from(item.source).toString('utf8');
          for (const { oldBase, nextBase } of renames) {
            html = html.replaceAll(oldBase, nextBase);
          }
          item.source = html;
        } else if (item.type === 'chunk') {
          let code = String(item.code || '');
          for (const { oldFileName, nextFileName, oldBase, nextBase } of renames) {
            code = code.replaceAll(oldBase, nextBase);
            if (item.viteMetadata?.importedCss?.has(oldFileName)) {
              item.viteMetadata.importedCss.delete(oldFileName);
              item.viteMetadata.importedCss.add(nextFileName);
            }
          }
          item.code = code;
        }
      }
    }
  };
}

const devProxyTarget = process.env.VITE_DEV_AI_GATEWAY_PROXY_TARGET
  || process.env.VITE_DEV_SUB2API_PROXY_TARGET
  || process.env.AI_GATEWAY_BASE_URL
  || process.env.SUB2API_BASE_URL
  || '';
const studioHistoryProxyTarget = process.env.VITE_STUDIO_HISTORY_PROXY_TARGET || process.env.STUDIO_HISTORY_BASE_URL || 'http://127.0.0.1:8787';
const devProxy = {
  '/studio-api': {
    target: studioHistoryProxyTarget,
    changeOrigin: true,
    secure: true
  },
  ...(devProxyTarget
    ? {
    '/v1': {
      target: devProxyTarget,
      changeOrigin: true,
      secure: true
    },
    '/api': {
      target: devProxyTarget,
      changeOrigin: true,
      secure: true
    },
    '/login': {
      target: devProxyTarget,
      changeOrigin: true,
      secure: true
    }
  }
    : {})
};

export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, process.cwd(), ''), ...process.env };
  const standalone = String(env.VITE_STUDIO_STANDALONE).toLowerCase() === 'true';
  const buildAdminHtml = standalone || String(env.VITE_BUILD_ADMIN_HTML).toLowerCase() === 'true';
  const allowedDevAuthModes = new Set(['local', 'standalone', 'gateway']);
  const rawDevAuthMode = standalone ? 'standalone' : String(env.STUDIO_AUTH_MODE || 'local').trim().toLowerCase();
  const devAuthMode = allowedDevAuthModes.has(rawDevAuthMode) ? rawDevAuthMode : 'local';
  return {
  base: process.env.STUDIO_BASE_PATH || process.env.VITE_BASE_PATH,
  plugins: [
    react(),
    ...(process.env.STUDIO_DEV_LOCAL === 'true'
      ? [{
        name: 'studio-dev-local-auth-meta',
        transformIndexHtml(html) {
          return html.replace('<head>', `<head><meta name="studio-auth-mode" content="${devAuthMode}">`);
        }
      }]
      : []),
    studioCssShadowDedupe()
  ],
  publicDir: 'public',
  server: {
    proxy: devProxy,
    // Runtime and QA data are not source. Watching them can hold Windows
    // directory handles across backup restore renames and trigger spurious HMR.
    watch: {
      ignored: ['tmp', 'output', 'release', 'data', '.image-sub2api-studio-data',
        '.ohlaoo-studio-data', '.tmp-history-test']
        .map((directory) => `${normalizePath(resolve(import.meta.dirname, directory))}/**`)
    }
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    assetsDir: 'studio-assets',
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        studio: resolve(import.meta.dirname, 'studio.html'),
        login: resolve(import.meta.dirname, 'login.html'),
        ...(buildAdminHtml ? { admin: resolve(import.meta.dirname, 'admin.html') } : {})
      },
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('react')) return 'vendor-react';
          if (id.includes('lucide-react') || id.includes('lucide')) return 'vendor-icons';
          return 'vendor';
        }
      }
    }
  }
};
});
