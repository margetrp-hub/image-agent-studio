// Lucian UX/UI Prompt #471 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#471
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Command } from 'lucide-react';
import { Tooltip } from '../../ui/index.js';

function detectMacPlatform() {
  if (typeof navigator === 'undefined') return false;
  const plat = (navigator.userAgentData && navigator.userAgentData.platform)
    || navigator.platform
    || navigator.userAgent
    || '';
  return /mac|iphone|ipad|ipod/i.test(plat);
}

function prefersReducedMotion() {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function CommandKButton({ onTrigger, label }) {
  const isMac = useMemo(() => detectMacPlatform(), []);
  const btnRef = useRef(null);
  const timersRef = useRef([]);
  const pressedRef = useRef(false);
  const [btnDown, setBtnDown] = useState(false);
  const [btnHit, setBtnHit] = useState(false);
  const [btnPop, setBtnPop] = useState(false);

  const schedule = (fn, ms) => {
    const id = window.setTimeout(fn, ms);
    timersRef.current.push(id);
    return id;
  };

  useEffect(() => () => {
    timersRef.current.forEach((id) => window.clearTimeout(id));
    timersRef.current = [];
  }, []);

  const triggerRippleAndBounce = () => {
    const btn = btnRef.current;
    const reduced = prefersReducedMotion();
    if (btn && !reduced) {
      const rp = document.createElement('span');
      rp.className = 'cmdKRipple';
      rp.style.left = `${(btn.offsetWidth || 38) / 2}px`;
      rp.style.top = `${(btn.offsetHeight || 38) / 2}px`;
      btn.appendChild(rp);
      schedule(() => rp.remove(), 760);
    }
    setBtnHit(true);
    setBtnPop(false);
    if (!reduced) {
      window.requestAnimationFrame(() => setBtnPop(true));
      schedule(() => setBtnPop(false), 540);
    }
    schedule(() => setBtnHit(false), 380);
  };

  useEffect(() => {
    const onKeyDown = (event) => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && (event.key === 'k' || event.key === 'K')) {
        if (!event.repeat) triggerRippleAndBounce();
      }
    };
    const onBlur = () => {
      pressedRef.current = false;
      setBtnDown(false);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  const handleRelease = () => {
    if (!pressedRef.current) return;
    pressedRef.current = false;
    setBtnDown(false);
  };

  const shortcutText = isMac ? '⌘K' : 'Ctrl+K';

  return (
    <Tooltip side="bottom" content={`${label} (${shortcutText})`}>
      <button
        ref={btnRef}
        type="button"
        className={`workbenchTopUtilityBtn isIconUtility commandKButton${btnDown ? ' isDown' : ''}${btnHit ? ' isHit' : ''}${btnPop ? ' isPop' : ''}`}
        aria-label={label}
        aria-keyshortcuts={isMac ? 'Meta+K' : 'Control+K'}
        onPointerLeave={handleRelease}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          pressedRef.current = true;
          setBtnDown(true);
        }}
        onPointerUp={handleRelease}
        onPointerCancel={handleRelease}
        onClick={(event) => {
          triggerRippleAndBounce();
          onTrigger?.(event);
        }}
      >
        <Command size={15} className="cmdKIcon" aria-hidden="true" />
      </button>
    </Tooltip>
  );
}
