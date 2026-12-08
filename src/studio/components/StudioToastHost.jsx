// Lucian UX/UI Prompt #435 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#435
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AlertCircle, AlertTriangle, Info, X } from 'lucide-react';
import { markStudioToastLeaving, removeStudioToast } from '../util/toastBus.js';
import '../../styles/studio.toast.css';

const MAX_VISIBLE_STACK = 3;
const STACK_GAP = 14;
const LEAVE_DURATION_MS = 280;

function ToastGlyph({ variant }) {
  if (variant === 'error') {
    return <AlertCircle size={15} aria-hidden="true" />;
  }
  if (variant === 'warning') {
    return <AlertTriangle size={15} aria-hidden="true" />;
  }
  if (variant === 'info') {
    return <Info size={15} aria-hidden="true" />;
  }
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="studioToastCheckSvg">
      <path d="M5.5 12.8 10 17.2 18.8 7.6" />
    </svg>
  );
}

export function StudioToastHost({ items = [], t = (key, fallback) => fallback || key }) {
  const regionRef = useRef(null);
  const cardRefs = useRef(new Map());
  const timersRef = useRef(new Map());
  const remainingRef = useRef(new Map());
  const startedAtRef = useRef(new Map());
  const leaveHoverTimerRef = useRef(0);
  const announcedIdsRef = useRef(new Set());
  const [expanded, setExpanded] = useState(false);
  const [heights, setHeights] = useState({});
  const [dragState, setDragState] = useState({});
  const [livePoliteText, setLivePoliteText] = useState('');
  const [liveAssertiveText, setLiveAssertiveText] = useState('');

  const dismiss = useCallback((id, dir = 0) => {
    const existing = timersRef.current.get(id);
    if (existing) {
      window.clearTimeout(existing);
      timersRef.current.delete(id);
    }
    remainingRef.current.delete(id);
    startedAtRef.current.delete(id);
    markStudioToastLeaving(id, dir);
    window.setTimeout(() => removeStudioToast(id), LEAVE_DURATION_MS);
  }, []);

  // Announce new toasts to assistive technology without turning the stack container into an aria-live region.
  useEffect(() => {
    for (const item of items) {
      if (item.leaving || announcedIdsRef.current.has(item.id)) continue;
      announcedIdsRef.current.add(item.id);
      const message = [item.title, item.description].filter(Boolean).join(' — ');
      if (!message) continue;
      if (typeof document !== 'undefined' && typeof document.ariaNotify === 'function') {
        try {
          document.ariaNotify(message, { priority: item.variant === 'error' ? 'high' : 'normal' });
          continue;
        } catch {
          // Fall back to live region spans.
        }
      }
      if (item.variant === 'error') {
        setLiveAssertiveText('');
        window.requestAnimationFrame(() => setLiveAssertiveText(message));
      } else {
        setLivePoliteText('');
        window.requestAnimationFrame(() => setLivePoliteText(message));
      }
    }
    const activeIds = new Set(items.map((item) => item.id));
    for (const id of Array.from(announcedIdsRef.current)) {
      if (!activeIds.has(id)) announcedIdsRef.current.delete(id);
    }
  }, [items]);

  // Progressive Top-Layer promotion via Popover API when supported.
  useEffect(() => {
    const el = regionRef.current;
    if (!el || typeof el.showPopover !== 'function') return;
    if (items.length > 0) {
      if (!el.matches(':popover-open')) {
        try { el.showPopover(); } catch { /* Ignore unsupported / disconnected state */ }
      }
    } else if (el.matches(':popover-open')) {
      try { el.hidePopover(); } catch { /* Ignore */ }
    }
  }, [items.length]);

  // Manage per-toast auto-dismiss timers with hover/focus pause.
  useEffect(() => {
    const activeIds = new Set(items.map((item) => item.id));
    for (const [id, handle] of timersRef.current.entries()) {
      if (!activeIds.has(id)) {
        window.clearTimeout(handle);
        timersRef.current.delete(id);
        remainingRef.current.delete(id);
        startedAtRef.current.delete(id);
      }
    }

    items.forEach((item) => {
      if (item.leaving) {
        const handle = timersRef.current.get(item.id);
        if (handle) {
          window.clearTimeout(handle);
          timersRef.current.delete(item.id);
        }
        return;
      }
      if (!remainingRef.current.has(item.id)) {
        remainingRef.current.set(item.id, item.durationMs || 3400);
      }
      if (expanded) {
        const handle = timersRef.current.get(item.id);
        if (handle) {
          window.clearTimeout(handle);
          timersRef.current.delete(item.id);
          const startedAt = startedAtRef.current.get(item.id) || Date.now();
          const left = remainingRef.current.get(item.id) || 1200;
          remainingRef.current.set(item.id, Math.max(600, left - (Date.now() - startedAt)));
        }
      } else if (!timersRef.current.has(item.id)) {
        const left = remainingRef.current.get(item.id) || item.durationMs || 3400;
        startedAtRef.current.set(item.id, Date.now());
        const handle = window.setTimeout(() => dismiss(item.id, 0), left);
        timersRef.current.set(item.id, handle);
      }
    });
  }, [items, expanded, dismiss]);

  useEffect(() => () => {
    window.clearTimeout(leaveHoverTimerRef.current);
    timersRef.current.forEach((handle) => window.clearTimeout(handle));
    timersRef.current.clear();
  }, []);

  useLayoutEffect(() => {
    if (!items.length) return;
    const next = {};
    let changed = false;
    items.forEach((item) => {
      const node = cardRefs.current.get(item.id);
      if (node) {
        const h = node.offsetHeight || 58;
        next[item.id] = h;
        if (heights[item.id] !== h) changed = true;
      }
    });
    if (changed) setHeights((prev) => ({ ...prev, ...next }));
  }, [items, expanded]);

  // Compute stacked transforms (Lucian #435 spring stack layout).
  const activeItems = items.filter((item) => !item.leaving);
  const stackPositions = new Map();
  let expandedY = 0;
  let stackHeight = 0;
  activeItems.forEach((item, idx) => {
    const h = heights[item.id] || 58;
    const hidden = idx >= MAX_VISIBLE_STACK;
    if (expanded) {
      stackPositions.set(item.id, { y: expandedY, scale: 1, opacity: hidden ? 0 : 1, hidden, z: 30 - idx });
      if (!hidden) expandedY += h + STACK_GAP;
    } else {
      const y = hidden ? 30 : idx * 11;
      const scale = hidden ? 0.86 : 1 - idx * 0.045;
      const opacity = hidden ? 0 : Math.max(0.78, 1 - idx * 0.1);
      stackPositions.set(item.id, { y, scale, opacity, hidden, z: 30 - idx });
    }
    if (idx === 0) stackHeight = h;
  });
  const regionMinHeight = activeItems.length
    ? (expanded ? Math.max(stackHeight, expandedY - STACK_GAP) : stackHeight + Math.min(2, Math.max(0, activeItems.length - 1)) * 11)
    : 0;

  const handlePointerDown = (item, event) => {
    if (event.button !== 0 || event.target.closest('button, a')) return;
    const card = cardRefs.current.get(item.id);
    if (!card) return;
    card.setPointerCapture?.(event.pointerId);
    const startX = event.clientX;
    let lastX = startX;
    let lastT = event.timeStamp;
    let dx = 0;
    let velocity = 0;

    const onMove = (moveEvent) => {
      dx = moveEvent.clientX - startX;
      const dt = moveEvent.timeStamp - lastT;
      if (dt > 0) velocity = (moveEvent.clientX - lastX) / dt;
      lastX = moveEvent.clientX;
      lastT = moveEvent.timeStamp;
      setDragState((prev) => ({ ...prev, [item.id]: { dragging: true, dx } }));
    };

    const onEnd = () => {
      card.removeEventListener('pointermove', onMove);
      card.removeEventListener('pointerup', onEnd);
      card.removeEventListener('pointercancel', onEnd);
      setDragState((prev) => {
        const copy = { ...prev };
        delete copy[item.id];
        return copy;
      });
      if (Math.abs(dx) > 76 || Math.abs(velocity) > 0.55) {
        const dir = (Math.abs(velocity) > 0.55 ? velocity : dx) > 0 ? 1 : -1;
        dismiss(item.id, dir);
      }
    };

    card.addEventListener('pointermove', onMove);
    card.addEventListener('pointerup', onEnd);
    card.addEventListener('pointercancel', onEnd);
  };

  return (
    <>
      <div className="studioToastLiveSrOnly" role="status" aria-live="polite" aria-atomic="true">
        {livePoliteText}
      </div>
      <div className="studioToastLiveSrOnly" role="alert" aria-live="assertive" aria-atomic="true">
        {liveAssertiveText}
      </div>
      <section
        ref={regionRef}
        popover="manual"
        className={`studioToastRegion${expanded ? ' isExpanded isPaused' : ''}${items.length === 0 ? ' isEmpty' : ''}`}
        role="region"
        aria-label={t('toast.regionLabel', '通知')}
        style={regionMinHeight ? { minHeight: `${regionMinHeight}px` } : undefined}
        onPointerEnter={() => {
          window.clearTimeout(leaveHoverTimerRef.current);
          setExpanded(true);
        }}
        onPointerLeave={() => {
          window.clearTimeout(leaveHoverTimerRef.current);
          leaveHoverTimerRef.current = window.setTimeout(() => {
            if (!regionRef.current?.contains(document.activeElement)) setExpanded(false);
          }, 140);
        }}
        onFocus={() => setExpanded(true)}
        onBlur={(event) => {
          if (!regionRef.current?.contains(event.relatedTarget)) setExpanded(false);
        }}
      >
        {items.map((item) => {
          const layout = stackPositions.get(item.id) || { y: 0, scale: 0.96, opacity: 0, hidden: false, z: 1 };
          const drag = dragState[item.id];
          const xOffset = item.leaving && item.leaveDir
            ? `${item.leaveDir * 120}px`
            : drag?.dragging
              ? `${drag.dx}px`
              : '0px';
          const yOffset = item.leaving && !item.leaveDir ? `${layout.y - 12}px` : `${layout.y}px`;
          const scale = item.leaving ? 0.95 : layout.scale;
          const opacity = item.leaving ? 0 : layout.opacity;
          const hidden = !item.leaving && layout.hidden;

          return (
            <div
              key={item.id}
              ref={(node) => {
                if (node) cardRefs.current.set(item.id, node);
                else cardRefs.current.delete(item.id);
              }}
              tabIndex={hidden ? -1 : 0}
              data-variant={item.variant}
              aria-hidden={hidden || undefined}
              className={`studioToastCard${item.leaving ? ' isLeaving' : ''}${drag?.dragging ? ' isDragging' : ''}${hidden ? ' isHidden' : ''}`}
              style={{
                '--toast-x': xOffset,
                '--toast-y': yOffset,
                '--toast-s': scale,
                '--toast-dur': `${item.durationMs || 3400}ms`,
                opacity,
                zIndex: layout.z
              }}
              onPointerDown={(event) => handlePointerDown(item, event)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.preventDefault();
                  event.stopPropagation();
                  dismiss(item.id, 0);
                }
              }}
            >
              <span className={`studioToastIcon is-${item.variant}`}>
                <ToastGlyph variant={item.variant} />
              </span>
              <div className="studioToastBody">
                {item.title ? <strong className="studioToastTitle">{item.title}</strong> : null}
                {item.description ? <p className="studioToastDesc">{item.description}</p> : null}
              </div>
              {item.action ? (
                <button
                  type="button"
                  className="studioToastAction"
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={(event) => {
                    event.stopPropagation();
                    try {
                      item.action.onClick();
                    } finally {
                      dismiss(item.id, 0);
                    }
                  }}
                >
                  {item.action.label}
                </button>
              ) : null}
              <button
                type="button"
                className="studioToastClose"
                onClick={() => dismiss(item.id, 0)}
                aria-label={t('toast.dismiss', '关闭通知')}
              >
                <X size={13} aria-hidden="true" />
              </button>
              <span className="studioToastProgress" aria-hidden="true" />
            </div>
          );
        })}
      </section>
    </>
  );
}

export default StudioToastHost;
