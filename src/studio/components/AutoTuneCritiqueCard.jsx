import { memo, useMemo } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  LoaderCircle,
  Play,
  SlidersHorizontal,
  X
} from 'lucide-react';
import { computeWordDiff } from '../util/uxPrimitives.js';
import '../../styles/studio.auto-tune-critique.css';

function defaultTranslate(_key, fallback, vars) {
  if (!vars) return fallback;
  return String(fallback || '').replace(/\{([a-zA-Z0-9_]+)\}/g, (_, name) => (
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : ''
  ));
}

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

  const originalPrompt = String(latestCritique?.originalPrompt || latestCritique?.basePrompt || autoTune.basePrompt || '').trim();
  const tunedPrompt = String(latestCritique?.tunedPrompt || '').trim();
  const diffParts = useMemo(() => {
    if (!originalPrompt || !tunedPrompt || originalPrompt === tunedPrompt) return null;
    return computeWordDiff(originalPrompt, tunedPrompt);
  }, [originalPrompt, tunedPrompt]);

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
          <p className="autoTuneTunedPromptBox">
            {diffParts ? diffParts.map((part, idx) => (
              part.type === 'added'
                ? <ins key={idx} className="autoTuneDiffAdd">{part.text}</ins>
                : part.type === 'removed'
                  ? <del key={idx} className="autoTuneDiffDel">{part.text}</del>
                  : <span key={idx}>{part.text}</span>
            )) : latestCritique.tunedPrompt}
          </p>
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

export default AutoTuneCritiqueCard;
