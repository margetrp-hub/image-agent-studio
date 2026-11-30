import test from 'node:test';
import assert from 'node:assert/strict';
import { trapTabKey } from './focusTrap.js';

function createMockElement({ tag = 'button', tabindex = null, disabled = false } = {}) {
  const attrs = new Map();
  if (tabindex !== null) attrs.set('tabindex', String(tabindex));
  return {
    tagName: tag.toUpperCase(),
    disabled,
    tabIndex: tabindex === '-1' ? -1 : 0,
    focused: false,
    getAttribute(name) {
      return attrs.get(name) ?? null;
    },
    closest() {
      return null;
    },
    focus() {
      globalThis.document.activeElement = this;
      this.focused = true;
    }
  };
}

test('trapTabKey excludes tabindex=-1 option buttons and wraps Tab from close button back to input', () => {
  const prevDoc = globalThis.document;
  const input = createMockElement({ tag: 'input' });
  const optionBtn = createMockElement({ tag: 'button', tabindex: '-1' });
  const closeBtn = createMockElement({ tag: 'button' });

  const container = {
    querySelectorAll(selector) {
      // Simulate CSS selector behavior with :not([tabindex="-1"])
      const excludesNegOne = selector.includes(':not([tabindex="-1"])');
      return [input, optionBtn, closeBtn].filter((el) => !(excludesNegOne && el.getAttribute('tabindex') === '-1'));
    },
    contains(el) {
      return el === input || el === optionBtn || el === closeBtn || el === container;
    },
    focus() {
      globalThis.document.activeElement = container;
    }
  };

  globalThis.document = { activeElement: closeBtn };
  try {
    let prevented = false;
    trapTabKey(container, { key: 'Tab', shiftKey: false, preventDefault() { prevented = true; } });
    assert.equal(prevented, true);
    assert.equal(globalThis.document.activeElement, input, 'Tab from close button must wrap to input, skipping tabindex=-1 options');

    prevented = false;
    trapTabKey(container, { key: 'Tab', shiftKey: true, preventDefault() { prevented = true; } });
    assert.equal(prevented, true);
    assert.equal(globalThis.document.activeElement, closeBtn, 'Shift+Tab from input must wrap back to close button');
  } finally {
    globalThis.document = prevDoc;
  }
});

test('trapTabKey skips hidden controls and wraps Shift+Tab cleanly', () => {
  const prevDoc = globalThis.document;
  const prevWindow = globalThis.window;
  const firstBtn = createMockElement({ tag: 'button' });
  const hiddenBtn = createMockElement({ tag: 'button' });
  hiddenBtn.hidden = true;
  const displayNoneBtn = createMockElement({ tag: 'button' });
  const lastBtn = createMockElement({ tag: 'button' });
  const all = [firstBtn, hiddenBtn, displayNoneBtn, lastBtn];
  const container = {
    querySelectorAll() { return all; },
    contains(el) { return all.includes(el); },
    focus() {}
  };
  globalThis.window = {
    getComputedStyle(el) {
      return el === displayNoneBtn
        ? { display: 'none', visibility: 'visible' }
        : { display: 'inline-flex', visibility: 'visible' };
    }
  };
  globalThis.document = { activeElement: firstBtn };

  try {
    let prevented = false;
    trapTabKey(container, { key: 'Tab', shiftKey: true, preventDefault() { prevented = true; } });
    assert.equal(prevented, true);
    assert.equal(lastBtn.focused, true);
    assert.equal(hiddenBtn.focused, false);
    assert.equal(displayNoneBtn.focused, false);
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWindow;
  }
});
