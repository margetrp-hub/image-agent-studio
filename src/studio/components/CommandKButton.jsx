// Lucian UX/UI Prompt #471 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#471
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Command } from 'lucide-react';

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
  const capsRef = useRef(null);
  const timersRef = useRef([]);
  const pressedRef = useRef(false);
  const modHeldRef = useRef(false);
  const hoveredRef = useRef(false);
  const [modDown, setModDown] = useState(false);
  const [keyDown, setKeyDown] = useState(false);
  const [keyAsk, setKeyAsk] = useState(false);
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
    const caps = capsRef.current;
    const reduced = prefersReducedMotion();
    if (btn && caps && !reduced) {
      const br = btn.getBoundingClientRect();
      const kr = caps.getBoundingClientRect();
      const scale = br.width / (btn.offsetWidth || 1) || 1;
      const rp = document.createElement('span');
      rp.className = 'cmdKRipple';
      rp.style.left = `${(kr.left + kr.width / 2 - br.left) / scale}px`;
      rp.style.top = `${(kr.top + kr.height / 2 - br.top) / scale}px`;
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

  const playChord = () => {
    const reduced = prefersReducedMotion();
    setKeyAsk(false);
    setModDown(true);
    schedule(() => {
      setKeyDown(true);
      triggerRippleAndBounce();
      schedule(() => {
        setKeyDown(false);
        if (!modHeldRef.current) setModDown(false);
      }, reduced ? 110 : 165);
    }, modHeldRef.current || reduced ? 0 : 60);
  };

  useEffect(() => {
    const isModifier = (event) => event.key === 'Meta' || event.key === 'Control' || event.key === 'OS';
    const isEditable = (node) => Boolean(
      node && (node.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(node.tagName))
    );

    const onKeyDown = (event) => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && (event.key === 'k' || event.key === 'K')) {
        if (!event.repeat) playChord();
        return;
      }
      if (isModifier(event) && !event.repeat && hoveredRef.current && !isEditable(document.activeElement)) {
        modHeldRef.current = true;
        setModDown(true);
        setKeyAsk(true);
      }
    };

    const onKeyUp = (event) => {
      if (isModifier(event)) {
        modHeldRef.current = false;
        setKeyAsk(false);
        setModDown(false);
      }
    };

    const onBlur = () => {
      modHeldRef.current = false;
      hoveredRef.current = false;
      pressedRef.current = false;
      setModDown(false);
      setKeyDown(false);
      setKeyAsk(false);
      setBtnDown(false);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  const handleRelease = () => {
    if (!pressedRef.current) return;
    const reduced = prefersReducedMotion();
    pressedRef.current = false;
    setBtnDown(false);
    setKeyDown(false);
    schedule(() => {
      if (!modHeldRef.current) setModDown(false);
    }, reduced ? 0 : 40);
  };

  return (
    <button
      ref={btnRef}
      type="button"
      className={`workbenchTopUtilityBtn commandKButton${btnDown ? ' isDown' : ''}${btnHit ? ' isHit' : ''}${btnPop ? ' isPop' : ''}`}
      aria-label={label}
      aria-keyshortcuts={isMac ? 'Meta+K' : 'Control+K'}
      title={isMac ? '⌘ + K' : 'Ctrl + K'}
      onPointerEnter={() => { hoveredRef.current = true; }}
      onPointerLeave={() => {
        hoveredRef.current = false;
        handleRelease();
        if (modHeldRef.current) {
          modHeldRef.current = false;
          setKeyAsk(false);
          setModDown(false);
        }
      }}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        const reduced = prefersReducedMotion();
        pressedRef.current = true;
        setBtnDown(true);
        setModDown(true);
        schedule(() => {
          if (pressedRef.current) setKeyDown(true);
        }, reduced ? 0 : 45);
      }}
      onPointerUp={handleRelease}
      onPointerCancel={handleRelease}
      onClick={(event) => {
        if (event.detail === 0) playChord();
        else triggerRippleAndBounce();
        onTrigger?.();
      }}
    >
      <Command size={14} className="cmdKIcon" aria-hidden="true" />
      <span className="cmdKLabel">{label}</span>
      <span ref={capsRef} className="cmdKCaps" aria-hidden="true">
        <kbd className={`cmdKCap${isMac ? '' : ' isWide'}${modDown ? ' isDown' : ''}`}>
          <span className="cmdKCapTop">{isMac ? '⌘' : 'Ctrl'}</span>
        </kbd>
        <kbd className={`cmdKCap${keyDown ? ' isDown' : ''}${keyAsk ? ' isAsk' : ''}`}>
          <span className="cmdKCapTop">K</span>
        </kbd>
      </span>
    </button>
  );
}
