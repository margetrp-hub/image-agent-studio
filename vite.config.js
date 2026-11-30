import { defineConfig, loadEnv, normalizePath } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';
import postcss from 'postcss';
import { transform as lightningTransform } from 'lightningcss';

function isProgressiveFallbackValue(val) {
  return /\b(?:dvh|svh|lvh|dvw|svw|lvw)\b|color-mix\(|env\(/i.test(val);
}

function dedupeCssShadows(container) {
  const mediaGroups = new Map();
  const layerGroups = new Map();
  const topRules = [];
  for (const node of container.nodes) {
    if (node.type === 'rule') topRules.push(node);
    else if (node.type === 'atrule' && node.nodes && node.name === 'media') {
      const key = `@media ${node.params.replace(/\s+/g, ' ').trim()}`;
      if (!mediaGroups.has(key)) mediaGroups.set(key, []);
      mediaGroups.get(key).push(node);
    } else if (node.type === 'atrule' && node.nodes && node.name === 'layer') {
      const key = node.params.replace(/\s+/g, ' ').trim();
      if (!layerGroups.has(key)) layerGroups.set(key, []);
      layerGroups.get(key).push(node);
    }
  }
  const eliminate = (entries) => {
    if (entries.length < 2) return;
    const seen = new Map();
    for (let i = entries.length - 1; i >= 0; i--) {
      const r = entries[i];
      const keepHere = new Map();
      for (const d of [...r.nodes].reverse()) {
        if (d.type !== 'decl') continue;
        const prop = d.prop.toLowerCase();
        const later = seen.get(prop);
        if (later && (later.important || !d.important) && !isProgressiveFallbackValue(later.value)) {
          d.remove();
          continue;
        }
        if (!keepHere.has(prop) || (!keepHere.get(prop).important && d.important)) {
          keepHere.set(prop, { important: Boolean(d.important), value: d.value });
        }
      }
      for (const [k, v] of keepHere) {
        if (!seen.has(k) || (!seen.get(k).important && v.important)) seen.set(k, v);
      }
      if (!r.nodes.some((n) => n.type !== 'comment')) r.remove();
    }
  };
  const bySel = new Map();
  for (const r of topRules) {
    const sel = r.selector.replace(/\s+/g, ' ').trim();
    if (!bySel.has(sel)) bySel.set(sel, []);
    bySel.get(sel).push(r);
  }
  for (const list of bySel.values()) eliminate(list);
  for (const lNodes of layerGroups.values()) {
    const first = lNodes[0];
    for (let i = 1; i < lNodes.length; i++) {
      const extra = lNodes[i];
      for (const child of [...extra.nodes]) {
        child.remove();
        first.append(child);
      }
      extra.remove();
    }
    dedupeCssShadows(first);
    if (!first.nodes.some((n) => n.type !== 'comment')) first.remove();
  }
  for (const mNodes of mediaGroups.values()) {
    if (mNodes.length === 1) {
      dedupeCssShadows(mNodes[0]);
      if (!mNodes[0].nodes.some((n) => n.type !== 'comment')) mNodes[0].remove();
      continue;
    }
    const mBySel = new Map();
    for (const m of mNodes) {
      for (const n of m.nodes) {
        if (n.type !== 'rule') continue;
        const sel = n.selector.replace(/\s+/g, ' ').trim();
        if (!mBySel.has(sel)) mBySel.set(sel, []);
        mBySel.get(sel).push(n);
      }
    }
    for (const list of mBySel.values()) eliminate(list);
    for (const m of mNodes) {
      if (!m.nodes.some((n) => n.type !== 'comment')) m.remove();
    }
  }
}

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
  return {
  base: process.env.STUDIO_BASE_PATH || process.env.VITE_BASE_PATH,
  plugins: [
    react(),
    ...(process.env.STUDIO_DEV_LOCAL === 'true'
      ? [{
        name: 'studio-dev-local-auth-meta',
        transformIndexHtml(html) {
          return html.replace('<head>', '<head><meta name="studio-auth-mode" content="local">');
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
