// Lucian UX/UI Prompt #046 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#046
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { CornerDownLeft, Search, Sparkles, X } from 'lucide-react';
import { trapTabKey } from '../util/focusTrap.js';
import { findZeroResultSuggestions } from '../util/uxPrimitives.js';
import '../../styles/studio.command-palette.css';

function renderHighlightedText(text, rawQuery) {
  const source = String(text || '');
  const query = String(rawQuery || '').trim();
  if (!query || !source) return source;
  const lower = source.toLowerCase();
  const needle = query.toLowerCase();
  const hitIndex = lower.indexOf(needle);
  if (hitIndex >= 0) {
    return (
      <>
        {source.slice(0, hitIndex)}
        <mark className="commandPaletteMark">{source.slice(hitIndex, hitIndex + needle.length)}</mark>
        {source.slice(hitIndex + needle.length)}
      </>
    );
  }
  const tokens = needle.split(/\s+/).filter(Boolean);
  if (tokens.length <= 1) return source;
  const escaped = tokens.map((token) => token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const matcher = new RegExp(`(${escaped.join('|')})`, 'gi');
  const parts = source.split(matcher);
  return parts.map((part, idx) => (
    idx % 2 === 1 ? <mark key={idx} className="commandPaletteMark">{part}</mark> : part
  ));
}

export function CommandPalette({
  open,
  onClose,
  commands = [],
  t = (key, fallback) => fallback || key
}) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [highlightStyle, setHighlightStyle] = useState({ opacity: 0, y: 0, height: 0, instant: true });
  const dialogRef = useRef(null);
  const inputRef = useRef(null);
  const listRef = useRef(null);
  const hasPositionedRef = useRef(false);
  const composingRef = useRef(false);

  const { filtered, isRescued } = useMemo(() => {
    const q = String(query || '').trim().toLowerCase();
    const enabled = (Array.isArray(commands) ? commands : []).filter((item) => item && !item.hidden);
    const matched = !q ? enabled : enabled.filter((item) => {
      const text = [item.label, item.hint, item.group, item.keywords, item.shortcut]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return q.split(/\s+/).filter(Boolean).every((token) => text.includes(token));
    });
    if (!matched.length && q) {
      const rescued = findZeroResultSuggestions(q, enabled, {
        limit: 5,
        minScore: 0.28,
        getText: (item) => [item.label, item.hint, item.group, item.keywords].filter(Boolean)
      });
      if (rescued.length) {
        return {
          filtered: rescued.map((item) => ({
            ...item,
            group: t('commandPalette.rescueHeading', '未精确命中 · 你可能想找'),
            isRescueSuggestion: true
          })),
          isRescued: true
        };
      }
    }
    const groupOrder = [];
    const buckets = new Map();
    matched.forEach((item) => {
      const g = item.group || '';
      if (!buckets.has(g)) {
        groupOrder.push(g);
        buckets.set(g, []);
      }
      buckets.get(g).push(item);
    });
    return { filtered: groupOrder.flatMap((g) => buckets.get(g)), isRescued: false };
  }, [commands, query, t]);

  const groupedRows = useMemo(() => {
    const rows = [];
    let lastGroup = '';
    filtered.forEach((item, index) => {
      const groupName = item.group || '';
      if (groupName && groupName !== lastGroup) {
        rows.push({ kind: 'group', key: `group-${groupName}-${index}`, label: groupName });
        lastGroup = groupName;
      }
      rows.push({ kind: 'item', key: item.id, item, index });
    });
    return rows;
  }, [filtered]);

  useEffect(() => {
    if (!open) return undefined;
    const previousActive = document.activeElement;
    hasPositionedRef.current = false;
    setQuery('');
    setActiveIndex(0);
    const frame = requestAnimationFrame(() => inputRef.current?.focus());
    return () => {
      cancelAnimationFrame(frame);
      if (previousActive && previousActive.isConnected !== false && typeof previousActive.focus === 'function') {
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

  useLayoutEffect(() => {
    if (!open || !filtered.length) {
      setHighlightStyle((prev) => (prev.opacity === 0 ? prev : { ...prev, opacity: 0 }));
      return undefined;
    }
    const list = listRef.current;
    const node = list?.querySelector(`[data-command-index="${activeIndex}"]`);
    if (!list || !node) {
      setHighlightStyle((prev) => (prev.opacity === 0 ? prev : { ...prev, opacity: 0 }));
      return undefined;
    }
    node.scrollIntoView?.({ block: 'nearest' });
    const updatePosition = () => {
      const y = node.offsetTop;
      const height = node.offsetHeight;
      const instant = !hasPositionedRef.current;
      hasPositionedRef.current = true;
      setHighlightStyle({ opacity: 1, y, height, instant });
    };
    updatePosition();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updatePosition) : null;
    ro?.observe(list);
    return () => ro?.disconnect();
  }, [open, activeIndex, filtered.length, query]);

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose?.();
      } else if (event.key === 'Tab') {
        trapTabKey(dialogRef.current, event);
      } else if (event.key === 'ArrowDown') {
        event.preventDefault();
        setActiveIndex((current) => (filtered.length ? (current + 1) % filtered.length : 0));
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        setActiveIndex((current) => (filtered.length ? (current - 1 + filtered.length) % filtered.length : 0));
      } else if (event.key === 'Enter' && !event.isComposing && !composingRef.current && event.keyCode !== 229) {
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
            onCompositionStart={() => { composingRef.current = true; }}
            onCompositionEnd={() => { composingRef.current = false; }}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
            placeholder={t('commandPalette.placeholder', '搜索快捷操作、生成模式、比例预设或工具...')}
            aria-label={t('commandPalette.placeholder', '搜索快捷操作、生成模式、比例预设或工具...')}
          />
          {query ? (
            <button
              type="button"
              className="commandPaletteClear"
              onClick={() => {
                setQuery('');
                setActiveIndex(0);
                inputRef.current?.focus();
              }}
              aria-label={t('commandPalette.clearQuery', '清空搜索')}
            >
              <X size={13} />
            </button>
          ) : null}
          <button
            type="button"
            className="commandPaletteClose commandPaletteEscBtn"
            onClick={() => onClose?.()}
            aria-label={t('settings.close', '关闭')}
            title={t('settings.close', '关闭')}
          >
            <kbd>Esc</kbd>
          </button>
        </div>

        <div ref={listRef} id="studio-command-listbox" className="commandPaletteList" role="listbox">
          <div
            className={`commandPaletteHighlight${highlightStyle.instant ? ' isInstant' : ''}`}
            aria-hidden="true"
            style={{
              opacity: highlightStyle.opacity,
              height: `${highlightStyle.height}px`,
              transform: `translate3d(0, ${highlightStyle.y}px, 0)`
            }}
          />
          {filtered.length ? groupedRows.map((row) => {
            if (row.kind === 'group') {
              return (
                <div key={row.key} className="commandPaletteGroupHeading" role="presentation">
                  {row.label}
                </div>
              );
            }
            const { item, index } = row;
            const Icon = item.icon || Sparkles;
            const active = index === activeIndex;
            return (
              <button
                key={item.id}
                id={`studio-cmd-option-${item.id}`}
                type="button"
                role="option"
                tabIndex={-1}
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
                  <strong>{isRescued ? item.label : renderHighlightedText(item.label, query)}</strong>
                  {item.hint ? <small>{isRescued ? item.hint : renderHighlightedText(item.hint, query)}</small> : null}
                </span>
                {item.isRescueSuggestion
                  ? <kbd className="commandPaletteShortcut">{t('commandPalette.rescueBadge', '近似推荐')}</kbd>
                  : item.shortcut ? <kbd className="commandPaletteShortcut">{item.shortcut}</kbd> : null}
              </button>
            );
          }) : (
            <div className="commandPaletteEmpty">
              <span>{t('commandPalette.empty', '没有匹配的命令')}</span>
              {query ? (
                <button
                  type="button"
                  className="commandPaletteClear"
                  style={{ marginLeft: 8 }}
                  onClick={() => {
                    setQuery('');
                    setActiveIndex(0);
                    inputRef.current?.focus();
                  }}
                >
                  {t('commandPalette.clearQuery', '清空搜索')}
                </button>
              ) : null}
            </div>
          )}
        </div>

        <footer className="commandPaletteFoot">
          <span className="commandPaletteFootKeys">
            <kbd>↑</kbd>
            <kbd>↓</kbd>
            <span>{t('commandPalette.navMove', '切换')}</span>
            <kbd>Esc</kbd>
            <span>{t('commandPalette.navClose', '关闭')}</span>
          </span>
          <span className="commandPaletteFootKeys">
            <kbd><CornerDownLeft size={11} aria-hidden="true" /></kbd>
            <span>{t('commandPalette.runHint', '回车执行')}</span>
          </span>
        </footer>
      </div>
    </div>
  );
}

export default CommandPalette;
