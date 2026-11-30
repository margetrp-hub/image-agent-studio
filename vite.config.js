import { defineConfig, loadEnv, normalizePath } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';
import postcss from 'postcss';
import { transform as lightningTransform } from 'lightningcss';
import { dedupeCssShadows } from './scripts/lib/cssShadowDedupe.mjs';

function studioCssShadowDedupe() {
  return {
    name: 'studio-css-shadow-dedupe',
    apply: 'build',
    generateBundle(_options, bundle) {
      for (const [fileName, chunk] of Object.entries(bundle)) {
        if (chunk.type !== 'asset' || !/^studio-assets\/.*\.css$/.test(fileName)) continue;
        const raw = (typeof chunk.source === 'string'
          ? chunk.source
          : Buffer.from(chunk.source).toString('utf8')).replace(/\uFEFF/g, '');
        const root = postcss.parse(raw);
        dedupeCssShadows(root);
        const deduped = root.toString();
        const { code } = lightningTransform({
          filename: fileName,
          code: Buffer.from(deduped, 'utf8'),
          minify: true
        });
        chunk.source = Buffer.from(code).toString('utf8');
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
