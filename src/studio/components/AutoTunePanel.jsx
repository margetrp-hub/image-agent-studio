import { memo } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  LoaderCircle,
  Play,
  Repeat,
  SlidersHorizontal,
  Sparkles,
  Square,
  X
} from 'lucide-react';
import '../../styles/studio.auto-tune.css';
import { AUTO_TUNE_FOCUS_TAGS } from '../util/autoTune.js';

function defaultTranslate(_key, fallback, vars) {
  if (!vars) return fallback;
  return String(fallback || '').replace(/\{([a-zA-Z0-9_]+)\}/g, (_, name) => (
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : ''
  ));
}

function resolveFocusTagLabel(tag, t) {
  if (tag === 'clarity') return t('autoTune.tags.clarity', '清晰度');
  if (tag === 'composition') return t('autoTune.tags.composition', '构图');
  if (tag === 'hands') return t('autoTune.tags.hands', '手部细节');
  if (tag === 'text') return t('autoTune.tags.text', '文字准确');
  if (tag === 'lighting') return t('autoTune.tags.lighting', '光影层次');
  if (tag === 'color') return t('autoTune.tags.color', '色彩质感');
  return tag;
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
    stopAutoRun
  } = autoTune;

  const modes = [
    { value: 'off', label: t('autoTune.modeOff', '单次生成'), disabled: false },
    { value: 'continuous', label: t('autoTune.modeContinuous', '连续工作'), disabled: videoBlocked },
    { value: 'auto-tune', label: t('autoTune.modeAutoTune', 'AI 达标调优'), disabled: platformBlocked || videoBlocked }
  ];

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
        <div className="autoTuneModeGroup" role="radiogroup" aria-label={t('autoTune.title', '连续工作与 AI 调优')}>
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
        <div className="autoTuneConfigBody">
          <div className="autoTuneNumericRow">
            <label className="autoTuneField">
              <span>{t('autoTune.roundsLabel', '最大轮数')}</span>
              <input
                type="number"
                min={1}
                max={8}
                step={1}
                value={maxRounds}
                aria-label={t('autoTune.roundsLabel', '最大轮数')}
                onChange={(event) => setMaxRounds?.(event.target.value)}
              />
            </label>
            {mode === 'auto-tune' ? (
              <>
                <label className="autoTuneField">
                  <span>{t('autoTune.targetScoreLabel', '达标分数')}</span>
                  <input
                    type="number"
                    min={50}
                    max={100}
                    step={5}
                    value={targetScore}
                    aria-label={t('autoTune.targetScoreLabel', '达标分数')}
                    onChange={(event) => setTargetScore?.(event.target.value)}
                  />
                </label>
                {!compact ? (
                  <label className="autoTuneCheckField">
                    <input
                      type="checkbox"
                      checked={Boolean(autoApplyQuality)}
                      onChange={(event) => setAutoApplyQuality?.(event.target.checked)}
                    />
                    <span>{t('autoTune.autoQualityLabel', '允许微调画质')}</span>
                  </label>
                ) : null}
              </>
            ) : null}
          </div>

          {mode === 'auto-tune' ? (
            <div className="autoTuneCriteriaWrap">
              <div className="autoTuneFocusTags">
                {AUTO_TUNE_FOCUS_TAGS.map((tag) => {
                  const selected = focusTags.includes(tag);
                  return (
                    <button
                      key={tag}
                      type="button"
                      className={`autoTuneTagChip ${selected ? 'isSelected' : ''}`}
                      onClick={() => toggleFocusTag?.(tag)}
                    >
                      {resolveFocusTagLabel(tag, t)}
                    </button>
                  );
                })}
              </div>
              <label className="autoTuneCriteriaField">
                <span>{t('autoTune.requirementsLabel', '验收要求')}</span>
                <input
                  type="text"
                  value={requirements}
                  maxLength={2000}
                  placeholder={t('autoTune.requirementsPlaceholder', '例如：主体清晰、构图居中、手指结构自然、无多余文字...')}
                  aria-label={t('autoTune.requirementsLabel', '验收要求')}
                  onChange={(event) => setRequirements?.(event.target.value)}
                />
              </label>
            </div>
          ) : null}
        </div>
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

export const AutoTuneCritiqueCard = memo(function AutoTuneCritiqueCard({ autoTune, t = defaultTranslate }) {
  if (!autoTune) return null;
  const {
    latestCritique = null,
    history = [],
    isCritiquing = false,
    critiqueError = '',
    targetScore = 85,
    applyLatestTunedPrompt,
    dismissCritique
  } = autoTune;

  if (!latestCritique && !isCritiquing && !critiqueError) {
    return null;
  }

  const passed = Boolean(latestCritique && (latestCritique.passed || latestCritique.score >= targetScore));
  const cardStateClass = isCritiquing
    ? 'isCritiquing'
    : critiqueError && !latestCritique
      ? 'isError'
      : passed
        ? 'isPassed'
        : 'isNeedsTune';

  return (
    <section className={`autoTuneCritiqueCard ${cardStateClass}`} aria-live="polite">
      <div className="autoTuneCritiqueHead">
        <div className="autoTuneCritiqueTitleGroup">
          <span className="autoTuneCritiqueRound">
            {`R${latestCritique?.round || 1}`}
          </span>
          {isCritiquing ? (
            <strong className="autoTuneCritiqueHeading">
              <LoaderCircle size={14} className="spin" />
              <span>{t('autoTune.critiquing', 'AI 审片中...')}</span>
            </strong>
          ) : critiqueError && !latestCritique ? (
            <strong className="autoTuneCritiqueHeading">
              <AlertTriangle size={14} />
              <span>{critiqueError}</span>
            </strong>
          ) : (
            <strong className="autoTuneCritiqueHeading">
              {passed ? <CheckCircle2 size={15} /> : <SlidersHorizontal size={15} />}
              <span>
                {passed
                  ? t('autoTune.passedBadge', '已达标')
                  : t('autoTune.needsTuneBadge', '待优化')}
              </span>
            </strong>
          )}
          {history.length > 1 ? (
            <span className="autoTuneHistoryTrail">
              {history.map((item) => `R${item.round}:${item.score}`).join(' → ')}
            </span>
          ) : null}
        </div>

        <div className="autoTuneCritiqueHeadRight">
          {latestCritique ? (
            <span className={`autoTuneScorePill ${passed ? 'isPassed' : 'isPending'}`}>
              {t('autoTune.scoreValue', '{score} 分', { score: latestCritique.score })}
            </span>
          ) : null}
          <button
            type="button"
            className="autoTuneDismissBtn"
            onClick={() => dismissCritique?.()}
            aria-label={t('autoTune.dismiss', '收起诊断')}
            title={t('autoTune.dismiss', '收起诊断')}
          >
            <X size={14} />
            <span>{t('autoTune.dismiss', '收起诊断')}</span>
          </button>
        </div>
      </div>

      {latestCritique?.summary ? (
        <p className="autoTuneCritiqueSummary">{latestCritique.summary}</p>
      ) : null}

      {(latestCritique?.issues?.length || latestCritique?.suggestions?.length) ? (
        <div className="autoTuneCritiqueLists">
          {latestCritique.issues?.length ? (
            <div className="autoTuneCritiqueListBlock">
              <span>{t('autoTune.issuesTitle', '发现问题')}</span>
              <ul>
                {latestCritique.issues.map((issue, idx) => (
                  <li key={`${idx}-${issue}`}>{issue}</li>
                ))}
              </ul>
            </div>
          ) : null}
          {latestCritique.suggestions?.length ? (
            <div className="autoTuneCritiqueListBlock">
              <span>{t('autoTune.suggestionsTitle', '改进建议')}</span>
              <ul>
                {latestCritique.suggestions.map((suggestion, idx) => (
                  <li key={`${idx}-${suggestion}`}>{suggestion}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}

      {latestCritique?.tunedPrompt ? (
        <div className="autoTuneTunedPromptWrap">
          <div className="autoTuneTunedPromptHead">
            <span>{t('autoTune.tunedPromptLabel', '调优后提示词')}</span>
          </div>
          <p className="autoTuneTunedPromptBox">{latestCritique.tunedPrompt}</p>
          <div className="autoTuneCritiqueActions">
            <button
              type="button"
              className="autoTuneActionBtn"
              onClick={() => applyLatestTunedPrompt?.(false)}
            >
              <span>{t('autoTune.applyPrompt', '采纳优化提示词')}</span>
            </button>
            <button
              type="button"
              className="autoTuneActionBtn isPrimary"
              onClick={() => applyLatestTunedPrompt?.(true)}
            >
              <Play size={13} />
              <span>{t('autoTune.applyAndRun', '采纳并重生成')}</span>
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
});
