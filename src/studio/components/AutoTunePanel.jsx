import { lazy, memo, Suspense, useRef } from 'react';
import {
  LoaderCircle,
  Repeat,
  Sparkles,
  Square
} from 'lucide-react';
import '../../styles/studio.auto-tune.css';
import { SlidingPillThumb, useSlidingPill } from './workbenchSwitches.jsx';

const LazyAutoTuneConfigBody = lazy(() => import('./AutoTuneConfigBody.jsx').then((module) => ({
  default: module.AutoTuneConfigBody
})));
const LazyAutoTuneCritiqueCard = lazy(() => import('./AutoTuneCritiqueCard.jsx').then((module) => ({
  default: module.AutoTuneCritiqueCard
})));

function defaultTranslate(_key, fallback, vars) {
  if (!vars) return fallback;
  return String(fallback || '').replace(/\{([a-zA-Z0-9_]+)\}/g, (_, name) => (
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : ''
  ));
}

export const AutoTuneControlBar = memo(function AutoTuneControlBar({ autoTune, compact = false, t = defaultTranslate }) {
  if (!autoTune) return null;
  const {
    mode = 'off',
    setMode,
    maxRounds = 3,
    setMaxRounds,
    targetScore = 85,
    setTargetScore,
    requirements = '',
    setRequirements,
    focusTags = [],
    toggleFocusTag,
    autoApplyQuality = true,
    setAutoApplyQuality,
    isLoopRunning = false,
    isCritiquing = false,
    currentRound = 0,
    phase = 'idle',
    statusMessage = '',
    critiqueError = '',
    platformBlocked = false,
    videoBlocked = false,
    stopAutoRun,
    assistantRoute = null,
    onAssistantConfigChange,
    onOpenSettings
  } = autoTune;

  const modes = [
    { value: 'off', label: t('autoTune.modeOff', '单次生成'), disabled: false },
    { value: 'continuous', label: t('autoTune.modeContinuous', '连续工作'), disabled: videoBlocked },
    { value: 'auto-tune', label: t('autoTune.modeAutoTune', 'AI 达标调优'), disabled: platformBlocked || videoBlocked }
  ];

  const modeGroupRef = useRef(null);
  const modePill = useSlidingPill(modeGroupRef, mode);

  const showConfigBody = mode !== 'off';
  const showStatusLine = Boolean(statusMessage || critiqueError) && (showConfigBody || isCritiquing || phase === 'stopped' || phase === 'error');

  return (
    <div className={`autoTuneControlBar ${compact ? 'isCompact' : ''} ${mode !== 'off' ? 'isEnabled' : ''}`}>
      <div className="autoTuneBarHead">
        {!compact ? (
          <div className="autoTuneTitleWrap">
            <Repeat size={14} />
            <span>{t('autoTune.title', '连续工作与 AI 调优')}</span>
          </div>
        ) : null}
        <div
          ref={modeGroupRef}
          className={`autoTuneModeGroup slidingPillGroup${modePill.ready ? ' hasSlidingPill' : ''}`}
          role="radiogroup"
          aria-label={t('autoTune.title', '连续工作与 AI 调优')}
        >
          <SlidingPillThumb pill={modePill} variant="primary" />
          {modes.map((item) => {
            const active = mode === item.value;
            const title = item.value === 'auto-tune' && platformBlocked
              ? t('autoTune.platformUnsupported', '平台供应商暂不支持 AI 审片调优，可使用连续工作模式。')
              : item.value !== 'off' && videoBlocked
                ? t('autoTune.videoUnsupported', '视频模式暂不支持自动连续与 AI 审片。')
                : item.label;
            return (
              <button
                key={item.value}
                type="button"
                role="radio"
                data-pill-value={item.value}
                aria-checked={active}
                className={`autoTuneModeBtn ${active ? 'isActive' : ''}`}
                disabled={item.disabled}
                title={title}
                onClick={() => setMode?.(item.value)}
              >
                {item.value === 'auto-tune' ? <Sparkles size={12} /> : null}
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
        {(isLoopRunning || isCritiquing) ? (
          <div className="autoTuneRunningActions">
            {currentRound > 0 ? (
              <span className="autoTuneRoundBadge">
                {t('autoTune.roundBadge', '第 {round}/{max} 轮', { round: currentRound, max: maxRounds })}
              </span>
            ) : null}
            <button
              type="button"
              className="autoTuneStopBtn"
              onClick={() => stopAutoRun?.()}
            >
              <Square size={12} />
              <span>{t('autoTune.stopLoop', '停止连续')}</span>
            </button>
          </div>
        ) : null}
      </div>

      {showConfigBody ? (
        <Suspense fallback={null}>
          <LazyAutoTuneConfigBody
            mode={mode}
            compact={compact}
            maxRounds={maxRounds}
            setMaxRounds={setMaxRounds}
            targetScore={targetScore}
            setTargetScore={setTargetScore}
            autoApplyQuality={autoApplyQuality}
            setAutoApplyQuality={setAutoApplyQuality}
            focusTags={focusTags}
            toggleFocusTag={toggleFocusTag}
            requirements={requirements}
            setRequirements={setRequirements}
            assistantRoute={assistantRoute}
            onAssistantConfigChange={onAssistantConfigChange}
            onOpenSettings={onOpenSettings}
            t={t}
          />
        </Suspense>
      ) : null}

      {showStatusLine ? (
        <div className={`autoTuneStatusLine ${critiqueError || phase === 'error' ? 'isError' : phase === 'converged' ? 'isSuccess' : ''}`}>
          {isCritiquing ? <LoaderCircle size={13} className="spin" /> : null}
          <span>{critiqueError || statusMessage}</span>
        </div>
      ) : null}
    </div>
  );
});

export const AutoTuneCritiqueCard = memo(function AutoTuneCritiqueCard(props) {
  const autoTune = props.autoTune;
  if (!autoTune || (!autoTune.latestCritique && !autoTune.isCritiquing && !autoTune.critiqueError)) {
    return null;
  }
  return (
    <Suspense fallback={null}>
      <LazyAutoTuneCritiqueCard {...props} />
    </Suspense>
  );
});
