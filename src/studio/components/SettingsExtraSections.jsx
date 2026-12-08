import React from 'react';
import {
  Check,
  KeyRound,
  Languages,
  LogIn,
  LogOut,
  Moon,
  Rocket,
  RotateCcw,
  ShieldCheck,
  Sun,
  UserRound,
  WalletCards
} from 'lucide-react';
import { STUDIO_STANDALONE } from '../../aiGatewayClient.js';
import {
  APPEARANCE_DENSITIES,
  APPEARANCE_DESIGNS,
  APPEARANCE_FONTS,
  APPEARANCE_PALETTES,
  formatFontSizeLabel
} from '../../ui/appearancePresets.js';

export function SettingsAppearanceTab({
  theme = 'light',
  appearance = {},
  currentLanguage = null,
  onThemeToggle,
  onAppearanceChange,
  onAppearanceReset,
  onLanguageToggle,
  t
}) {
  const design = appearance?.design || 'ios';
  const palette = appearance?.palette || 'ios';
  const font = appearance?.font || 'geist';
  const density = appearance?.density || 'comfortable';
  const fontSize = Number(appearance?.fontSize || 15);

  return (
    <div className="settingsSubTabStack">
      <section className="settingsPrefCard">
        <div className="settingsPrefHead">
          <div>
            <strong>{t('settings.themeAndLanguage', '主题与界面语言')}</strong>
            <span>{t('settings.themeAndLanguageHint', '即时生效并自动保存，与右上角快捷面板同步。')}</span>
          </div>
          {onAppearanceReset ? (
            <button type="button" className="providerLibraryStartButton" onClick={onAppearanceReset}>
              <RotateCcw size={13} />
              {t('appearance.reset', '恢复默认')}
            </button>
          ) : null}
        </div>
        <div className="settingsPrefRow">
          <div className="settingsPrefItem">
            <span>{t('appearance.modeLabel', '明暗模式')}</span>
            <div className="settingsSegmentedRow" role="group" aria-label={t('appearance.modeLabel', '明暗模式')}>
              <button
                type="button"
                className={theme === 'light' ? 'isActive' : ''}
                aria-pressed={theme === 'light'}
                aria-label={t('appearance.light', '浅色')}
                title={t('appearance.light', '浅色')}
                onClick={() => { if (theme !== 'light') onThemeToggle?.(); }}
              >
                <Sun size={14} aria-hidden="true" />
              </button>
              <button
                type="button"
                className={theme === 'dark' ? 'isActive' : ''}
                aria-pressed={theme === 'dark'}
                aria-label={t('appearance.dark', '深色')}
                title={t('appearance.dark', '深色')}
                onClick={() => { if (theme !== 'dark') onThemeToggle?.(); }}
              >
                <Moon size={14} aria-hidden="true" />
              </button>
            </div>
          </div>
          {onLanguageToggle ? (
            <div className="settingsPrefItem">
              <span>{t('settings.interfaceLanguage', '界面语言')}</span>
              <button type="button" className="settingsInlineActionBtn" onClick={onLanguageToggle}>
                <Languages size={14} />
                <span>{currentLanguage?.label || currentLanguage?.shortLabel || t('language.switchTo', '切换语言')}</span>
              </button>
            </div>
          ) : null}
        </div>
      </section>

      <section className="settingsPrefCard">
        <div className="settingsPrefHead">
          <div>
            <strong>{t('appearance.designTitle', '视觉语言与主题色')}</strong>
            <span>{t('settings.stylePaletteHint', '选择最符合个人创作习惯的容器质感与主色强调。')}</span>
          </div>
        </div>
        <div className="settingsOptionChipGrid">
          {APPEARANCE_DESIGNS.map((item) => {
            const active = design === item.value;
            return (
              <button
                key={item.value}
                type="button"
                aria-pressed={active}
                className={`settingsOptionTile ${active ? 'isActive' : ''}`}
                onClick={() => onAppearanceChange?.({ design: item.value })}
              >
                <strong>{t(item.labelKey, item.fallbackLabel)}</strong>
                <small>{t(item.descKey, item.fallbackDesc)}</small>
              </button>
            );
          })}
        </div>
        <div className="settingsPaletteStrip" role="radiogroup" aria-label={t('appearance.paletteTitle', '主题色')}>
          {APPEARANCE_PALETTES.map((item) => {
            const active = palette === item.value;
            return (
              <button
                key={item.value}
                type="button"
                role="radio"
                aria-checked={active}
                className={`settingsPaletteChip ${active ? 'isActive' : ''}`}
                onClick={() => onAppearanceChange?.({ palette: item.value })}
              >
                <span className="settingsSwatchDot" style={{ background: item.swatch }} aria-hidden="true" />
                <span>{t(item.labelKey, item.fallbackLabel)}</span>
                {active ? <Check size={12} /> : null}
              </button>
            );
          })}
        </div>
      </section>

      <section className="settingsPrefCard">
        <div className="settingsPrefHead">
          <div>
            <strong>{t('appearance.typographyTitle', '字体、字号与密度')}</strong>
            <span>{formatFontSizeLabel(fontSize, t)}</span>
          </div>
        </div>
        <div className="settingsOptionChipGrid isCompact">
          {APPEARANCE_FONTS.map((item) => (
            <button
              key={item.value}
              type="button"
              aria-pressed={font === item.value}
              className={`settingsOptionTile ${font === item.value ? 'isActive' : ''}`}
              onClick={() => onAppearanceChange?.({ font: item.value })}
            >
              <strong>{t(item.labelKey, item.fallbackLabel)}</strong>
            </button>
          ))}
        </div>
        <div className="settingsPrefRow">
          <div className="settingsPrefItem">
            <span>{t('appearance.fontSizeTitle', '文字缩放')}</span>
            <div className="settingsScaleRow">
              <button type="button" onClick={() => onAppearanceChange?.({ fontSize: Math.max(13, fontSize - 1) })} aria-label={t('appearance.fontSmaller', '缩小字号')}>-</button>
              <input
                type="range"
                min={13}
                max={18}
                step={1}
                value={fontSize}
                aria-label={t('appearance.fontSizeTitle', '文字缩放')}
                onChange={(event) => onAppearanceChange?.({ fontSize: Number(event.target.value) })}
              />
              <button type="button" onClick={() => onAppearanceChange?.({ fontSize: Math.min(18, fontSize + 1) })} aria-label={t('appearance.fontLarger', '放大字号')}>+</button>
            </div>
          </div>
          <div className="settingsPrefItem">
            <span>{t('appearance.densityTitle', '界面密度')}</span>
            <div className="settingsSegmentedRow" role="group" aria-label={t('appearance.densityTitle', '界面密度')}>
              {APPEARANCE_DENSITIES.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  aria-pressed={density === item.value}
                  className={density === item.value ? 'isActive' : ''}
                  onClick={() => onAppearanceChange?.({ density: item.value })}
                >
                  {t(item.labelKey, item.fallbackLabel)}
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

export function SettingsAccountTab({
  isAuthenticated = false,
  accountLabel = '',
  accountCredits = null,
  isAdmin = false,
  onLogin,
  onLogout,
  onOpenBilling,
  onOpenAdmin,
  onOpenOnboarding,
  onClose,
  t
}) {
  return (
    <div className="settingsSubTabStack">
      <section className="settingsPrefCard">
        <div className="settingsAccountHero">
          <span className="settingsAccountAvatar" aria-hidden="true">
            {isAuthenticated ? String(accountLabel || 'U').slice(0, 1).toUpperCase() : <UserRound size={18} />}
          </span>
          <div className="settingsAccountInfo">
            <strong>{isAuthenticated ? (accountLabel || t('rail.loggedIn', '已登录用户')) : t('rail.guestMode', '访客模式')}</strong>
            <span>
              {isAuthenticated
                ? t('settings.signedInDesc', '已开启账号会话，可同步云端历史记录、使用平台积分或发布社区灵感。')
                : t('settings.guestAccountDesc', '当前为免注册访客模式，可直接使用自有 API Key 生图与同步模型，密钥仅保存在本地浏览器。')}
            </span>
          </div>
          {!isAuthenticated && onLogin ? (
            <button
              type="button"
              className="settingsGuestLoginButton"
              onClick={() => { onClose?.(); onLogin(); }}
            >
              <LogIn size={14} />
              {t('settings.guestLoginAction', '登录 / 注册')}
            </button>
          ) : null}
          {isAuthenticated && onLogout ? (
            <button
              type="button"
              className="settingsInlineActionBtn"
              onClick={() => { onClose?.(); onLogout(); }}
            >
              <LogOut size={14} />
              {t('topbar.logout', '退出')}
            </button>
          ) : null}
        </div>
      </section>

      <div className="settingsAccountActionGrid">
        {STUDIO_STANDALONE && accountCredits !== null && accountCredits !== undefined && onOpenBilling ? (
          <button type="button" className="settingsActionCard" onClick={() => { onClose?.(); onOpenBilling(); }}>
            <span className="settingsActionCardIcon"><WalletCards size={16} /></span>
            <div>
              <strong>{t('rail.billing', '积分充值')}</strong>
              <small>{t('settings.currentCredits', '当前可用 {credits} 积分', { credits: accountCredits })}</small>
            </div>
          </button>
        ) : null}
        {onOpenOnboarding ? (
          <button type="button" className="settingsActionCard" onClick={() => { onClose?.(); onOpenOnboarding(); }}>
            <span className="settingsActionCardIcon"><Rocket size={16} /></span>
            <div>
              <strong>{t('settings.quickStart', '快速开始')}</strong>
              <small>{t('settings.quickStartDesc', '两步完成接口配置并开始第一次图像创作')}</small>
            </div>
          </button>
        ) : null}
        {isAdmin && onOpenAdmin ? (
          <button type="button" className="settingsActionCard" onClick={() => { onClose?.(); onOpenAdmin(); }}>
            <span className="settingsActionCardIcon"><ShieldCheck size={16} /></span>
            <div>
              <strong>{t('rail.admin', '管理控制台')}</strong>
              <small>{t('settings.adminConsoleDesc', '管理用户、平台供应商、模型定价与系统运行状态')}</small>
            </div>
          </button>
        ) : null}
        <div className="settingsActionCard isInfoOnly">
          <span className="settingsActionCardIcon"><KeyRound size={16} /></span>
          <div>
            <strong>{t('settings.byokPrivacyTitle', '自有密钥本地安全边界')}</strong>
            <small>{t('settings.byokPrivacyDesc', '在访客或自带 Key 模式下，API 密钥与自定义接口仅用于你的工作区调用。')}</small>
          </div>
        </div>
      </div>
    </div>
  );
}
