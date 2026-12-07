import React, { useEffect, useId, useMemo, useState } from 'react';
import { Check, Moon, Palette, RotateCcw, Sparkles, Sun, Type, X } from 'lucide-react';
import {
  APPEARANCE_BUNDLES,
  APPEARANCE_DENSITIES,
  APPEARANCE_DESIGNS,
  APPEARANCE_FONTS,
  APPEARANCE_PALETTES,
  formatFontSizeLabel
} from './appearancePresets.js';
import './appearance-picker.css';

export default function AppearancePickerPanel({
  theme = 'light',
  appearance = {},
  onChange,
  onReset,
  onClose,
  positionStyle = {},
  panelRef,
  t = (_key, fallback) => fallback || ''
}) {
  const [activeTab, setActiveTab] = useState('theme');
  const titleId = useId();

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose?.();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const design = appearance.design || 'ios';
  const palette = appearance.palette || 'ios';
  const font = appearance.font || 'geist';
  const density = appearance.density || 'comfortable';
  const fontSize = Number(appearance.fontSize || 15);
  const fillPercent = useMemo(() => ((Math.max(13, Math.min(18, fontSize)) - 13) / 5) * 100, [fontSize]);

  const tabs = [
    { id: 'theme', label: t('appearance.tabTheme', '主题'), icon: Sparkles },
    { id: 'style', label: t('appearance.tabStyle', '风格'), icon: Palette },
    { id: 'typography', label: t('appearance.tabTypography', '字体'), icon: Type }
  ];

  return (
    <div
      ref={panelRef}
      className="ui-ap-panel"
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleId}
      style={positionStyle}
    >
      <div className="ui-ap-head">
        <div className="ui-ap-titleWrap">
          <span className="ui-ap-title" id={titleId}>{t('appearance.title', '外观与主题')}</span>
        </div>
        <div className="ui-ap-tabs" role="tablist" aria-label={t('appearance.title', '外观与主题')}>
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                className="ui-ap-tab"
                aria-selected={selected}
                onClick={() => setActiveTab(tab.id)}
              >
                <Icon size={12} aria-hidden="true" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
        <button
          type="button"
          className="ui-ap-close"
          onClick={onClose}
          aria-label={t('settings.close', '关闭')}
        >
          <X size={14} aria-hidden="true" />
        </button>
      </div>

      <div className="ui-ap-body">
        {activeTab === 'theme' ? (
          <>
            <div className="ui-ap-section">
              <div className="ui-ap-section-head">
                <span className="ui-ap-section-label">{t('appearance.bundles', '精选套装')}</span>
                <span className="ui-ap-section-meta">{APPEARANCE_BUNDLES.length}</span>
              </div>
              <div className="ui-ap-bundle-grid" data-cols="2">
                {APPEARANCE_BUNDLES.map((bundle) => {
                  const active = design === bundle.design && palette === bundle.palette && theme === bundle.mode;
                  const isDark = bundle.mode === 'dark';
                  const bg = bundle.swatches[0];
                  const accent = bundle.swatches[1];
                  return (
                    <button
                      key={bundle.id}
                      type="button"
                      className="ui-ap-card"
                      data-active={active}
                      onClick={() => onChange?.({ design: bundle.design, palette: bundle.palette, mode: bundle.mode })}
                    >
                      {active ? <span className="ui-ap-check"><Check size={10} strokeWidth={3} /></span> : null}
                      <div
                        className="ui-ap-mini-win"
                        data-glass={bundle.glass ? 'true' : 'false'}
                        style={{
                          background: bundle.glass
                            ? `radial-gradient(circle at 18% 20%, color-mix(in srgb, ${accent} 34%, transparent), transparent 62%), ${bg}`
                            : bg
                        }}
                      >
                        <div className="ui-ap-mini-bar">
                          <span className="ui-ap-mini-dot" style={{ background: isDark ? '#fff' : '#334155' }} />
                          <span className="ui-ap-mini-dot" style={{ background: isDark ? '#fff' : '#334155' }} />
                          <span className="ui-ap-mini-pill" style={{ background: accent }} />
                        </div>
                        <div className="ui-ap-mini-cols">
                          <span
                            className="ui-ap-mini-rail"
                            style={{ background: isDark ? 'rgba(255,255,255,0.14)' : 'rgba(255,255,255,0.72)' }}
                          />
                          <span
                            className="ui-ap-mini-main"
                            style={{ background: isDark ? 'rgba(255,255,255,0.09)' : 'rgba(255,255,255,0.82)' }}
                          >
                            <span className="ui-ap-mini-line" style={{ background: accent }} />
                            <span className="ui-ap-mini-line-short" style={{ background: isDark ? '#cbd5e1' : '#334155' }} />
                          </span>
                        </div>
                      </div>
                      <div className="ui-ap-card-caption">
                        <span className="ui-ap-card-name">{t(bundle.labelKey, bundle.fallbackLabel)}</span>
                        {bundle.badge ? <span className="ui-ap-badge">{bundle.badge}</span> : null}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="ui-ap-section">
              <div className="ui-ap-section-head">
                <span className="ui-ap-section-label">{t('appearance.mode', '明暗模式')}</span>
              </div>
              <div className="ui-ap-mode-grid">
                {[
                  {
                    value: 'light',
                    label: t('appearance.light', '浅色玻璃'),
                    sub: t('appearance.lightSub', '通透明亮'),
                    bg: '#edf3fc',
                    surface: 'rgba(255,255,255,0.78)',
                    accent: '#007aff',
                    line: '#334155',
                    Icon: Sun
                  },
                  {
                    value: 'dark',
                    label: t('appearance.dark', '深色玻璃'),
                    sub: t('appearance.darkSub', '低眩护眼'),
                    bg: '#090b10',
                    surface: 'rgba(255,255,255,0.12)',
                    accent: '#0a84ff',
                    line: '#cbd5e1',
                    Icon: Moon
                  }
                ].map((modeCard) => {
                  const active = theme === modeCard.value;
                  const ModeIcon = modeCard.Icon;
                  return (
                    <button
                      key={modeCard.value}
                      type="button"
                      className="ui-ap-card"
                      data-active={active}
                      onClick={() => onChange?.({ mode: modeCard.value })}
                    >
                      {active ? <span className="ui-ap-check"><Check size={10} strokeWidth={3} /></span> : null}
                      <div className="ui-ap-mini-win" data-glass="true" style={{ background: modeCard.bg }}>
                        <div className="ui-ap-mini-bar">
                          <ModeIcon size={10} color={modeCard.line} />
                          <span className="ui-ap-mini-pill" style={{ background: modeCard.accent }} />
                        </div>
                        <div className="ui-ap-mini-cols">
                          <span className="ui-ap-mini-rail" style={{ background: modeCard.surface }} />
                          <span className="ui-ap-mini-main" style={{ background: modeCard.surface }}>
                            <span className="ui-ap-mini-line" style={{ background: modeCard.accent }} />
                            <span className="ui-ap-mini-line-short" style={{ background: modeCard.line }} />
                          </span>
                        </div>
                      </div>
                      <div className="ui-ap-card-caption">
                        <span className="ui-ap-card-name">{modeCard.label}</span>
                        <span className="ui-ap-card-sub">{modeCard.sub}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </>
        ) : null}

        {activeTab === 'style' ? (
          <>
            <div className="ui-ap-section">
              <div className="ui-ap-section-head">
                <span className="ui-ap-section-label">{t('appearance.design', '设计语言')}</span>
              </div>
              <div className="ui-ap-design-grid">
                {APPEARANCE_DESIGNS.map((item) => {
                  const active = design === item.value;
                  return (
                    <button
                      key={item.value}
                      type="button"
                      className="ui-ap-card"
                      data-active={active}
                      onClick={() => onChange?.({ design: item.value })}
                    >
                      {active ? <span className="ui-ap-check"><Check size={10} strokeWidth={3} /></span> : null}
                      <div className="ui-ap-design-stage" data-ap-style={item.value}>
                        <div className="ui-ap-design-tile">
                          <span className="ui-ap-mini-line" style={{ background: 'var(--studio-primary)' }} />
                          <span className="ui-ap-mini-line-short" style={{ background: 'currentColor' }} />
                        </div>
                        <div className="ui-ap-design-accent" />
                      </div>
                      <div className="ui-ap-card-caption">
                        <span className="ui-ap-card-name">{t(item.labelKey, item.fallbackLabel)}</span>
                      </div>
                      <span className="ui-ap-card-sub">{t(item.descKey, item.fallbackDesc)}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="ui-ap-section">
              <div className="ui-ap-section-head">
                <span className="ui-ap-section-label">{t('appearance.palette', '主题色板')}</span>
              </div>
              <div className="ui-ap-palette-grid">
                {APPEARANCE_PALETTES.map((item) => {
                  const active = palette === item.value;
                  return (
                    <button
                      key={item.value}
                      type="button"
                      className="ui-ap-palette-card"
                      data-active={active}
                      onClick={() => onChange?.({ palette: item.value })}
                    >
                      {active ? <span className="ui-ap-check"><Check size={10} strokeWidth={3} /></span> : null}
                      <div className="ui-ap-palette-top">
                        <span className="ui-ap-swatch-orb" style={{ background: item.swatch }} />
                        <span className="ui-ap-card-name">{t(item.labelKey, item.fallbackLabel)}</span>
                      </div>
                      <span className="ui-ap-palette-bar" style={{ background: item.swatch }} />
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="ui-ap-section">
              <div className="ui-ap-section-head">
                <span className="ui-ap-section-label">{t('appearance.density', '界面密度')}</span>
              </div>
              <div className="ui-ap-density-grid">
                {APPEARANCE_DENSITIES.map((item) => {
                  const active = density === item.value;
                  return (
                    <button
                      key={item.value}
                      type="button"
                      className="ui-ap-card"
                      data-active={active}
                      onClick={() => onChange?.({ density: item.value })}
                    >
                      {active ? <span className="ui-ap-check"><Check size={10} strokeWidth={3} /></span> : null}
                      <div className="ui-ap-density-preview" data-density={item.value}>
                        <span className="ui-ap-density-row" />
                        <span className="ui-ap-density-row" />
                        <span className="ui-ap-density-row" />
                      </div>
                      <div className="ui-ap-card-caption">
                        <span className="ui-ap-card-name">{t(item.labelKey, item.fallbackLabel)}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </>
        ) : null}

        {activeTab === 'typography' ? (
          <>
            <div className="ui-ap-section">
              <div className="ui-ap-section-head">
                <span className="ui-ap-section-label">{t('appearance.font', '字体风格')}</span>
              </div>
              <div className="ui-ap-font-grid">
                {APPEARANCE_FONTS.map((item) => {
                  const active = font === item.value;
                  return (
                    <button
                      key={item.value}
                      type="button"
                      className="ui-ap-card"
                      data-active={active}
                      onClick={() => onChange?.({ font: item.value })}
                    >
                      {active ? <span className="ui-ap-check"><Check size={10} strokeWidth={3} /></span> : null}
                      <div className="ui-ap-font-sample" data-font={item.value}>{item.sample}</div>
                      <div className="ui-ap-card-caption">
                        <span className="ui-ap-card-name">{t(item.labelKey, item.fallbackLabel)}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="ui-ap-section">
              <div className="ui-ap-slider-top">
                <span className="ui-ap-section-label">{t('appearance.fontSize', '文字缩放')}</span>
                <span className="ui-ap-size-pill">{formatFontSizeLabel(fontSize, t)} · {fontSize}px</span>
              </div>
              <div className="ui-ap-slider-box">
                <div className="ui-ap-slider-row">
                  <button
                    type="button"
                    className="ui-ap-step-btn"
                    disabled={fontSize <= 13}
                    onClick={() => onChange?.({ fontSize: Math.max(13, fontSize - 1) })}
                    aria-label="-"
                  >
                    -
                  </button>
                  <div className="ui-ap-range-wrap" style={{ '--ap-fill': `${fillPercent}%` }}>
                    <input
                      type="range"
                      min={13}
                      max={18}
                      step={1}
                      value={fontSize}
                      onChange={(event) => onChange?.({ fontSize: Number(event.target.value) })}
                      className="ui-ap-range-input"
                      aria-label={t('appearance.fontSize', '文字缩放')}
                    />
                  </div>
                  <button
                    type="button"
                    className="ui-ap-step-btn"
                    disabled={fontSize >= 18}
                    onClick={() => onChange?.({ fontSize: Math.min(18, fontSize + 1) })}
                    aria-label="+"
                  >
                    +
                  </button>
                </div>
              </div>
            </div>

            {onReset ? (
              <button type="button" className="ui-ap-resetBtn" onClick={onReset}>
                <RotateCcw size={13} aria-hidden="true" />
                <span>{t('appearance.reset', '恢复默认')}</span>
              </button>
            ) : null}
          </>
        ) : null}
      </div>
    </div>
  );
}
