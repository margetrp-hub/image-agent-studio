import test from 'node:test';
import assert from 'node:assert/strict';
import { checkFrontendSourcesInMemory } from './check-frontend-symbols.mjs';

const baseContractModule = `
export function buildCreationDeskProps({ sessionState, libraryState }) {
  return {
    sessionState: { sessionId: sessionState.sessionId, t: sessionState.t },
    libraryState: { selectedCase: libraryState.selectedCase ?? null }
  };
}
`;

test('checkFrontendSourcesInMemory passes valid static two-level contract callers', () => {
  const res = checkFrontendSourcesInMemory({
    'src/contract.js': baseContractModule,
    'src/App.jsx': `
      import { buildCreationDeskProps } from './contract.js';
      export function App() {
        const t = (k) => k;
        return buildCreationDeskProps({
          sessionState: { sessionId: 's1', t },
          libraryState: { selectedCase: null }
        });
      }
    `
  });
  assert.deepEqual(res.issues, []);
});

test('checkFrontendSourcesInMemory rejects unknown group, missing group, unknown key, missing key, and non-static bypasses', () => {
  const unknownAndMissingKey = checkFrontendSourcesInMemory({
    'src/contract.js': baseContractModule,
    'src/BadKeys.jsx': `
      import { buildCreationDeskProps } from './contract.js';
      export function BadKeys() {
        return buildCreationDeskProps({
          sessionState: { sessionId: 's1', extraKey: 1 },
          libraryState: { selectedCase: null },
          rogueGroup: { foo: 1 }
        });
      }
    `
  });
  assert.ok(unknownAndMissingKey.issues.some((x) => x.includes('unknown nested key "sessionState.extraKey"')));
  assert.ok(unknownAndMissingKey.issues.some((x) => x.includes('missing nested key "sessionState.t"')));
  assert.ok(unknownAndMissingKey.issues.some((x) => x.includes('unknown group "rogueGroup"')));

  const nonStaticBypass = checkFrontendSourcesInMemory({
    'src/contract.js': baseContractModule,
    'src/Bypass.jsx': `
      import { buildCreationDeskProps } from './contract.js';
      export function Bypass(dynamicSession) {
        return buildCreationDeskProps({
          sessionState: dynamicSession,
          libraryState: { selectedCase: null }
        });
      }
    `
  });
  assert.ok(nonStaticBypass.issues.some((x) => x.includes('non-static domain group "sessionState"')));

  const missingGroup = checkFrontendSourcesInMemory({
    'src/contract.js': baseContractModule,
    'src/MissingGroup.jsx': `
      import { buildCreationDeskProps } from './contract.js';
      export function MissingGroup() {
        return buildCreationDeskProps({
          sessionState: { sessionId: 's1', t: (k) => k }
        });
      }
    `
  });
  assert.ok(missingGroup.issues.some((x) => x.includes('missing group "libraryState"')));
});

test('checkFrontendSourcesInMemory rejects unknown JSX props and prevents cross-module spread name collisions', () => {
  const res = checkFrontendSourcesInMemory({
    'src/Target.jsx': `
      export function Target({ title }) {
        return title;
      }
    `,
    'src/useDeskPanelProps.js': `
      export function buildDeskPanelProps() {
        const regenerateProps = { secretInternalProp: true };
        return { regenerateProps };
      }
    `,
    'src/Caller.jsx': `
      import { Target } from './Target.jsx';
      export function Caller() {
        const regenerateProps = { unrelatedProp: 1 };
        return (
          <>
            <Target title="ok" badProp={1} />
            <Target {...regenerateProps} />
          </>
        );
      }
    `
  });
  assert.ok(res.issues.some((x) => x.includes('unknown prop "badProp" passed to <Target>')));
  assert.ok(res.issues.some((x) => x.includes('unknown spread prop "unrelatedProp" passed to <Target>')));
  assert.ok(!res.issues.some((x) => x.includes('secretInternalProp')), 'Must not match unrelated module bundle name across files');
});

test('checkFrontendSourcesInMemory enforces CanvasPlane 6-bundle keys, buildDeskPanelProps derived checks, and useDeskViewModels spread', () => {
  const res = checkFrontendSourcesInMemory({
    'src/CanvasPlane.jsx': `
      export function CanvasPlane({
        viewportState,
        graphState,
        editorState,
        generationState,
        previewState,
        nodeActions
      }) {
        const { canvasTitle } = viewportState;
        const { zoomLevel } = graphState;
        const { editorOpen } = editorState;
        const { busy } = generationState;
        const { openPreview } = previewState;
        const { selectNode } = nodeActions;
        return [canvasTitle, zoomLevel, editorOpen, busy, openPreview, selectNode];
      }
    `,
    'src/useDeskPanelProps.js': `
      export function buildDeskPanelProps({ derived }) {
        const { ready, count } = derived;
        const canvasPlaneProps = {
          viewportState: { canvasTitle: ready, extraMeta: count },
          graphState: {},
          editorState: { editorOpen: false },
          generationState: { busy: false },
          previewState: { openPreview: () => {} },
          nodeActions: { selectNode: () => {} }
        };
        return { canvasPlaneProps };
      }
    `,
    'src/useDeskViewModels.js': `
      import { buildDeskPanelProps } from './useDeskPanelProps.js';
      export function useDeskViewModels(dynamicArgs) {
        const panelProps = buildDeskPanelProps({ derived: { ready: true, extraKey: 1 } });
        return { ownKey: panelProps };
      }
    `,
    'src/BadTopCallers.jsx': `
      import { buildDeskPanelProps } from './useDeskPanelProps.js';
      export function BadTopCallers(dyn) {
        const a = buildDeskPanelProps(dyn);
        const b = buildDeskPanelProps({ ...dyn, derived: { ready: true, count: 1 } });
        const c = buildDeskPanelProps({});
        const d = buildDeskPanelProps({ derived: dyn });
        return [a, b, c, d];
      }
    `
  });

  assert.ok(res.issues.some((x) => x.includes('unknown canvasPlaneProps key "viewportState.extraMeta"')));
  assert.ok(res.issues.some((x) => x.includes('missing canvasPlaneProps key "graphState.zoomLevel"')));
  assert.ok(res.issues.some((x) => x.includes('useDeskViewModels return must spread ...panelProps')));
  assert.ok(res.issues.some((x) => x.includes('unknown key "derived.extraKey" passed to buildDeskPanelProps()')));
  assert.ok(res.issues.some((x) => x.includes('missing key "derived.count" passed to buildDeskPanelProps()')));
  assert.equal(res.issues.filter((x) => x.includes('non-static argument passed to buildDeskPanelProps()')).length, 2);
  assert.ok(res.issues.some((x) => x.includes('missing "derived" bundle passed to buildDeskPanelProps()')));
  assert.ok(res.issues.some((x) => x.includes('non-static derived bundle passed to buildDeskPanelProps()')));
});

test('checkFrontendSourcesInMemory blocks namespace/same-file bypasses, memo CanvasPlane omissions, top-level contract breaches, scope shadowing, and useDeskViewModels early returns', () => {
  const bypassRes = checkFrontendSourcesInMemory({
    'src/CanvasPlane.jsx': `
      import { memo } from 'react';
      export const CanvasPlane = memo(function CanvasPlane({ viewportState, graphState, editorState, generationState, previewState }) {
        const { zoom } = viewportState;
        const { nodes } = graphState;
        const { open } = editorState;
        const { busy } = generationState;
        const { url } = previewState;
        return [zoom, nodes, open, busy, url];
      });
    `,
    'src/useDeskPanelProps.js': `
      export function buildDeskPanelProps({ state, derived }) {
        const { ready } = derived;
        const canvasPlaneProps = {
          viewportState: { zoom: ready },
          graphState: { nodes: [] },
          editorState: { open: false },
          generationState: { busy: false },
          previewState: { url: '' },
          nodeActions: {}
        };
        const selfBypass = buildDeskPanelProps({ state, derived: { ready: true }, bogusTop: 1 });
        return { state, canvasPlaneProps, selfBypass };
      }
    `,
    'src/NamespaceAndScopeBypass.jsx': `
      import * as panelMod from './useDeskPanelProps.js';
      export function shadowSource() {
        const cfg = { state: {}, derived: { ready: true } };
        return cfg;
      }
      export function Caller(cfg) {
        const dynNs = panelMod.buildDeskPanelProps(cfg);
        const nestedDynDerived = panelMod.buildDeskPanelProps({ derived: { ...cfg } });
        return [dynNs, nestedDynDerived];
      }
    `,
    'src/EarlyReturnVm.js': `
      import { buildDeskPanelProps } from './useDeskPanelProps.js';
      export function useDeskViewModels(flag) {
        const panelProps = buildDeskPanelProps({ state: {}, derived: { ready: true } });
        if (flag) return { partial: true };
        return { ...panelProps };
      }
    `
  });

  assert.ok(bypassRes.issues.some((x) => x.includes('CanvasPlane is missing destructured domain group "nodeActions"')));
  assert.ok(bypassRes.issues.some((x) => x.includes('unknown top-level prop "bogusTop" passed to buildDeskPanelProps()')));
  assert.ok(bypassRes.issues.some((x) => x.includes('non-static argument passed to panelMod.buildDeskPanelProps()')));
  assert.ok(bypassRes.issues.some((x) => x.includes('missing top-level prop "state" passed to panelMod.buildDeskPanelProps()')));
  assert.ok(bypassRes.issues.some((x) => x.includes('non-static derived bundle passed to panelMod.buildDeskPanelProps()')));
  assert.ok(bypassRes.issues.some((x) => x.includes('useDeskViewModels return must spread ...panelProps')));

  const cleanRes = checkFrontendSourcesInMemory({
    'src/CanvasPlane.jsx': `
      export function CanvasPlane({ viewportState, graphState, editorState, generationState, previewState, nodeActions }) {
        const { zoom } = viewportState;
        const { nodes } = graphState;
        const { open } = editorState;
        const { busy } = generationState;
        const { url } = previewState;
        const { select } = nodeActions;
        return [zoom, nodes, open, busy, url, select];
      }
    `,
    'src/useDeskPanelProps.js': `
      export function buildDeskPanelProps({ state, derived }) {
        const { ready } = derived;
        const canvasPlaneProps = {
          viewportState: { zoom: ready },
          graphState: { nodes: [] },
          editorState: { open: false },
          generationState: { busy: false },
          previewState: { url: '' },
          nodeActions: { select: () => {} }
        };
        return { state, canvasPlaneProps };
      }
    `,
    'src/useDeskViewModels.js': `
      import { buildDeskPanelProps } from './useDeskPanelProps.js';
      export function useDeskViewModels() {
        const panelProps = buildDeskPanelProps({ state: {}, derived: { ready: true } });
        return { ownAction: () => {}, ...panelProps };
      }
    `
  });
  assert.deepEqual(cleanRes.issues, []);
});
