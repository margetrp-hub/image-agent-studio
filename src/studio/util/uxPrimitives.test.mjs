import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeWordDiff,
  createDelayedLoading,
  createFieldValidationFlow,
  findZeroResultSuggestions,
  isPointInSafeTriangle,
  normalizeForgivingInput,
  snapToMagneticDetent
} from './uxPrimitives.js';

test('uxPrimitives covers detent hysteresis, safe triangle, forgiving API key, validation, fuzzy rescue, and word diff', async () => {
  assert.equal(isPointInSafeTriangle({ x: 120, y: 120 }, { x: 100, y: 100 }, { left: 140, right: 300, top: 80, bottom: 200 }), true);
  assert.equal(isPointInSafeTriangle({ x: 40, y: 100 }, { x: 100, y: 100 }, { left: 140, right: 300, top: 80, bottom: 200 }), false);

  assert.deepEqual(snapToMagneticDetent(1.02, [1], 0.035), { value: 1, snapped: true, detent: 1 });
  assert.deepEqual(snapToMagneticDetent(1.04, [1], 0.035, { activeDetent: 1 }), { value: 1, snapped: true, detent: 1 });
  assert.deepEqual(snapToMagneticDetent(1.08, [1], 0.035, { activeDetent: 1 }), { value: 1.08, snapped: false, detent: null });

  assert.equal(normalizeForgivingInput('  Bearer  ｓｋ-123\n456 ', 'apiKey'), 'sk-123456');

  const flow = createFieldValidationFlow((v) => (v.trim().length < 2 ? '太短' : null));
  assert.equal(flow.onInput('a').error, null);
  assert.equal(flow.onBlur('a').error, '太短');
  assert.equal(flow.onInput('ab').status, 'valid');

  const rescued = findZeroResultSuggestions('设之', [
    { id: 'settings', label: '打开供应商与连接设置', hint: '设置' },
    { id: 'compare', label: '打开前后对比', hint: '对比' }
  ], { getText: (x) => [x.label, x.hint] });
  assert.equal(rescued[0]?.id, 'settings');

  const diff = computeWordDiff('一只猫坐在草地上', '一只黑猫坐在阳光草地上');
  assert.ok(diff.some((p) => p.type === 'added' && p.text.includes('黑')));
  assert.ok(diff.some((p) => p.type === 'added' && p.text.includes('阳光')));

  const states = [];
  const loader = createDelayedLoading({ delayMs: 30, minDurationMs: 40, onChange: (v) => states.push(v) });
  loader.setLoading(true);
  await new Promise((r) => setTimeout(r, 10));
  loader.setLoading(false);
  await new Promise((r) => setTimeout(r, 35));
  assert.deepEqual(states, []);
  loader.destroy();
});
