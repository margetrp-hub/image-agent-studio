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
