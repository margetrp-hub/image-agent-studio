import postcss from 'postcss';
import { transform as lightningTransform } from 'lightningcss';

// Target engines older than CSS dvh/lvh/svh (Chrome 108/Safari 15.4) and color-mix (Chrome 111/Safari 16.2)
// so LightningCSS preserves explicit progressive-enhancement fallbacks like `height: 100vh; height: 100dvh;`.
export const STUDIO_LIGHTNINGCSS_TARGETS = {
  chrome: 100 << 16,
  edge: 100 << 16,
  firefox: 100 << 16,
  safari: (15 << 16) | (0 << 8)
};

export function isProgressiveFallbackValue(val) {
  return /\b(?:dvh|svh|lvh|dvw|svw|lvw)\b|(?:color-mix|env|clamp|var|oklch|lab|lch|light-dark)\(/i.test(val);
}

function normalizedSelector(rule) {
  return rule.selector.replace(/\s+/g, ' ').trim();
}

function normalizedAtRuleKey(node) {
  return `@${node.name} ${node.params.replace(/\s+/g, ' ').trim()}`;
}

function eliminateRuleEntries(entries) {
  if (entries.length < 2) return;
  const seen = new Map();
  const seenBase = new Map();
  for (let i = entries.length - 1; i >= 0; i--) {
    const r = entries[i];
    const keepHere = new Map();
    const keepBaseHere = new Map();
    for (const d of [...r.nodes].reverse()) {
      if (d.type !== 'decl') continue;
      const prop = d.prop.toLowerCase();
      const later = seen.get(prop);
      const laterBase = seenBase.get(prop);
      const declIsProgressive = isProgressiveFallbackValue(d.value);
      const shadowedByNonProgressive = laterBase && (laterBase.important || !d.important);
      const shadowedDirectly = later && (later.important || !d.important) && !isProgressiveFallbackValue(later.value);
      if (shadowedDirectly || (!declIsProgressive && shadowedByNonProgressive)) {
        d.remove();
        continue;
      }
      if (!keepHere.has(prop) || (!keepHere.get(prop).important && d.important)) {
        keepHere.set(prop, { important: Boolean(d.important), value: d.value });
      }
      if (!declIsProgressive && (!keepBaseHere.has(prop) || (!keepBaseHere.get(prop).important && d.important))) {
        keepBaseHere.set(prop, { important: Boolean(d.important), value: d.value });
      }
    }
    for (const [k, v] of keepHere) {
      if (!seen.has(k) || (!seen.get(k).important && v.important)) seen.set(k, v);
    }
    for (const [k, v] of keepBaseHere) {
      if (!seenBase.has(k) || (!seenBase.get(k).important && v.important)) seenBase.set(k, v);
    }
    if (!r.nodes.some((n) => n.type !== 'comment')) r.remove();
  }
}

function dedupeRulesBySelector(ruleList) {
  const bySel = new Map();
  for (const r of ruleList) {
    const sel = normalizedSelector(r);
    if (!bySel.has(sel)) bySel.set(sel, []);
    bySel.get(sel).push(r);
  }
  for (const list of bySel.values()) {
    eliminateRuleEntries(list);
  }
}

function mergeContiguousAtMedia(container) {
  let prevMedia = null;
  for (const node of [...container.nodes]) {
    if (node.type === 'comment') continue;
    if (node.type === 'atrule' && node.nodes && node.name === 'media') {
      const key = normalizedAtRuleKey(node);
      if (prevMedia && normalizedAtRuleKey(prevMedia) === key) {
        for (const child of [...node.nodes]) {
          child.remove();
          prevMedia.append(child);
        }
        node.remove();
        continue;
      }
      prevMedia = node;
    } else {
      prevMedia = null;
    }
  }
}

/**
 * Deduplicate shadowed CSS declarations while strictly preserving source order across
 * non-adjacent @media blocks and keeping anonymous @layer blocks isolated.
 */
export function dedupeCssShadows(container) {
  if (!container?.nodes?.length) return;
  const mediaGroups = new Map();
  const namedLayerGroups = new Map();
  const anonymousLayers = [];
  const topRules = [];

  const nestedAtContainers = [];

  for (const node of container.nodes) {
    if (node.type === 'rule') {
      topRules.push(node);
    } else if (node.type === 'atrule' && node.nodes && node.name === 'media') {
      const key = normalizedAtRuleKey(node);
      if (!mediaGroups.has(key)) mediaGroups.set(key, []);
      mediaGroups.get(key).push(node);
    } else if (node.type === 'atrule' && node.nodes && node.name === 'layer') {
      const key = node.params.replace(/\s+/g, ' ').trim();
      if (!key) {
        anonymousLayers.push(node);
      } else {
        if (!namedLayerGroups.has(key)) namedLayerGroups.set(key, []);
        namedLayerGroups.get(key).push(node);
      }
    } else if (node.type === 'atrule' && node.nodes && (node.name === 'supports' || node.name === 'container' || node.name === 'scope')) {
      nestedAtContainers.push(node);
    }
  }

  dedupeRulesBySelector(topRules);

  for (const nested of nestedAtContainers) {
    dedupeCssShadows(nested);
    if (!nested.nodes.some((n) => n.type !== 'comment')) nested.remove();
  }

  // Anonymous @layer {} blocks each create a distinct cascade layer and must never merge.
  for (const anon of anonymousLayers) {
    dedupeCssShadows(anon);
    if (!anon.nodes.some((n) => n.type !== 'comment')) anon.remove();
  }

  // Named @layer blocks merge cleanly in layer order because cascade priority belongs to the layer name.
  for (const lNodes of namedLayerGroups.values()) {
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

  // First dedupe inside each @media block, then remove earlier dead declarations in-place
  // across same-condition @media blocks without reordering across intervening rules.
  for (const mNodes of mediaGroups.values()) {
    for (const m of mNodes) {
      dedupeCssShadows(m);
    }
    if (mNodes.length > 1) {
      const crossBlockRules = [];
      for (const m of mNodes) {
        for (const child of m.nodes) {
          if (child.type === 'rule') crossBlockRules.push(child);
        }
      }
      dedupeRulesBySelector(crossBlockRules);
    }
    for (const m of mNodes) {
      if (!m.nodes.some((n) => n.type !== 'comment')) m.remove();
    }
  }

  // Only merge contiguous same-condition @media blocks after source-safe pruning.
  mergeContiguousAtMedia(container);
}

export const STUDIO_LAYER_ORDER_DECLARATION = '@layer mobile-canvas-composer,tokens,base,components,utilities,workbench;';

export function minifyAndDedupeCss(rawCss, filename = 'studio.css') {
  const cleanRaw = String(rawCss || '').replace(/\uFEFF/g, '');
  const root = postcss.parse(cleanRaw);
  dedupeCssShadows(root);
  const deduped = root.toString();
  const { code } = lightningTransform({
    filename,
    code: Buffer.from(deduped, 'utf8'),
    minify: true,
    targets: STUDIO_LIGHTNINGCSS_TARGETS
  });
  const minified = Buffer.from(code).toString('utf8');
  if (/@layer\b/.test(minified) && !minified.startsWith(STUDIO_LAYER_ORDER_DECLARATION)) {
    return `${STUDIO_LAYER_ORDER_DECLARATION}${minified}`;
  }
  return minified;
}
