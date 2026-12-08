// Lucian UX/UI Prompt #008 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#008
import { useEffect, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { pushStudioToast } from '../util/toastBus.js';
import '../../styles/studio.modal.css';

export function StudioModal({ open, onClose, title, className = '', overlayClassName = '', onKeyDown, children }) {
  const returnFocus = useRef(null);
  const panelRef = useRef(null);
  useEffect(() => {
    if (!returnFocus.current && typeof document !== 'undefined') {
      returnFocus.current = document.activeElement;
    }
    return () => {
      const target = returnFocus.current;
      if (target && target.isConnected && typeof target.focus === 'function') {
        requestAnimationFrame(() => {
          if (typeof document !== 'undefined' && (!document.activeElement || document.activeElement === document.body)) {
            target.focus();
          }
        });
      }
    };
  }, []);
  return (
    <Dialog.Root open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className={`studioModalOverlay ${overlayClassName}`}>
          <Dialog.Content
            ref={panelRef}
            className={`studioModalPanel ${className}`}
            aria-describedby={undefined}
            onKeyDown={onKeyDown}
            onOpenAutoFocus={(event) => {
              returnFocus.current = document.activeElement;
              const close = panelRef.current?.querySelector('.studioModalClose');
              if (close) { event.preventDefault(); close.focus(); }
            }}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              if (returnFocus.current?.isConnected) returnFocus.current.focus();
            }}
          >
            <Dialog.Title className="studioModalAccessibleTitle">{title}</Dialog.Title>
            {children}
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function CopyTextButton({ text, t = (key, fallback) => fallback || key }) {
  const [status, setStatus] = useState('idle');
  const timer = useRef(null);
  const currentText = useRef(text);
  currentText.current = text;
  useEffect(() => {
    setStatus('idle');
    return () => window.clearTimeout(timer.current);
  }, [text]);
  const copy = async () => {
    window.clearTimeout(timer.current);
    try {
      await navigator.clipboard.writeText(text);
      if (currentText.current === text) setStatus('copied');
      pushStudioToast({ title: t('toast.copied', '已复制到剪贴板'), variant: 'success', durationMs: 2200 });
    } catch {
      if (currentText.current === text) setStatus('failed');
      pushStudioToast({ title: t('toast.copyFailed', '复制失败，请手动复制'), variant: 'error', durationMs: 3200 });
    }
    timer.current = window.setTimeout(() => setStatus('idle'), 2400);
  };
  return (
    <button
      type="button"
      className={`studioModalCopy${status === 'copied' ? ' isCopied' : ''}${status === 'failed' ? ' isFailed' : ''}`}
      onClick={copy}
      aria-live="polite"
    >
      <span className="studioCopyGlyphStack" aria-hidden="true">
        <svg viewBox="0 0 16 16" className="studioCopyIconSvg">
          <rect x="5.5" y="5.5" width="8" height="8" rx="1.6" />
          <path d="M3.5 10.5H3a1.5 1.5 0 0 1-1.5-1.5V3A1.5 1.5 0 0 1 3 1.5h6A1.5 1.5 0 0 1 10.5 3v.5" />
        </svg>
        <svg viewBox="0 0 16 16" className="studioCopyCheckSvg">
          <path d="M3.2 8.4 6.5 11.7 13 4.6" />
        </svg>
      </span>
      <span className="studioCopyLabel">
        {status === 'copied'
          ? t('lightbox.copiedPrompt', '已复制')
          : status === 'failed'
            ? t('lightbox.copyFailed', '复制失败')
            : t('lightbox.copyPrompt', '复制')}
      </span>
    </button>
  );
}
