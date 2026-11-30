export const FOCUSABLE_SELECTOR = [
  'a[href]:not([tabindex="-1"])',
  'button:not([disabled]):not([tabindex="-1"])',
  'textarea:not([disabled]):not([tabindex="-1"])',
  'input:not([disabled]):not([tabindex="-1"])',
  'select:not([disabled]):not([tabindex="-1"])',
  '[tabindex]:not([tabindex="-1"])'
].join(', ');

export function isKeyboardFocusable(el) {
  if (!el || el.disabled || el.hidden) return false;
  if (el.getAttribute?.('aria-hidden') === 'true' || el.closest?.('[aria-hidden="true"], [hidden], [inert]')) return false;
  const rawTabIndex = el.getAttribute?.('tabindex');
  if (rawTabIndex === '-1') return false;
  if (typeof el.tabIndex === 'number' && el.tabIndex < 0) return false;
  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    try {
      const style = window.getComputedStyle(el);
      if (style && (style.display === 'none' || style.visibility === 'hidden')) return false;
    } catch {
      // Ignore synthetic test elements cleanly.
    }
  }
  return true;
}

export function getFocusableElements(container) {
  if (!container?.querySelectorAll) return [];
  return Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR)).filter(isKeyboardFocusable);
}

/** Keep keyboard Tab focus inside an active dialog or mobile drawer container. */
export function trapTabKey(container, event) {
  if (!container || event.key !== 'Tab') return;
  const focusables = getFocusableElements(container);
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
    (event.shiftKey ? last : first).focus?.();
  } else if (event.shiftKey && (active === first || active === container)) {
    event.preventDefault();
    last.focus?.();
  } else if (!event.shiftKey && active === last) {
    event.preventDefault();
    first.focus?.();
  }
}

/** Bind Tab focus trap + Escape close handler to a mounted dialog container and restore prior focus on cleanup. */
export function bindDialogFocusTrap(container, { onEscape, focusInitial = true } = {}) {
  if (!container || typeof document === 'undefined' || typeof window === 'undefined') return undefined;
  const previousActive = document.activeElement;
  if (focusInitial && !container.contains(previousActive)) {
    const focusables = getFocusableElements(container);
    (focusables[0] || container).focus?.();
  }
  const onKeyDown = (event) => {
    if (event.key === 'Escape') {
      if (onEscape) onEscape(event);
      return;
    }
    trapTabKey(container, event);
  };
  window.addEventListener('keydown', onKeyDown);
  return () => {
    window.removeEventListener('keydown', onKeyDown);
    if (previousActive && previousActive.isConnected !== false && typeof previousActive.focus === 'function') {
      previousActive.focus();
    }
  };
}
