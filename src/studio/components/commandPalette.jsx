import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CornerDownLeft, Search, Sparkles, X } from 'lucide-react';
import '../../styles/studio.command-palette.css';

export function CommandPalette({
  open,
  onClose,
  commands = [],
  t = (key, fallback) => fallback || key
}) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const dialogRef = useRef(null);
  const inputRef = useRef(null);
  const listRef = useRef(null);

  const filtered = useMemo(() => {
    const q = String(query || '').trim().toLowerCase();
    const enabled = (Array.isArray(commands) ? commands : []).filter((item) => item && !item.hidden);
    if (!q) return enabled;
    return enabled.filter((item) => {
      const text = [item.label, item.hint, item.group, item.keywords, item.shortcut]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return text.includes(q);
    });
  }, [commands, query]);

  useEffect(() => {
    if (!open) return undefined;
    const previousActive = document.activeElement;
    setQuery('');
    setActiveIndex(0);
    const frame = requestAnimationFrame(() => inputRef.current?.focus());
    return () => {
      cancelAnimationFrame(frame);
      if (previousActive && typeof previousActive.focus === 'function') {
        previousActive.focus();
      }
    };
  }, [open]);

  useEffect(() => {
    setActiveIndex((current) => {
      if (!filtered.length) return 0;
      return Math.min(current, filtered.length - 1);
    });
  }, [filtered.length]);

  useEffect(() => {
    if (!open) return undefined;
    const node = listRef.current?.querySelector(`[data-command-index="${activeIndex}"]`);
    node?.scrollIntoView?.({ block: 'nearest' });
    return undefined;
  }, [open, activeIndex]);

  useEffect(() => {
    if (!open) return undefined;
    const focusableSelector = 'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose?.();
      } else if (event.key === 'Tab') {
        const dialogEl = dialogRef.current;
        if (!dialogEl) return;
        const focusables = Array.from(dialogEl.querySelectorAll(focusableSelector))
          .filter((el) => !el.disabled && el.getAttribute('aria-hidden') !== 'true');
        if (!focusables.length) {
          event.preventDefault();
          dialogEl.focus?.();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (!dialogEl.contains(document.activeElement)) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        } else if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      } else if (event.key === 'ArrowDown') {
        event.preventDefault();
        setActiveIndex((current) => (filtered.length ? (current + 1) % filtered.length : 0));
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        setActiveIndex((current) => (filtered.length ? (current - 1 + filtered.length) % filtered.length : 0));
      } else if (event.key === 'Enter' && !event.isComposing) {
        const picked = filtered[activeIndex];
        if (picked && !picked.disabled) {
          event.preventDefault();
          onClose?.();
          picked.run?.();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, filtered, activeIndex, onClose]);

  if (!open) return null;

  return (
    <div
      className="commandPaletteBackdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose?.();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="commandPaletteDialog"
        role="dialog"
        aria-modal="true"
        aria-label={t('commandPalette.title', '命令面板')}
      >
        <div className="commandPaletteInputRow">
          <Search size={16} aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls="studio-command-listbox"
            aria-activedescendant={filtered[activeIndex] ? `studio-cmd-option-${filtered[activeIndex].id}` : undefined}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
            placeholder={t('commandPalette.placeholder', '搜索快捷操作、生成模式、比例预设或工具...')}
            aria-label={t('commandPalette.placeholder', '搜索快捷操作、生成模式、比例预设或工具...')}
          />
          <button
            type="button"
            className="commandPaletteClose"
            onClick={() => onClose?.()}
            aria-label={t('settings.close', '关闭')}
          >
            <X size={15} />
          </button>
        </div>

        <div ref={listRef} id="studio-command-listbox" className="commandPaletteList" role="listbox">
          {filtered.length ? filtered.map((item, index) => {
            const Icon = item.icon || Sparkles;
            const active = index === activeIndex;
            return (
              <button
                key={item.id}
                id={`studio-cmd-option-${item.id}`}
                type="button"
                role="option"
                aria-selected={active}
                data-command-index={index}
                disabled={Boolean(item.disabled)}
                className={`commandPaletteItem ${active ? 'active' : ''}`}
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => {
                  if (item.disabled) return;
                  onClose?.();
                  item.run?.();
                }}
              >
                <span className="commandPaletteItemIcon" aria-hidden="true">
                  <Icon size={15} />
                </span>
                <span className="commandPaletteItemText">
                  <strong>{item.label}</strong>
                  {item.hint ? <small>{item.hint}</small> : null}
                </span>
                {item.group ? <span className="commandPaletteGroup">{item.group}</span> : null}
                {item.shortcut ? <kbd className="commandPaletteShortcut">{item.shortcut}</kbd> : null}
              </button>
            );
          }) : (
            <div className="commandPaletteEmpty">
              {t('commandPalette.empty', '没有匹配的命令')}
            </div>
          )}
        </div>

        <footer className="commandPaletteFoot">
          <span>
            <CornerDownLeft size={12} aria-hidden="true" />
            {t('commandPalette.runHint', '回车执行')}
          </span>
          <span>{t('commandPalette.navHint', '↑↓ 切换 · Esc 关闭')}</span>
        </footer>
      </div>
    </div>
  );
}

export default CommandPalette;
