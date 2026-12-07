import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Palette } from 'lucide-react';
import { APPEARANCE_PALETTES } from './appearancePresets.js';
import { Tooltip } from './Tooltip.jsx';

const LazyAppearancePickerPanel = React.lazy(() => import('./AppearancePickerPanel.jsx'));

/**
 * Lightweight always-present appearance trigger button.
 * Panel UI and stylesheet load lazily only on first open, keeping first-screen CSS under budget.
 */
export function AppearancePicker({
  theme = 'light',
  appearance = {},
  onChange,
  onReset,
  t = (_key, fallback) => fallback || '',
  variant = 'topbar',
  className = ''
}) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState({ top: 60, left: 16 });
  const triggerRef = useRef(null);
  const panelRef = useRef(null);

  const activePalette = APPEARANCE_PALETTES.find((item) => item.value === (appearance?.palette || 'ios')) || APPEARANCE_PALETTES[0];

  useLayoutEffect(() => {
    if (!open || !triggerRef.current || typeof window === 'undefined') return undefined;
    const updatePosition = () => {
      const rect = triggerRef.current?.getBoundingClientRect?.();
      if (!rect) return;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const panelWidth = Math.min(376, vw - 16);
      const panelEstHeight = Math.min(540, vh - 24);
      let left = variant === 'rail' ? rect.left : rect.right - panelWidth;
      left = Math.max(8, Math.min(left, vw - panelWidth - 8));
      let top = rect.bottom + 8;
      if (variant === 'rail' || top + panelEstHeight > vh - 12) {
        top = Math.max(12, rect.top - panelEstHeight - 8);
      }
      setCoords({ top, left });
    };
    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open, variant]);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event) => {
      const target = event.target;
      if (triggerRef.current?.contains(target)) return;
      if (panelRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [open]);

  const label = t('appearance.button', '外观');
  const title = t('appearance.title', '外观与主题');

  const triggerClass = variant === 'rail'
    ? `railThemeButton iasAppearanceTrigger ${open ? 'active' : ''} ${className}`.trim()
    : `workbenchTopUtilityBtn iasAppearanceTrigger ${open ? 'active' : ''} ${className}`.trim();

  return (
    <>
      <Tooltip content={title} side={variant === 'rail' ? 'right' : 'bottom'} disabled={open}>
        <button
          ref={triggerRef}
          type="button"
          className={triggerClass}
          data-action="open-appearance"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={title}
          onClick={() => setOpen((current) => !current)}
        >
          <i
            className="iasAppearanceSwatchDot"
            style={{ background: activePalette.swatch }}
            aria-hidden="true"
          />
          {variant === 'rail'
            ? <Palette size={15} aria-hidden="true" />
            : <><Palette size={15} className="iasAppearanceTopIcon" aria-hidden="true" /><span>{label}</span></>}
        </button>
      </Tooltip>
      {open && typeof document !== 'undefined' ? createPortal(
        <React.Suspense fallback={null}>
          <LazyAppearancePickerPanel
            theme={theme}
            appearance={appearance}
            onChange={onChange}
            onReset={onReset}
            onClose={() => setOpen(false)}
            panelRef={panelRef}
            positionStyle={{ top: `${coords.top}px`, left: `${coords.left}px` }}
            t={t}
          />
        </React.Suspense>,
        document.body
      ) : null}
    </>
  );
}
