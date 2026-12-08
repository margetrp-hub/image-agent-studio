import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Film,
  ImageIcon,
  Images,
  Play,
  Search,
  Sparkles,
  Video,
  WandSparkles
} from 'lucide-react';

import { buildWorkflowScenes, workflowStats } from '../workflow/storyboard.js';
import { formatUserPrompt } from '../generation/promptComposition.js';
import { bindDialogFocusTrap } from '../util/focusTrap.js';
import { ProtectedStudioImage } from './media.jsx';
import { displayResultUrl } from '../util/assets.js';
import { compact } from '../util/formatters.js';
import '../../styles/studio.workflow-board.css';

export function WorkflowStoryboard({
  mode = 'image',
  nodes = [],
  queueItems = [],
  selectedNodeId = '',
  videoModel = '',
  videoAspect = '',
  videoDuration = '',
  t,
  onSelect,
  onPreview,
  onContinue,
  onPrepareVideo,
  onStartImageBatch,
  onBatchVideo,
  consistencyAnchors,
  onConsistencyAnchorsChange,
  onApplyAnchorsToPrompt,
  onCritiqueNode
}) {
  const [localAnchors, setLocalAnchors] = useState(() => {
    try {
      const saved = sessionStorage.getItem('image-agent-studio:storyboard-anchors:v1');
      return saved ? JSON.parse(saved) : { character: '', scene: '', style: '' };
    } catch {
      return { character: '', scene: '', style: '' };
    }
  });
  const activeAnchors = consistencyAnchors || localAnchors;
  const updateAnchorField = (field, value) => {
    const next = { ...(activeAnchors || {}), [field]: value };
    if (onConsistencyAnchorsChange) {
      onConsistencyAnchorsChange(next);
    } else {
      setLocalAnchors(next);
      try {
        sessionStorage.setItem('image-agent-studio:storyboard-anchors:v1', JSON.stringify(next));
      } catch {
        // Ignore session storage errors
      }
    }
  };
  const anchorSuffix = [activeAnchors?.character, activeAnchors?.scene, activeAnchors?.style]
    .map((item) => String(item || '').trim())
    .filter(Boolean)
    .join(' · ');
  const handleStartAnchoredBatch = () => {
    if (anchorSuffix && onApplyAnchorsToPrompt) onApplyAnchorsToPrompt(anchorSuffix);
    onStartImageBatch?.(anchorSuffix);
  };
  const scenes = useMemo(() => buildWorkflowScenes(nodes), [nodes]);
  const stats = useMemo(() => workflowStats(nodes, queueItems), [nodes, queueItems]);
  const [checkedIds, setCheckedIds] = useState(() => new Set());
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [anchorsExpanded, setAnchorsExpanded] = useState(() => Boolean(anchorSuffix));
  const batchDialogRef = useRef(null);

  useEffect(() => {
    if (!confirmOpen) return undefined;
    return bindDialogFocusTrap(batchDialogRef.current, {
      onEscape: (event) => {
        event.preventDefault();
        setConfirmOpen(false);
      }
    });
  }, [confirmOpen]);
  const imageNodes = useMemo(() => nodes.filter((node) => node.kind !== 'video' && node.url), [nodes]);

  useEffect(() => {
    const available = new Set(imageNodes.map((node) => node.id));
    setCheckedIds((current) => new Set([...current].filter((id) => available.has(id))));
  }, [imageNodes]);

  const checkedImages = imageNodes.filter((node) => checkedIds.has(node.id));
  const batchTargets = checkedImages.length ? checkedImages : imageNodes;

  const toggleChecked = (nodeId) => {
    setCheckedIds((current) => {
      const next = new Set(current);
      if (next.has(nodeId)) next.delete(nodeId);
      else next.add(nodeId);
      return next;
    });
  };

  return (
    <section className="workflowStoryboard" aria-label={t('workflow.aria', '创作工作流分镜视图')}>
      <header className="workflowStoryboardHead">
        <div>
          <strong>{t('workflow.title', '分镜与批量生成')}</strong>
        </div>
        {stats.activeCount ? (
          <div className="workflowStats" aria-label={t('workflow.stats', '工作流统计')}>
            <span className="isActive"><Sparkles size={13} />{stats.activeCount}</span>
          </div>
        ) : null}
        <div className="workflowPrimaryActions">
          <button type="button" onClick={handleStartAnchoredBatch}>
            <Images size={15} />
            {t('workflow.batchImages', '批量生图')}
          </button>
          <button
            type="button"
            className="primary"
            disabled={!imageNodes.length}
            onClick={() => setConfirmOpen(true)}
          >
            <Film size={15} />
            {t('workflow.batchVideo', '批量视频')}
          </button>
        </div>
      </header>

      <div className="workflowStageTrack" aria-hidden="true">
        <span className="done"><Check size={12} />{t('workflow.promptStage', '提示词')}</span>
        <i />
        <span className={stats.imageCount ? 'done' : ''}><ImageIcon size={12} />{t('workflow.keyframeStage', '关键帧')} ({stats.imageCount})</span>
        <i />
        <span className={stats.videoCount ? 'done' : ''}><Video size={12} />{t('workflow.videoStage', '视频')} ({stats.videoCount})</span>
        <i />
        <span><CheckCircle2 size={12} />{t('workflow.reviewStage', '审核')}</span>
      </div>

      <div className={`workflowAnchorBar ${anchorsExpanded ? 'isExpanded' : 'isCollapsed'}`} aria-label={t('workflow.anchorsTitle', '连贯性锚点')}>
        <button
          type="button"
          className="workflowAnchorToggle"
          aria-expanded={anchorsExpanded}
          onClick={() => setAnchorsExpanded((value) => !value)}
        >
          <span className="workflowAnchorTitle">{t('workflow.anchorsTitle', '连贯性锚点')}</span>
          <em className="workflowAnchorSummary">{anchorSuffix || t('workflow.anchorsSummaryEmpty', '设置角色、场景与画风锚点')}</em>
          <span className="workflowAnchorChevron">{anchorsExpanded ? t('workflow.anchorsCollapse', '收起') : t('workflow.anchorsExpand', '展开锚点')}</span>
        </button>
        {anchorsExpanded ? (
          <div className="workflowAnchorInputs">
            <input
              type="text"
              value={activeAnchors?.character || ''}
              onChange={(event) => updateAnchorField('character', event.target.value)}
              placeholder={t('workflow.anchorCharacterPlaceholder', '角色锚点（例如：短发穿风衣的女性）')}
              aria-label={t('workflow.anchorCharacterLabel', '角色一致性锚点')}
            />
            <input
              type="text"
              value={activeAnchors?.scene || ''}
              onChange={(event) => updateAnchorField('scene', event.target.value)}
              placeholder={t('workflow.anchorScenePlaceholder', '场景锚点（例如：雨夜霓虹街道）')}
              aria-label={t('workflow.anchorSceneLabel', '场景一致性锚点')}
            />
            <input
              type="text"
              value={activeAnchors?.style || ''}
              onChange={(event) => updateAnchorField('style', event.target.value)}
              placeholder={t('workflow.anchorStylePlaceholder', '画风/镜头（例如：35mm胶片冷色调）')}
              aria-label={t('workflow.anchorStyleLabel', '风格一致性锚点')}
            />
            {anchorSuffix && onApplyAnchorsToPrompt ? (
              <button type="button" className="workflowAnchorApply" onClick={() => onApplyAnchorsToPrompt(anchorSuffix)}>
                {t('workflow.anchorApply', '套用到提示词')}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      {scenes.length ? (
        <div className="workflowScenes">
          {scenes.map((scene) => (
            <section className="workflowScene" key={scene.id}>
              <div className="workflowSceneHead">
                <div>
                  <span>{t('workflow.scene', '场景 {number}', { number: scene.index })}</span>
                  <strong>{compact(formatUserPrompt(scene.root.prompt) || scene.root.title || t('workflow.untitledScene', '未命名场景'), 56)}</strong>
                </div>
                <em>{t('workflow.shotCount', '{count} 个镜头', { count: scene.nodes.length })}</em>
              </div>
              <div className="workflowShotRail">
                {scene.nodes.map((node, index) => {
                  const isVideo = node.kind === 'video';
                  const selected = selectedNodeId === node.id;
                  const checked = checkedIds.has(node.id);
                  return (
                    <article className={`workflowShot${selected ? ' selected' : ''}`} key={node.id}>
                      <div className="workflowShotMediaWrap">
                        <button
                          type="button"
                          className="workflowShotMedia"
                          onClick={() => onSelect(node)}
                          aria-label={t('workflow.selectShot', '选择镜头 {number}', { number: node.canvasIndex || index + 1 })}
                        >
                          {isVideo ? (
                            <video src={displayResultUrl(node.url)} muted playsInline preload="metadata" />
                          ) : (
                            <ProtectedStudioImage src={displayResultUrl(node.url)} alt={node.title || ''} />
                          )}
                          <span className="workflowShotIndex">#{node.canvasIndex || index + 1}</span>
                          <em>{isVideo ? t('workflow.video', '视频') : t('workflow.keyframe', '关键帧')}</em>
                        </button>
                        {!isVideo ? (
                          <button
                            type="button"
                            className={`workflowShotCheck${checked ? ' checked' : ''}`}
                            onClick={() => toggleChecked(node.id)}
                            aria-label={checked ? t('workflow.unselectBatch', '取消批量选择') : t('workflow.selectBatch', '加入批量选择')}
                            aria-pressed={checked}
                          >
                            <Check size={13} />
                          </button>
                        ) : null}
                      </div>
                      <div className="workflowShotBody">
                        <strong>{node.title || t('workflow.shot', '镜头 {number}', { number: node.canvasIndex || index + 1 })}</strong>
                        <p>{compact(formatUserPrompt(node.prompt) || t('workflow.noPrompt', '暂无提示词'), 90)}</p>
                      </div>
                      <div className="workflowShotActions">
                        <button type="button" onClick={() => onPreview(node)} title={t('canvas.preview', '预览')}>
                          <Search size={13} />
                        </button>
                        {!isVideo && onCritiqueNode ? (
                          <button type="button" onClick={() => onCritiqueNode(node)} aria-label={`${t('autoTune.critiqueAction', 'AI 审片调优')} #${node.canvasIndex || index + 1}`} title={t('autoTune.critiqueAction', 'AI 审片调优')}>
                            <WandSparkles size={13} />
                          </button>
                        ) : null}
                        <button type="button" onClick={() => onContinue(node)}>
                          <Sparkles size={13} />
                          {t('workflow.continue', '继续')}
                        </button>
                        {!isVideo ? (
                          <button type="button" className="primary" onClick={() => onPrepareVideo(node)}>
                            <Play size={13} />
                            {t('workflow.toVideo', '转视频')}
                          </button>
                        ) : null}
                      </div>
                    </article>
                  );
                })}
                {scene.nodes.length ? (
                  <button
                    type="button"
                    className="workflowAddShotCard"
                    onClick={() => onContinue(scene.nodes[scene.nodes.length - 1])}
                  >
                    <span><Sparkles size={16} /></span>
                    <strong>{t('workflow.addNextShot', '续写下一镜')}</strong>
                    <small>{t('workflow.addNextShotHint', '承接上一镜的角色与构图继续衍生，或在上方一键批量转视频')}</small>
                  </button>
                ) : null}
              </div>
            </section>
          ))}
        </div>
      ) : (
        <div className="workflowEmpty">
          <span>{mode === 'video' ? <Video size={24} /> : <Film size={24} />}</span>
          <strong>{mode === 'video' ? t('workflow.emptyVideoTitle', '从第一个视频镜头开始') : t('workflow.emptyTitle', '从第一个关键帧开始')}</strong>
          <p>{mode === 'video'
            ? t('workflow.emptyVideoHint', '可先生成关键帧再一键批量转视频，或直接在下方输入镜头描述开始视频创作。')
            : t('workflow.emptyHint', '设定上方连贯性锚点后批量出图，后续可自由串联节点或一键转视频。')}</p>
          <button type="button" onClick={handleStartAnchoredBatch}>
            <Sparkles size={15} />
            {mode === 'video' ? t('workflow.createFirstKeyframe', '先生成关键帧') : t('workflow.createFirst', '创建图片镜头')}
          </button>
        </div>
      )}

      {confirmOpen ? (
        <div className="workflowBatchBackdrop" role="presentation" onMouseDown={() => setConfirmOpen(false)}>
          <section ref={batchDialogRef} tabIndex={-1} className="workflowBatchDialog" role="dialog" aria-modal="true" aria-labelledby="workflow-batch-title" onMouseDown={(event) => event.stopPropagation()}>
            <div>
              <span><Film size={18} /></span>
              <div>
                <strong id="workflow-batch-title">{t('workflow.batchConfirmTitle', '确认批量生成视频')}</strong>
                <p>{t('workflow.batchConfirmCount', '将为 {count} 个关键帧分别创建视频任务。', { count: batchTargets.length })}</p>
              </div>
            </div>
            <dl>
              <div><dt>{t('workflow.model', '模型')}</dt><dd>{videoModel || '-'}</dd></div>
              <div><dt>{t('workflow.spec', '规格')}</dt><dd>{videoAspect || '-'} · {videoDuration || '-'}</dd></div>
            </dl>
            <footer>
              <button type="button" onClick={() => setConfirmOpen(false)}>{t('settings.cancel', '取消')}</button>
              <button
                type="button"
                className="primary"
                onClick={() => {
                  setConfirmOpen(false);
                  onBatchVideo(batchTargets);
                }}
              >
                <Play size={14} />
                {t('workflow.confirmBatch', '开始批量生成')}
              </button>
            </footer>
          </section>
        </div>
      ) : null}
    </section>
  );
}
