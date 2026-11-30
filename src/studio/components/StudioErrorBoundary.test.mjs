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

const { StudioErrorBoundary } = await server.ssrLoadModule('/src/studio/components/StudioErrorBoundary.jsx');

test.after(async () => {
  await server.close();
});

test('StudioErrorBoundary renders healthy children tree unchanged', () => {
  const html = renderToStaticMarkup(
    React.createElement(
      StudioErrorBoundary,
      { scope: 'panel' },
      React.createElement('span', { 'data-testid': 'healthy-child' }, 'ok-child')
    )
  );
  assert.equal(html, '<span data-testid="healthy-child">ok-child</span>');
});

test('StudioErrorBoundary captures errors and redacts leaked secrets across all scopes in real React markup', () => {
  const err = new Error('Crash with Bearer tok123456 and sk-secret98765432 and ?key=hidden_q');
  const nextState = StudioErrorBoundary.getDerivedStateFromError(err);
  assert.equal(nextState.error, err);

  class TriggeredErrorBoundary extends StudioErrorBoundary {
    constructor(props) {
      super(props);
      this.state = StudioErrorBoundary.getDerivedStateFromError(props.simulatedError);
    }
  }

  for (const scope of ['root', 'panel', 'modal']) {
    const html = renderToStaticMarkup(
      React.createElement(TriggeredErrorBoundary, {
        scope,
        simulatedError: err,
        onClearCache: scope === 'root' ? () => {} : undefined
      })
    );
    assert(html.includes('role="alert"'), `${scope}: missing alert role in rendered HTML`);
    assert(!html.includes('tok123456'), `${scope}: bearer token leaked`);
    assert(!html.includes('sk-secret98765432'), `${scope}: sk token leaked`);
    assert(!html.includes('hidden_q'), `${scope}: query key leaked`);
    assert(html.includes('[REDACTED]'), `${scope}: redaction placeholder missing`);
    if (scope === 'root') {
      assert(html.includes('保留密钥并重置会话缓存') || html.includes('Reset session cache'), 'root: missing reset cache action');
    }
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
