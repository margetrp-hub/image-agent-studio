import React, { cloneElement, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

function computeTooltipStyle(rect, side) {
  const gap = 8;
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  if (side === 'right') {
    return {
      top: `${Math.max(16, Math.min(rect.top + rect.height / 2, vh - 16))}px`,
      left: `${Math.min(rect.right + gap, vw - 16)}px`
    };
  }
  if (side === 'left') {
    return {
      top: `${Math.max(16, Math.min(rect.top + rect.height / 2, vh - 16))}px`,
      left: `${Math.max(16, rect.left - gap)}px`
    };
  }
  if (side === 'top') {
    return {
      top: `${Math.max(16, rect.top - gap)}px`,
      left: `${Math.max(24, Math.min(rect.left + rect.width / 2, vw - 24))}px`
    };
  }
  return {
    top: `${Math.min(rect.bottom + gap, vh - 16)}px`,
    left: `${Math.max(24, Math.min(rect.left + rect.width / 2, vw - 24))}px`
  };
}

/**
 * Glass floating tooltip anchored to viewport coordinates via portal.
 * Clones the child element directly without wrapper spans so responsive
 * utility styling and button selectors stay intact.
 */
export function Tooltip({ content, side = 'bottom', delay = 120, disabled = false, children }) {
  const [open, setOpen] = useState(false);
  const [style, setStyle] = useState(null);
  const timerRef = useRef(0);

  const clearTimer = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = 0;
    }
  };

  useEffect(() => {
    if (disabled) {
      clearTimer();
      setOpen(false);
    }
  }, [disabled]);

  useEffect(() => {
    if (!open) return undefined;
    const hide = () => {
      clearTimer();
      setOpen(false);
    };
    const onKeyDown = (event) => {
      if (event.key === 'Escape') hide();
    };
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('resize', hide);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  useEffect(() => clearTimer, []);

  if (!content || !React.isValidElement(children)) return children;

  const showAt = (target, immediate) => {
    if (disabled || !target?.getBoundingClientRect) return;
    const rect = target.getBoundingClientRect();
    if (!rect.width && !rect.height) return;
    const nextStyle = computeTooltipStyle(rect, side);
    clearTimer();
    if (immediate) {
      setStyle(nextStyle);
      setOpen(true);
      return;
    }
    timerRef.current = setTimeout(() => {
      setStyle(nextStyle);
      setOpen(true);
    }, delay);
  };

  const hideNow = () => {
    clearTimer();
    setOpen(false);
  };

  const child = children;
  const cloned = cloneElement(child, {
    onMouseEnter: (event) => {
      child.props.onMouseEnter?.(event);
      showAt(event.currentTarget, false);
    },
    onMouseLeave: (event) => {
      child.props.onMouseLeave?.(event);
      hideNow();
    },
    onFocus: (event) => {
      child.props.onFocus?.(event);
      showAt(event.currentTarget, true);
    },
    onBlur: (event) => {
      child.props.onBlur?.(event);
      hideNow();
    },
    onClick: (event) => {
      hideNow();
      child.props.onClick?.(event);
    }
  });

  return (
    <>
      {cloned}
      {open && !disabled && style && typeof document !== 'undefined'
        ? createPortal(
          <span role="tooltip" className="iasTooltip" data-side={side} style={style}>
            {content}
          </span>,
          document.body
        )
        : null}
    </>
  );
}
