import { Languages, Moon, Rocket, Sun } from 'lucide-react';
import { AppearancePicker, Tooltip } from '../../ui/index.js';

/**
 * Shared top-right global utility group (Quick Setup, Language, Theme Mode, Appearance).
 * Rendered uniformly in workbench and gallery headers so preferences live in one place.
 */
export function TopUtilityActions({
  theme = 'light',
  appearance = null,
  currentLanguage = null,
  onOpenFirstRun,
  onLanguageToggle,
  onThemeToggle,
  onAppearanceChange,
  onAppearanceReset,
  t = (_key, fallback) => fallback || ''
}) {
  const langTitle = `${t('language.current', '当前语言')} · ${t('language.switchTo', 'Switch language')}`;
  const themeTitle = theme === 'dark' ? t('rail.lightGlisse', 'Glisse · 切换浅色玻璃') : t('rail.darkGlisse', 'Glisse · 切换深色玻璃');

  return (
    <>
      {onOpenFirstRun ? (
        <Tooltip side="bottom" content={t('rail.quickSetup', '快速向导')}>
          <button
            type="button"
            className="workbenchTopUtilityBtn isIconUtility isDesktopOnlyUtility"
            aria-label={t('rail.quickSetup', '快速向导')}
            onClick={onOpenFirstRun}
          >
            <Rocket size={15} />
          </button>
        </Tooltip>
      ) : null}
      {onLanguageToggle ? (
        <Tooltip side="bottom" content={langTitle}>
          <button
            type="button"
            className="workbenchTopUtilityBtn isLangUtility isDesktopOnlyUtility"
            aria-label={t('language.switchTo', 'Switch language')}
            onClick={onLanguageToggle}
          >
            <Languages size={15} />
            <em>{currentLanguage?.shortLabel || ''}</em>
          </button>
        </Tooltip>
      ) : null}
      {onThemeToggle ? (
        <Tooltip side="bottom" content={themeTitle}>
          <button
            type="button"
            className="workbenchTopUtilityBtn isIconUtility isDesktopOnlyUtility"
            aria-label={theme === 'dark' ? t('rail.light', '切换浅色') : t('rail.dark', '切换深色')}
            onClick={onThemeToggle}
          >
            {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
          </button>
        </Tooltip>
      ) : null}
      <AppearancePicker
        theme={theme}
        appearance={appearance}
        onChange={onAppearanceChange}
        onReset={onAppearanceReset}
        variant="topbar"
        t={t}
      />
    </>
  );
}
