import test from 'node:test';
import assert from 'node:assert/strict';
import postcss from 'postcss';
import { STUDIO_LAYER_ORDER_DECLARATION, dedupeCssShadows, minifyAndDedupeCss } from './lib/cssShadowDedupe.mjs';

test('dedupeCssShadows preserves source order across intervening @media blocks', () => {
  const input = `
    @media (max-width: 760px) { .a { top: 10px; left: 4px; } }
    @media (max-width: 900px) { .a { top: 20px; } }
    @media (max-width: 760px) { .a { top: 30px; } }
  `;
  const root = postcss.parse(input);
  dedupeCssShadows(root);
  const out = root.toString();

  // The superseded top: 10px in the first block is removed, while left: 4px stays in block 1.
  // Crucially, the later max-width: 760px { top: 30px } remains AFTER max-width: 900px { top: 20px }.
  assert.doesNotMatch(out, /top:\s*10px/);
  assert.match(out, /left:\s*4px/);
  assert.ok(out.indexOf('top: 20px') < out.indexOf('top: 30px'), `Expected 20px before 30px, got:\n${out}`);
});

test('dedupeCssShadows merges contiguous identical @media blocks and keeps anonymous @layer separate', () => {
  const input = `
    @media (max-width: 600px) { .x { width: 100px; } }
    @media (max-width: 600px) { .y { width: 200px; } }
    @layer { .z { color: red; } }
    @layer { .z { color: blue; } }
    .hero { font-size: clamp(16px, 2vw, 24px); height: 100vh; height: 100dvh; }
    .overridden { height: 100vh; }
    .overridden { height: 90vh; }
  `;
  const root = postcss.parse(input);
  dedupeCssShadows(root);
  const out = root.toString();

  assert.equal((out.match(/@media \(max-width:\s*600px\)/g) || []).length, 1);
  assert.equal((out.match(/@layer\s*\{/g) || []).length, 2);
  assert.match(out, /clamp\(16px,\s*2vw,\s*24px\)/);
  assert.match(out, /\.hero\s*\{[^}]*height:\s*100vh;\s*height:\s*100dvh;/);
  assert.match(out, /\.overridden\s*\{\s*height:\s*90vh;\s*\}/);
  assert.doesNotMatch(out, /\.overridden\s*\{[^}]*100vh/);
});

test('minifyAndDedupeCss preserves progressive 100vh/color fallbacks through full postcss + lightningcss pipeline', () => {
  const input = `
    @layer base {
      .hero { height: 50vh; }
      .hero { height: 100vh; height: 100dvh; }
      .tint { min-height: 100vh; min-height: 100svh; }
      @supports (display: grid) {
        .box { width: 10px; }
        .box { width: 20px; }
      }
    }
  `;
  const minified = minifyAndDedupeCss(input, 'studio.css');
  assert.doesNotMatch(minified, /50vh/);
  assert.match(minified, /height:\s*100vh/);
  assert.match(minified, /height:\s*100dvh/);
  assert.match(minified, /min-height:\s*100vh/);
  assert.match(minified, /min-height:\s*100svh/);
  assert.doesNotMatch(minified, /width:\s*10px/);
  assert.match(minified, /width:\s*20px/);
});

test('minifyAndDedupeCss locks 6-layer cascade order on every @layer chunk without affecting unlayered chunks', () => {
  const sharedChunk = minifyAndDedupeCss('@layer workbench { .workbenchPanel { color: red; } }', 'share.css');
  assert.ok(sharedChunk.startsWith(STUDIO_LAYER_ORDER_DECLARATION), `Expected layer order lock prefix, got: ${sharedChunk}`);

  const reorderedChunk = minifyAndDedupeCss('@layer workbench { .a { color: red; } }\n@layer base { .a { color: blue; } }', 'bundle.css');
  assert.ok(reorderedChunk.startsWith(STUDIO_LAYER_ORDER_DECLARATION), `Expected layer order lock prefix, got: ${reorderedChunk}`);

  const unlayeredChunk = minifyAndDedupeCss('.adminCard { color: #111; }', 'admin.css');
  assert.ok(!unlayeredChunk.includes('@layer'), `Did not expect @layer prefix on unlayered CSS: ${unlayeredChunk}`);
});
