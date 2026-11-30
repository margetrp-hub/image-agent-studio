export function isProgressiveFallbackValue(val) {
  return /\b(?:dvh|svh|lvh|dvw|svw|lvw)\b|color-mix\(|env\(|clamp\(/i.test(val);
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
    }
  }

  dedupeRulesBySelector(topRules);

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
