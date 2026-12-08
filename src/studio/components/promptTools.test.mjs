import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { createServer } from 'vite';

const require = createRequire(import.meta.url);
const React = (await import(pathToFileURL(fs.realpathSync.native(require.resolve('react'))).href)).default;
const { renderToStaticMarkup } = await import(pathToFileURL(fs.realpathSync.native(require.resolve('react-dom/server'))).href);

const server = await createServer({
  root: fs.realpathSync.native(process.cwd()),
  logLevel: 'silent',
  server: { middlewareMode: true },
  appType: 'custom'
});

const { PromptSectionList, promptSectionsFromText } = await server.ssrLoadModule('/src/studio/components/promptTools.jsx');
const { normalizeLibraryPayload } = await server.ssrLoadModule('/src/studio/util/library.js');

test.after(async () => {
  await server.close();
});

test('promptSectionsFromText assigns sequential numbers without skipping odd/even indices', () => {
  const multiLinePrompt = [
    'Vertical 9:16 isometric cutaway infographic "Urban Metabolism Atlas".',
    'Smart city from sky to bedrock: skyscrapers, streets, subway, utility tunnels.',
    'Engineering white paper visual language with scientific atlas typography and crisp lines.'
  ].join('\n');
  const lineSections = promptSectionsFromText(multiLinePrompt);
  assert.deepEqual(
    lineSections.map((section) => section.title),
    ['提示词 1', '提示词 2', '提示词 3']
  );

  const longSentencePrompt = [
    'First very detailed architectural cutaway visual instruction spanning camera angle and daylight atmosphere across elevated walkways and sunken plazas.',
    'Second detailed layer focusing on underground metro tunnels, water distribution pipes, fiber conduits, and thermal energy storage vaults.',
    'Third crisp editorial diagram aesthetic with bilingual technical labels and neutral archival paper contrast.'
  ].join(' ');
  const sentenceSections = promptSectionsFromText(longSentencePrompt);
  assert.deepEqual(
    sentenceSections.map((section) => section.title),
    ['提示词 1', '提示词 2', '提示词 3']
  );

  const fullCase1 = 'Vertical 9:16 isometric cutaway infographic "城市生命系统图谱 / Urban Metabolism Atlas". Smart city from sky to bedrock: skyscrapers, streets, subway, utility tunnels, water/sewage/gas/heating pipes, fiber, data center, flood tanks, aquifers, geothermal wells, bedrock. Color-coded flows for power/water/data/traffic/waste. 12 numbered panels bilingual CN/EN: 能源/水循环/交通/数据/垃圾/建筑/公共服务/ 物流/气候韧性/生态/地质/治理看板. 24h timeline at bottom. Style: engineering white paper + scientific atlas, light paper bg, crisp lines, 8K. No cyberpunk, no gibberish text, must show both above AND below ground.';
  const joinedText = promptSectionsFromText(fullCase1).map((section) => section.body).join('\n');
  assert(joinedText.includes('must show both above AND below ground.'));
});

test('promptSectionsFromText keeps JSON and placeholder JSON templates intact as a single structured section', () => {
  const compactJson = '{"type":"product","subject":"VR headset","footer":{"right_logo":"Meta"}}';
  const compactSections = promptSectionsFromText(compactJson);
  assert.equal(compactSections.length, 1);
  assert.equal(compactSections[0].isStructured, true);
  assert.equal(compactSections[0].title, 'JSON 提示词');
  assert(compactSections[0].body.includes('\n'));
  assert(compactSections[0].body.includes('"right_logo": "Meta"'));

  const templateJson = [
    '{',
    '  "type": "exploded view product diagram poster",',
    '  "subject": "VR headset",',
    '  "background": "{argument name="background color" default="soft purple"}",',
    '  "footer": { "right_logo": "Meta" }',
    '}'
  ].join('\n');
  const templateSections = promptSectionsFromText(templateJson);
  assert.equal(templateSections.length, 1);
  assert.equal(templateSections[0].isStructured, true);
  assert.equal(templateSections[0].body, templateJson);

  const html = renderToStaticMarkup(React.createElement(PromptSectionList, { prompt: templateJson }));
  assert(html.includes('promptSection isStructured'));
  assert(html.includes('right_logo'));
});

test('promptSectionsFromText preserves labeled Subject/Resolution sections cleanly', () => {
  const labeled = 'Subject: Minimalist ceramic vase on stone.\nLighting: Soft studio side light.\nResolution: 2K crisp render.';
  const sections = promptSectionsFromText(labeled);
  assert.deepEqual(
    sections.map((section) => section.title),
    ['Subject', 'Lighting', 'Resolution']
  );
});

test('normalizeLibraryPayload keeps /studio-api/library summaries free of staticLibrary flag for lazy detail resolution', () => {
  const payload = normalizeLibraryPayload({
    cases: [{ id: 17, title: 'VR diagram', promptPreview: '{ "type": "exploded...' }]
  });
  assert.equal(payload.cases[0].staticLibrary, undefined);
});
