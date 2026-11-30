const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'textarea:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  '[tabindex]:not([tabindex="-1"])'
].join(', ');

/** Keep keyboard Tab focus inside an active dialog or mobile drawer container. */
export function trapTabKey(container, event) {
  if (!container || event.key !== 'Tab') return;
  const focusables = Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR))
    .filter((el) => !el.disabled && el.getAttribute('aria-hidden') !== 'true' && !el.closest('[aria-hidden="true"]'));
  if (!focusables.length) {
    event.preventDefault();
    container.focus?.();
    return;
  }
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  if (!container.contains(document.activeElement)) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  } else if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}
