import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const htmlPath = path.join(root, 'dist', 'studio.html');
const maxStudioEntryBytes = 380 * 1024;
// The workstation shell intentionally keeps its stable layout rules in one
// first-screen stylesheet. Keep a small headroom for generated CSS while
// continuing to catch accidental full-page style regressions.
const maxStudioEntryCssBytes = 710 * 1024;
const expectedLayerOrderDeclaration = '@layer mobile-canvas-composer,tokens,base,components,utilities,workbench;';

if (!fs.existsSync(htmlPath)) {
  console.error('dist/studio.html is missing. Run npm run build:studio before checking the /studio/ asset base.');
  process.exit(1);
}

const html = fs.readFileSync(htmlPath, 'utf8');
const hasStudioAssetBase = html.includes('/studio/studio-assets/');
const hasRootAssetBase = /["']\/studio-assets\//.test(html);

if (!hasStudioAssetBase || hasRootAssetBase) {
  console.error([
    'Studio subpath build check failed.',
    'Expected built assets to use /studio/studio-assets/.',
    'The old /studio-assets/ root path causes /studio/ deployments to load HTML fallbacks or 404 assets.',
    '',
    html
  ].join('\n'));
  process.exit(1);
}

const studioEntryMatch = html.match(/<script[^>]+src=["']\/studio\/studio-assets\/(studio-[^"']+\.js)["']/);
if (!studioEntryMatch) {
  console.error([
    'Studio entry chunk check failed.',
    'Expected dist/studio.html to reference a /studio/studio-assets/studio-*.js entry chunk.',
    '',
    html
  ].join('\n'));
  process.exit(1);
}

const studioEntryPath = path.join(root, 'dist', 'studio-assets', studioEntryMatch[1]);
if (!fs.existsSync(studioEntryPath)) {
  console.error(`Studio entry chunk is missing: ${studioEntryPath}`);
  process.exit(1);
}

const studioEntryBytes = fs.statSync(studioEntryPath).size;
if (studioEntryBytes > maxStudioEntryBytes) {
  console.error([
    'Studio entry chunk budget failed.',
    `Expected ${studioEntryMatch[1]} to be <= ${maxStudioEntryBytes} bytes.`,
    `Actual: ${studioEntryBytes} bytes.`,
    'Keep first-screen-only code in the entry chunk; lazy-load gallery, settings, mask, and modal surfaces.'
  ].join('\n'));
  process.exit(1);
}

const studioCssMatch = html.match(/<link[^>]+rel=["']stylesheet["'][^>]+href=["']\/studio\/studio-assets\/(studio-[^"']+\.css)["']/);
if (!studioCssMatch) {
  console.error([
    'Studio entry CSS check failed.',
    'Expected dist/studio.html to reference a /studio/studio-assets/studio-*.css stylesheet.',
    '',
    html
  ].join('\n'));
  process.exit(1);
}

const studioAssetsDir = path.join(root, 'dist', 'studio-assets');
const studioJavaScript = fs.readdirSync(studioAssetsDir)
  .filter((file) => file.endsWith('.js'))
  .map((file) => fs.readFileSync(path.join(studioAssetsDir, file), 'utf8'))
  .join('\n');
if (!studioJavaScript.includes('studio-api/model-sync')) {
  console.error('Standalone studio build must include the same-origin model sync route.');
  process.exit(1);
}
if (studioJavaScript.includes('resolvedGatewayBaseUrl') && studioJavaScript.includes('Failed to fetch')) {
  console.error('Standalone studio build must not ship the browser-direct upstream model fallback.');
  process.exit(1);
}

const studioEntryCssPath = path.join(studioAssetsDir, studioCssMatch[1]);
if (!fs.existsSync(studioEntryCssPath)) {
  console.error(`Studio entry CSS is missing: ${studioEntryCssPath}`);
  process.exit(1);
}

const studioEntryCssBytes = fs.statSync(studioEntryCssPath).size;
if (studioEntryCssBytes > maxStudioEntryCssBytes) {
  console.error([
    'Studio entry CSS budget failed.',
    `Expected ${studioCssMatch[1]} to be <= ${maxStudioEntryCssBytes} bytes.`,
    `Actual: ${studioEntryCssBytes} bytes.`,
    'Keep non-first-screen CSS in lazy component chunks.'
  ].join('\n'));
  process.exit(1);
}

const cssAssets = fs.readdirSync(studioAssetsDir)
  .filter((file) => file.endsWith('.css'))
  .map((file) => ({
    file,
    body: fs.readFileSync(path.join(studioAssetsDir, file), 'utf8')
  }));
const mainCss = cssAssets.find((asset) => asset.file === studioCssMatch[1]);
if (cssAssets.some((asset) => asset.body.includes('\uFEFF'))) {
  console.error('Studio CSS assets must not retain UTF-8 BOM characters after bundling.');
  process.exit(1);
}
const lazyCssAssets = cssAssets.filter((asset) => asset.file !== studioCssMatch[1]);
const htmlCssLinks = [...html.matchAll(/<link[^>]+rel=["']stylesheet["'][^>]+href=["']\/studio\/studio-assets\/([^"']+\.css)["']/g)].map((m) => m[1]);
if (!htmlCssLinks.length) {
  console.error('Studio HTML stylesheet check failed: expected at least one <link rel="stylesheet"> in dist/studio.html.');
  process.exit(1);
}
for (const linkedFile of htmlCssLinks) {
  const asset = cssAssets.find((item) => item.file === linkedFile);
  if (!asset) {
    console.error(`Linked stylesheet is missing from dist/studio-assets: ${linkedFile}`);
    process.exit(1);
  }
  if (/@layer\b/.test(asset.body) && !asset.body.startsWith(expectedLayerOrderDeclaration)) {
    console.error([
      `Studio @layer cascade order lock failed in ${linkedFile}.`,
      `Expected every @layer CSS asset linked by dist/studio.html (especially first-loaded shared chunks) to start with:`,
      expectedLayerOrderDeclaration
    ].join('\n'));
    process.exit(1);
  }
}

function assertLazyCssSelector(selector, label) {
  if (mainCss?.body.includes(selector)) {
    console.error([
      'Studio lazy CSS split check failed.',
      `${label} styles are present in the first-screen CSS asset ${studioCssMatch[1]}.`,
      'Move that selector back into a lazy component stylesheet.'
    ].join('\n'));
    process.exit(1);
  }

  if (!lazyCssAssets.some((asset) => asset.body.includes(selector))) {
    console.error([
      'Studio lazy CSS split check failed.',
      `${label} styles were not found in any lazy CSS asset.`,
      `Looked for selector fragment: ${selector}`
    ].join('\n'));
    process.exit(1);
  }
}

assertLazyCssSelector('settingsOverlay', 'Provider/settings');
assertLazyCssSelector('galleryWorkspacePanel.inspirationWorkspace', 'Gallery workspace');
assertLazyCssSelector('galleryLicenseLine', 'Gallery workspace base');
assertLazyCssSelector('regenerateDialogBackdrop', 'Regenerate dialog');

console.log([
  'Studio subpath build asset base check passed.',
  `Entry chunk: ${studioEntryBytes} bytes.`,
  `Entry CSS: ${studioEntryCssBytes} bytes.`
].join(' '));
