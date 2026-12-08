// Lucian UX/UI Prompt #039 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#039
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { ImageIcon, LayoutList, Network, Sparkles, SquarePen, Video } from 'lucide-react';

export function useSlidingPill(groupRef, activeValue) {
  const [pill, setPill] = useState({ ready: false, instant: true, x: 0, y: 0, width: 0, height: 0 });
  const hasMeasuredRef = useRef(false);

  useLayoutEffect(() => {
    const group = groupRef.current;
    if (!group) return undefined;

    const measure = (forceInstant = false) => {
      const target = group.querySelector(`[data-pill-value="${activeValue}"]`)
        || group.querySelector('button.active, button.isActive');
      if (!target || target.offsetWidth === 0) {
        setPill((prev) => (prev.ready ? { ...prev, ready: false } : prev));
        return;
      }
      const x = target.offsetLeft;
      const y = target.offsetTop;
      const width = target.offsetWidth;
      const height = target.offsetHeight;
      const instant = forceInstant || !hasMeasuredRef.current;
      hasMeasuredRef.current = true;
      setPill((prev) => (
        prev.ready && prev.x === x && prev.y === y && prev.width === width && prev.height === height && prev.instant === instant
          ? prev
          : { ready: true, instant, x, y, width, height }
      ));
    };

    measure(false);
    const onResize = () => measure(true);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => measure(true)) : null;
    ro?.observe(group);
    Array.from(group.querySelectorAll('button')).forEach((btn) => ro?.observe(btn));
    let rafId = 0;
    let rafId2 = 0;
    const scheduleMeasure = () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      if (rafId2) window.cancelAnimationFrame(rafId2);
      rafId = window.requestAnimationFrame(() => {
        measure(true);
        rafId2 = window.requestAnimationFrame(() => measure(true));
      });
    };
    const mo = typeof MutationObserver !== 'undefined' && typeof document !== 'undefined'
      ? new MutationObserver(scheduleMeasure)
      : null;
    mo?.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'data-ui-palette', 'data-ui-design', 'data-ui-density', 'data-ui-font', 'style', 'lang']
    });
    window.addEventListener('resize', onResize);
    return () => {
      ro?.disconnect();
      mo?.disconnect();
      if (rafId) window.cancelAnimationFrame(rafId);
      if (rafId2) window.cancelAnimationFrame(rafId2);
      window.removeEventListener('resize', onResize);
    };
  }, [groupRef, activeValue]);

  return pill;
}

export function SlidingPillThumb({ pill, variant = 'surface' }) {
  if (!pill?.ready) return null;
  return (
    <span
      aria-hidden="true"
      className={`slidingPillThumb${variant === 'primary' ? ' isPrimaryPill' : ''}${pill.instant ? ' isInstant' : ''}`}
      style={{
        width: `${pill.width}px`,
        height: `${pill.height}px`,
        transform: `translate3d(${pill.x}px, ${pill.y}px, 0)`
      }}
    />
  );
}

function useRovingSwitchKeyDown(items, activeValue, onChange) {
  return useCallback((event) => {
    const enabled = items.filter((item) => !item.disabled);
    if (enabled.length < 2) return;
    const currentIndex = enabled.findIndex((item) => item.value === activeValue);
    let nextIndex = -1;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIndex = (currentIndex + 1 + enabled.length) % enabled.length;
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIndex = (currentIndex - 1 + enabled.length) % enabled.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = enabled.length - 1;
    }
    if (nextIndex < 0) return;
    event.preventDefault();
    const nextItem = enabled[nextIndex];
    if (nextItem && nextItem.value !== activeValue) {
      onChange?.(nextItem.value);
    }
    const targetBtn = event.currentTarget.querySelector(`[data-pill-value="${nextItem.value}"]`);
    targetBtn?.focus?.();
  }, [items, activeValue, onChange]);
}

export function WorkbenchModeSwitch({ activeWorkspace, onChange, t }) {
  const groupRef = useRef(null);
  const items = [
    { value: 'image', label: t('workspace.image', '图片创作'), icon: ImageIcon },
    { value: 'video', label: t('workspace.video', '视频创作'), icon: Video }
  ];
  const pill = useSlidingPill(groupRef, activeWorkspace);
  const onKeyDown = useRovingSwitchKeyDown(items, activeWorkspace, onChange);

  return (
    <div
      ref={groupRef}
      className={`workbenchModeSwitch slidingPillGroup${pill.ready ? ' hasSlidingPill' : ''}`}
      role="group"
      aria-label={t('workspace.creationType', '创作类型')}
      onKeyDown={onKeyDown}
    >
      <SlidingPillThumb pill={pill} />
      {items.map((item) => {
        const Icon = item.icon;
        const active = activeWorkspace === item.value;
        return (
          <button
            key={item.value}
            type="button"
            tabIndex={active ? 0 : -1}
            data-pill-value={item.value}
            className={active ? 'active' : ''}
            aria-pressed={active}
            onClick={() => {
              if (!active) onChange(item.value);
            }}
          >
            <Icon size={15} />
            <span>{item.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export function WorkflowModeSwitch({ activeMode, onChange, t }) {
  const groupRef = useRef(null);
  const items = [
    { value: 'single', label: t('workspace.quickGeneration', '快速生成'), shortcut: 'Alt+1', icon: Sparkles },
    {
      value: 'canvas',
      label: t('workspace.creativeWorkflow', '创作工作流'),
      ariaLabel: t('workspace.creativeWorkflowAria', '创作工作流（无限画布）'),
      shortcut: 'Alt+2',
      icon: SquarePen
    }
  ];
  const pill = useSlidingPill(groupRef, activeMode);
  const onKeyDown = useRovingSwitchKeyDown(items, activeMode, onChange);

  return (
    <div
      ref={groupRef}
      className={`workbenchModeSwitch workflowModeSwitch slidingPillGroup${pill.ready ? ' hasSlidingPill' : ''}`}
      role="group"
      aria-label={t('workspace.workflowMode', '创作模式')}
      onKeyDown={onKeyDown}
    >
      <SlidingPillThumb pill={pill} />
      {items.map((item) => {
        const Icon = item.icon;
        const active = activeMode === item.value;
        return (
          <button
            key={item.value}
            type="button"
            tabIndex={active ? 0 : -1}
            data-pill-value={item.value}
            className={active ? 'active' : ''}
            aria-label={item.ariaLabel || item.label}
            aria-pressed={active}
            title={`${item.ariaLabel || item.label} (${item.shortcut})`}
            onClick={() => {
              if (!active) onChange(item.value);
            }}
          >
            <Icon size={15} />
            <span>{item.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export function WorkflowViewSwitch({ activeView, onChange, t }) {
  const groupRef = useRef(null);
  const items = [
    { value: 'board', label: t('workspace.storyboardView', '分镜'), icon: LayoutList },
    { value: 'canvas', label: t('workspace.canvasView', '画布'), icon: Network }
  ];
  const pill = useSlidingPill(groupRef, activeView);
  const onKeyDown = useRovingSwitchKeyDown(items, activeView, onChange);

  return (
    <div
      ref={groupRef}
      className={`workflowViewSwitch slidingPillGroup${pill.ready ? ' hasSlidingPill' : ''}`}
      role="group"
      aria-label={t('workspace.workflowView', '工作流视图')}
      onKeyDown={onKeyDown}
    >
      <SlidingPillThumb pill={pill} />
      {items.map((item) => {
        const Icon = item.icon;
        const active = activeView === item.value;
        return (
          <button
            key={item.value}
            type="button"
            tabIndex={active ? 0 : -1}
            data-pill-value={item.value}
            className={active ? 'active' : ''}
            aria-pressed={active}
            onClick={() => {
              if (!active) onChange(item.value);
            }}
          >
            <Icon size={14} />
            <span>{item.label}</span>
          </button>
        );
      })}
    </div>
  );
}
