import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

const server = await createServer({
  logLevel: 'silent',
  server: { middlewareMode: true },
  appType: 'custom'
});

const { StudioErrorBoundary } = await server.ssrLoadModule('/src/studio/components/StudioErrorBoundary.jsx');

test.after(async () => {
  await server.close();
});

function collectText(node) {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(collectText).join(' ');
  if (node.props) return collectText(node.props.children);
  return '';
}

test('StudioErrorBoundary captures errors and redacts leaked secrets across all scopes', () => {
  const err = new Error('Crash with Bearer tok123456 and sk-secret98765432 and ?key=hidden_q');
  const nextState = StudioErrorBoundary.getDerivedStateFromError(err);
  assert.equal(nextState.error, err);

  for (const scope of ['root', 'panel', 'modal']) {
    const boundary = new StudioErrorBoundary({ scope, children: null });
    boundary.state = nextState;
    const text = collectText(boundary.render());
    assert(!text.includes('tok123456'), `${scope}: bearer token leaked`);
    assert(!text.includes('sk-secret98765432'), `${scope}: sk token leaked`);
    assert(!text.includes('hidden_q'), `${scope}: query key leaked`);
    assert(text.includes('[REDACTED]'), `${scope}: redaction placeholder missing`);
  }
});

test('StudioErrorBoundary invokes retry and cache-recovery callbacks safely', () => {
  let retried = 0;
  let cleared = 0;
  const boundary = new StudioErrorBoundary({
    scope: 'root',
    onRetry: () => { retried += 1; },
    onClearCache: () => { cleared += 1; },
    children: 'ok'
  });
  let stateUpdated = null;
  boundary.setState = (patch) => { stateUpdated = patch; };
  boundary.handleRetry();
  assert.deepEqual(stateUpdated, { error: null });
  assert.equal(retried, 1);

  boundary.handleRecoverCacheAndReload();
  assert.equal(cleared, 1);
  assert.deepEqual(stateUpdated, { error: null });
});
