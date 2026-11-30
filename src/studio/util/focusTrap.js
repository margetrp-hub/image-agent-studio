export const FOCUSABLE_SELECTOR = [
  'a[href]:not([tabindex="-1"])',
  'button:not([disabled]):not([tabindex="-1"])',
  'textarea:not([disabled]):not([tabindex="-1"])',
  'input:not([disabled]):not([tabindex="-1"])',
  'select:not([disabled]):not([tabindex="-1"])',
  '[tabindex]:not([tabindex="-1"])'
].join(', ');

function isKeyboardFocusable(el) {
  if (!el || el.disabled) return false;
  if (el.getAttribute?.('aria-hidden') === 'true' || el.closest?.('[aria-hidden="true"]')) return false;
  const rawTabIndex = el.getAttribute?.('tabindex');
  if (rawTabIndex === '-1') return false;
  if (typeof el.tabIndex === 'number' && el.tabIndex < 0) return false;
  return true;
}

/** Keep keyboard Tab focus inside an active dialog or mobile drawer container. */
export function trapTabKey(container, event) {
  if (!container || event.key !== 'Tab') return;
  const focusables = Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR)).filter(isKeyboardFocusable);
  if (!focusables.length) {
    event.preventDefault();
    container.focus?.();
    return;
  }
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  const active = document.activeElement;
  if (!container.contains(active)) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  } else if (event.shiftKey && (active === first || active === container)) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && active === last) {
    event.preventDefault();
    first.focus();
  }
}
