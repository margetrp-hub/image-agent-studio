import { memo } from 'react';
import '../../styles/studio.auto-tune-config.css';
import { AUTO_TUNE_FOCUS_TAGS } from '../util/autoTune.js';

function resolveFocusTagLabel(tag, t) {
  if (tag === 'clarity') return t('autoTune.tags.clarity', '清晰度');
  if (tag === 'composition') return t('autoTune.tags.composition', '构图');
  if (tag === 'hands') return t('autoTune.tags.hands', '手部细节');
  if (tag === 'text') return t('autoTune.tags.text', '文字准确');
  if (tag === 'lighting') return t('autoTune.tags.lighting', '光影层次');
  if (tag === 'color') return t('autoTune.tags.color', '色彩质感');
  return tag;
}

export const AutoTuneConfigBody = memo(function AutoTuneConfigBody({
  mode,
  compact,
  maxRounds,
  setMaxRounds,
  targetScore,
  setTargetScore,
  autoApplyQuality,
  setAutoApplyQuality,
  focusTags,
  toggleFocusTag,
  requirements,
  setRequirements,
  t
}) {
  return (
    <div className="autoTuneConfigBody">
      <div className="autoTuneNumericRow">
        <label className="autoTuneField">
          <span>{t('autoTune.roundsLabel', '最大轮数')}</span>
          <input
            type="number"
            inputMode="numeric"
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
                inputMode="numeric"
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
  );
});

export default AutoTuneConfigBody;
