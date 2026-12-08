import { memo } from 'react';
import { SlidersHorizontal } from 'lucide-react';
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
  assistantRoute = null,
  onAssistantConfigChange,
  onOpenSettings,
  t
}) {
  const profiles = assistantRoute?.profiles || [];
  const activeProfileId = assistantRoute?.providerProfileId || '';
  const activeModel = assistantRoute?.model || assistantRoute?.defaultModel || 'gpt-5.5';
  const modelList = assistantRoute?.models || [];
  const hasModelInList = modelList.some((item) => item.id === activeModel);

  return (
    <div className="autoTuneConfigBody">
      {mode === 'auto-tune' ? (
        <div className="autoTuneModelRow">
          <div className="autoTuneModelHead">
            <span className="autoTuneModelLabelWrap">
              <span>{t('autoTune.modelLabel', '优化 / 审片模型')}</span>
              <em className="autoTuneModelBadge">{t('autoTune.modelIndependent', '与生图独立')}</em>
            </span>
            {onOpenSettings && profiles.length > 0 ? (
              <button type="button" className="autoTuneModelConfigBtn" onClick={onOpenSettings}>
                <SlidersHorizontal size={11} aria-hidden="true" />
                <span>{t('autoTune.modelConfigure', '配置')}</span>
              </button>
            ) : null}
          </div>
          {profiles.length > 0 ? (
            <div className="autoTuneModelControls">
              <select
                aria-label={t('settings.assistantProvider', '优化供应商')}
                value={activeProfileId}
                onChange={(event) => onAssistantConfigChange?.({
                  providerProfileId: event.target.value,
                  model: ''
                })}
              >
                {profiles.map((profile) => (
                  <option key={profile.id} value={profile.id}>{profile.name}</option>
                ))}
              </select>
              {modelList.length > 0 ? (
                <select
                  aria-label={t('autoTune.modelLabel', '优化 / 审片模型')}
                  value={activeModel}
                  onChange={(event) => onAssistantConfigChange?.({
                    providerProfileId: activeProfileId,
                    model: event.target.value
                  })}
                >
                  {!hasModelInList && activeModel ? (
                    <option value={activeModel}>{activeModel}</option>
                  ) : null}
                  {modelList.map((item) => (
                    <option key={item.id} value={item.id}>{item.label || item.id}</option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  aria-label={t('autoTune.modelLabel', '优化 / 审片模型')}
                  value={activeModel}
                  placeholder={assistantRoute?.defaultModel || 'gpt-5.5'}
                  onChange={(event) => onAssistantConfigChange?.({
                    providerProfileId: activeProfileId,
                    model: event.target.value
                  })}
                />
              )}
            </div>
          ) : (
            <button type="button" className="autoTuneModelEmptyBtn" onClick={onOpenSettings}>
              <span>{t('autoTune.modelUnconfigured', '未配置可用供应商，默认回退 {model}', { model: activeModel })}</span>
              <strong>{t('autoTune.modelConfigure', '配置')}</strong>
            </button>
          )}
        </div>
      ) : null}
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
