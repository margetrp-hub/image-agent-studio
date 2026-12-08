// galleryWorkspace — the inspiration / template / history library views shown
// in the workspace shell. Bundles four card components (CaseCard,
// PromptCaseCard, VideoInspirationCard, HistoryCard), a HistoryDetailPanel,
// and the GalleryWorkspacePanel orchestrator that switches between
// "inspiration" mode (cases + video inspirations) and "history" mode.
//
// Pulled out of studio.jsx as part of the small-cuts refactor — these
// components only depend on shared util/* helpers and the ProtectedStudioImage
// / Lightbox / ResultGrid / VideoResultGrid / PromptSectionList / ProtectedHistoryThumb
// primitives, so they extract cleanly.

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUp,
  Check,
  Copy,
  Download,
  Filter,
  History,
  ImageIcon,
  Info,
  Menu,
  MessageSquareText,
  Package,
  Search,
  Share2,
  Sparkles,
  Star,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  Upload,
  Video,
  X
} from 'lucide-react';
import { SearchField, Select } from '../../ui/index.js';
import { TopUtilityActions } from './TopUtilityActions.jsx';
import '../../styles/studio.gallery-workspace-base.css';
import '../../styles/studio.gallery-cards.css';

import { compact, templateKey } from '../util/formatters.js';
import { formatUserPrompt } from '../generation/promptComposition.js';
import { displayResultUrl } from '../util/assets.js';
import { prepareCommunityInspirationDraft } from '../util/share.js';
import { createZipBlob } from '../util/zipExport.js';
import { COMMUNITY_LICENSE_NOTICE } from '../util/library.js';
import { readablePromptSummary } from '../util/promptTemplate.js';
import { categoryLabel } from '../util/studioHelpers.js';
import { unpackGalleryWorkspaceProps } from '../state/deskPropsContract.js';
import {
  groupHistorySessions,
  historyResultItems,
  safeImageCandidate
} from '../util/historyView.js';
import {
  buildStudioDownloadFilename,
  downloadMetaFromHistoryItem,
  formatHistoryTime,
  formatQualityLabel,
  OUTPUT_FORMAT_LABELS,
  RESOLUTION_TIER_LABELS,
  resultExtension,
  resultVideoExtension
} from '../util/resultFiles.js';
import { VIDEO_ASPECT_OPTIONS, VIDEO_MOTIONS } from '../util/videoOptions.js';
import {
  caseCardMeta,
  hasLibraryPreviewImage,
  imageFallback,
  riskLabel,
  templatePreviewImage,
  templateThumbnail
} from '../util/templates.js';

import { ProtectedHistoryThumb, ProtectedStudioImage } from './media.jsx';
import '../../styles/studio.gallery-filters.css';
import '../../styles/studio.gallery-cards-responsive.css';
import { ResultGrid, VideoResultGrid } from './resultDisplay.jsx';
import { Lightbox, VideoLightbox } from './StudioLightbox.jsx';

const INITIAL_TEMPLATE_LIMIT = 12;
const TEMPLATE_PAGE_SIZE = 12;

function isUserSubmittedCase(item) {
  const id = String(item?.id || '').toLowerCase();
  const sourceName = String(item?.sourceName || '').toLowerCase();
  return Boolean(
    item?.kind === 'community-prompt'
      || item?.userSubmitted
      || id.startsWith('share-')
      || sourceName === 'user shared'
      || sourceName === '\u7528\u6237\u5206\u4eab'
  );
}

function GalleryThumbnail({ src, fallbackSrc, alt }) {
  const holder = useRef(null);
  const [visible, setVisible] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!('IntersectionObserver' in window)) {
      setVisible(true);
      return undefined;
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setVisible(true);
        observer.disconnect();
      }
    }, { rootMargin: '160px' });
    observer.observe(holder.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!visible || loaded) return;
    const img = holder.current?.querySelector('img');
    if (img && img.complete && img.naturalWidth > 0) setLoaded(true);
  }, [visible, loaded, src]);

  return (
    <div ref={holder} className={`galleryThumbnail ${loaded ? 'isLoaded' : 'isPending'}`} onLoadCapture={() => setLoaded(true)}>
      {visible ? <ProtectedStudioImage src={src} fallbackSrc={fallbackSrc} alt={alt} fallback={<ImageIcon size={22} />} /> : <ImageIcon size={22} aria-hidden="true" />}
    </div>
  );
}

function isDuplicatePreview(title, promptPreview) {
  const a = String(title || '').replace(/\s+/g, ' ').trim();
  const b = String(promptPreview || '').replace(/\s+/g, ' ').trim();
  if (!a || !b) return true;
  if (a === b) return true;
  const cleanA = a.replace(/(\.{3}|…)$/, '').trim();
  const cleanB = b.replace(/(\.{3}|…)$/, '').trim();
  return cleanA === cleanB || (cleanA.length >= 10 && cleanA.length >= cleanB.length && cleanA.startsWith(cleanB));
}

function CaseCard({ item, selected, onPreview, favorite, onToggleFavorite, onAppend, onReact, t = (key, fallback) => fallback || key }) {
  const image = templateThumbnail(item);
  const fallback = imageFallback(item);
  const meta = caseCardMeta(item, t);
  const risks = Array.isArray(item.riskTags) ? item.riskTags.slice(0, 3) : [];
  const rawPreview = item.promptPreview || item.prompt || item.summary || '';
  const promptPreview = readablePromptSummary(rawPreview);
  const duplicatePrompt = isDuplicatePreview(item.title, promptPreview);
  return (
    <div className={`caseTile ${selected ? 'selected' : ''}`}>
      <button
        className="caseTileMain"
        type="button"
        onClick={() => onPreview(item)}
        aria-label={`${t('gallery.preview', '查看')} ${item.title}`}
      >
        <div className="caseMedia">
          {item.generation?.mode === 'video' ? <Video size={24} /> : (image || fallback) ? (
            <GalleryThumbnail
              key={image || fallback}
              src={image || fallback}
              fallbackSrc={image && fallback !== image ? fallback : ''}
              alt={item.imageAlt || item.title}
            />
          ) : null}
        </div>
        <strong>{item.title}</strong>
        {meta ? <em>{meta}</em> : null}
        {risks.length ? (
          <small>{risks.map((tag) => riskLabel(tag, t)).join(' / ')}</small>
        ) : null}
      </button>
      {promptPreview && !duplicatePrompt ? (
        <button
          type="button"
          className="casePromptButton"
          onClick={(event) => {
            event.stopPropagation();
            onPreview?.(item);
          }}
          aria-label={t('gallery.viewPrompt', '查看提示词')}
          title={t('gallery.viewPrompt', '查看提示词')}
        >
          <Info size={12} />
          <p>{compact(promptPreview, 112)}</p>
        </button>
      ) : null}
      <div className="caseTileActions">
        {item.canWithdraw ? (
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onReact?.(item, 'withdraw');
            }}
            aria-label={t('gallery.withdrawPublication', '撤回公开分享')}
            title={t('gallery.withdrawPublication', '撤回公开分享')}
          >
            <Trash2 size={13} />
          </button>
        ) : null}
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onReact?.(item, 'share');
          }}
          aria-label={t('gallery.shareInspiration', '发布同款灵感')}
          title={t('gallery.shareInspiration', '发布同款灵感')}
        >
          <Share2 size={13} />
        </button>
        {onAppend ? (
          <button
            type="button"
            className="appendMiniButton"
            onClick={(event) => {
              event.stopPropagation();
              onAppend(item);
            }}
            aria-label={t('gallery.useTemplate', '选用这个模板')}
            title={t('gallery.useTemplateHint', '选用后带入底部对话框')}
          >
            <Check size={13} />
            <span>{t('gallery.useStyle', '做同款')}</span>
          </button>
        ) : null}
        <button
          type="button"
          className={`favoriteMiniButton ${favorite ? 'active' : ''}`}
          onClick={(event) => {
            event.stopPropagation();
            onToggleFavorite(item);
          }}
          aria-label={favorite ? t('gallery.unfavoriteTemplate', '取消收藏模板') : t('gallery.favoriteTemplate', '收藏模板')}
          title={favorite ? t('gallery.unfavorite', '取消收藏') : t('gallery.favoriteTemplate', '收藏模板')}
          aria-pressed={favorite}
        >
          <Star size={13} />
        </button>
      </div>
    </div>
  );
}

function PromptCaseCard({ item, selected, onSelect, onPreview, favorite, onToggleFavorite, onAppend, onReact, t = (key, fallback) => fallback || key }) {
  const meta = caseCardMeta(item, t);
  const promptPreview = readablePromptSummary(item.promptPreview || item.summary || item.prompt || '');
  return (
    <div className={`caseTile promptOnly ${selected ? 'selected' : ''}`}>
      <button className="caseTileMain promptCaseMain" type="button" aria-label={`${t('gallery.viewPrompt', '查看提示词')} ${item.title}`} onClick={() => (onPreview ? onPreview(item) : onSelect(item))}>
        <strong>{item.title}</strong>
        <p className="casePromptExcerpt">{compact(promptPreview, 180) || t('gallery.promptOnlyHint', '这条灵感暂时没有可用图片，但提示词仍可预览和选用。')}</p>
        {meta ? <em>{meta}</em> : null}
      </button>
      <div className="promptCardFooter">
        <div className="communityPromptStats">
          {item.canWithdraw ? (
            <button type="button" onClick={() => onReact?.(item, 'withdraw')} aria-label={t('gallery.withdrawPublication', '撤回公开分享')} title={t('gallery.withdrawPublication', '撤回公开分享')}>
              <Trash2 size={12} />
            </button>
          ) : null}
          <button type="button" aria-label={t('gallery.upvotePrompt', 'Upvote prompt')} title={t('gallery.upvotePrompt', 'Upvote prompt')} aria-pressed={item.userReaction === 'up'} className={item.userReaction === 'up' ? 'active' : ''} onClick={(event) => { event.stopPropagation(); onReact?.(item, 'up'); }}>
            <ThumbsUp size={12} />
            {item.reactions?.up || 0}
          </button>
          <button type="button" aria-label={t('gallery.downvotePrompt', 'Downvote prompt')} title={t('gallery.downvotePrompt', 'Downvote prompt')} aria-pressed={item.userReaction === 'down'} className={item.userReaction === 'down' ? 'active' : ''} onClick={(event) => { event.stopPropagation(); onReact?.(item, 'down'); }}>
            <ThumbsDown size={12} />
            {item.reactions?.down || 0}
          </button>
          <button type="button" aria-label={t('gallery.copyPrompt', 'Copy prompt')} title={t('gallery.copyPrompt', 'Copy prompt')} onClick={(event) => { event.stopPropagation(); onReact?.(item, 'copy'); }}>
            <Copy size={12} />
            {item.copied || 0}
          </button>
          <button type="button" aria-label={t('gallery.sharePrompt', 'Share prompt')} title={t('gallery.sharePrompt', 'Share prompt')} onClick={(event) => { event.stopPropagation(); onReact?.(item, 'share'); }}>
            <Share2 size={12} />
            {item.shared || 0}
          </button>
        </div>
        <div className="caseTileActions">
          {onAppend ? (
            <button
              type="button"
              className="appendMiniButton promptUseButton"
              onClick={(event) => {
                event.stopPropagation();
                onAppend(item);
              }}
              aria-label={t('gallery.useTemplate', '选用这个模板')}
              title={t('gallery.useTemplateHint', '选用后带入底部对话框')}
            >
              <Check size={13} />
              <span>{t('gallery.usePrompt', '使用提示词')}</span>
            </button>
          ) : null}
          <button
            type="button"
            className={`favoriteMiniButton ${favorite ? 'active' : ''}`}
            onClick={(event) => {
              event.stopPropagation();
              onToggleFavorite(item);
            }}
            aria-label={favorite ? t('gallery.unfavoriteTemplate', '取消收藏模板') : t('gallery.favoriteTemplate', '收藏模板')}
            title={favorite ? t('gallery.unfavorite', '取消收藏') : t('gallery.favoriteTemplate', '收藏模板')}
            aria-pressed={favorite}
          >
            <Star size={13} />
          </button>
        </div>
      </div>
    </div>
  );
}

function VideoInspirationCard({ item, selected, onSelect, onAppend, t = (key, fallback) => fallback || key }) {
  const cover = templateThumbnail(item) || imageFallback(item);
  const hasCover = Boolean(cover && !item?.imageUnavailable);
  const meta = [
    item.intent,
    VIDEO_ASPECT_OPTIONS.find((option) => option.value === item.videoAspect)?.label,
    item.videoDuration ? `${item.videoDuration}s` : '',
    VIDEO_MOTIONS.find((option) => option.value === item.videoMotion)?.label
  ].filter(Boolean);
  const sourceBadge = caseCardMeta(item, t);
  return (
    <div className={`videoInspirationTile ${hasCover ? 'hasCover' : ''} ${selected ? 'selected' : ''}`}>
      <button className="videoInspirationMain" type="button" onClick={() => onSelect(item)}>
        {hasCover ? (
          <div className="videoInspirationMedia">
            <GalleryThumbnail
              key={cover}
              src={cover}
              fallbackSrc={imageFallback(item) && imageFallback(item) !== cover ? imageFallback(item) : ''}
              alt={item.imageAlt || item.title}
            />
            <span className="videoInspirationBadge" aria-hidden="true">
              <Video size={13} />
            </span>
          </div>
        ) : (
          <div className="videoInspirationIcon">
            <Video size={18} />
          </div>
        )}
        <div className="videoInspirationBody">
          <span>{meta.join(' · ')}</span>
          <strong>{item.title}</strong>
          <p>{item.summary}</p>
          {sourceBadge ? <em>{sourceBadge}</em> : null}
        </div>
      </button>
      {onAppend ? (
        <div className="caseTileActions">
          <button
            type="button"
            className="appendMiniButton"
            onClick={(event) => {
              event.stopPropagation();
              onAppend(item);
            }}
            aria-label={t('gallery.useTemplate', '选用这个模板')}
            title={t('gallery.useTemplateHint', '选用后带入底部对话框')}
          >
            <Check size={13} />
            <span>{t('gallery.useStyle', '做同款')}</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}

function HistoryCard({
  item,
  selected,
  checkedForExport = false,
  onToggleExportSelect,
  onSelect,
  onDelete,
  onShare,
  t = (key, fallback) => fallback || key
}) {
  const resultItems = historyResultItems(item);
  const resultUrl = resultItems[0]?.displayUrl || resultItems[0]?.url || item.displayResultUrls?.[0] || item.resultUrls?.[0] || '';
  const thumbnail = safeImageCandidate(resultUrl || item.case?.image || '');
  const resultCount = resultItems.length || (item.displayResultUrls?.length || item.resultUrls?.length || 0);
  const usage = item.usageSummary || item.costSummary || '';
  const isVideo = item.mode === 'video' || item.kind === 'video';
  const firstResultMeta = downloadMetaFromHistoryItem(resultItems[0] || item, isVideo);
  const extension = isVideo ? resultVideoExtension(resultUrl) : resultExtension(resultUrl, item.outputFormat || 'png');
  const downloadName = buildStudioDownloadFilename({
    ...firstResultMeta,
    index: 0,
    extension
  });
  const meta = isVideo
    ? [item.model, item.aspectRatio || item.aspect, item.duration ? `${item.duration}s` : '', item.fps ? `${item.fps}fps` : '', usage].filter(Boolean)
    : [item.model, item.resolutionTier ? (RESOLUTION_TIER_LABELS[item.resolutionTier] || item.resolutionTier) : item.size, item.quality ? formatQualityLabel(item.quality, t) : '', item.outputFormat ? OUTPUT_FORMAT_LABELS[item.outputFormat] || item.outputFormat : '', usage].filter(Boolean);
  const titleText = isVideo ? t('rail.videoGeneration', '视频生成') : item.case?.title || compact(formatUserPrompt(item.prompt), 32);
  const promptExcerpt = compact(formatUserPrompt(item.prompt), 74);
  const showPromptExcerpt = Boolean(promptExcerpt) && !isDuplicatePreview(titleText, promptExcerpt);
  return (
    <div className={`historyTile ${selected ? 'selected' : ''}`}>
      <button className="historyOpen" type="button" onClick={() => onSelect(item)}>
        <div className={`historyThumb ${isVideo ? 'videoThumb' : ''}`}>
          {thumbnail && !isVideo ? (
            <ProtectedHistoryThumb
              src={thumbnail}
              alt={item.case?.title || titleText || t('workspace.history', '历史图库')}
              fallback={<span className="historyThumbFallback"><History size={22} /></span>}
            />
          ) : isVideo ? <Video size={22} /> : <History size={22} />}
          <small>{isVideo ? t('rail.video', '视频') : t('rail.imageCount', '{count} 张', { count: Math.max(1, resultCount) })}</small>
        </div>
        <div>
          <span>{formatHistoryTime(item.createdAt)} · {isVideo ? t('rail.video', '视频') : t('rail.imageCount', '{count} 张', { count: Math.max(1, resultCount) })}</span>
          <strong>{titleText}</strong>
          {showPromptExcerpt ? <p>{promptExcerpt}</p> : null}
          <em>{meta.join(' · ')}</em>
        </div>
      </button>
      <div className="historyActions">
        {onToggleExportSelect ? (
          <label className="historyExportSelect" onClick={(event) => event.stopPropagation()} title={t('gallery.selectForZip', '勾选用于批量导出')}>
            <input
              type="checkbox"
              checked={checkedForExport}
              onChange={(event) => onToggleExportSelect(item.id, event.target.checked)}
              aria-label={t('gallery.selectForZip', '勾选用于批量导出')}
            />
          </label>
        ) : null}
        {resultUrl ? (
          <a href={displayResultUrl(resultUrl)} download={downloadName} onClick={(event) => event.stopPropagation()}>
            <Download size={14} /> {t('canvas.download', '下载')}
          </a>
        ) : null}
        {resultUrl && onShare ? (
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onShare(resultUrl, 0, firstResultMeta);
            }}
            aria-label={t('lightbox.share', '分享到灵感库')}
            title={t('lightbox.share', '分享到灵感库')}
          >
            <Share2 size={14} /> {t('lightbox.share', '分享')}
          </button>
        ) : null}
        <button type="button" onClick={() => onDelete(item)}>
          <Trash2 size={14} /> {t('canvas.delete', '删除')}
        </button>
      </div>
    </div>
  );
}

function HistoryPromptDisclosure({ prompt, onPreview, t = (key, fallback) => fallback || key }) {
  const value = String(prompt || '').trim();
  if (!value) {
    return <p className="promptEmptyText">{t('gallery.promptUnavailable', '暂无可用提示词')}</p>;
  }
  const cleanExcerpt = compact(formatUserPrompt(value) || value, 180);
  return (
    <div className="historyPromptDisclosure">
      <button
        type="button"
        className="historyPromptToggle"
        aria-haspopup="dialog"
        onClick={onPreview}
      >
        <span>{t('gallery.expandPrompt', '查看完整提示词')}</span>
        <MessageSquareText size={14} />
      </button>
      <p className="historyPromptExcerpt">{cleanExcerpt}</p>
    </div>
  );
}

function HistoryDetailPanel({ item, onOpenWorkspace, onShare, onClose, t = (key, fallback) => fallback || key }) {
  const [preview, setPreview] = useState(null);
  useEffect(() => setPreview(null), [item?.id]);

  if (!item) {
    return null;
  }

  const isVideo = item.mode === 'video' || item.kind === 'video';
  const resultItems = historyResultItems(item);
  const urls = resultItems.map((result) => result.displayUrl || result.url).filter(Boolean);
  const downloadMeta = downloadMetaFromHistoryItem(item, isVideo);
  const resultMetadata = resultItems.map((result) => downloadMetaFromHistoryItem(result, isVideo));
  const previewMeta = resultMetadata[preview?.index] || downloadMeta;
  const promptItems = resultItems.length ? resultItems : [{ id: item.id, prompt: item.prompt || item.generationPrompt || '' }];
  const visiblePromptItems = promptItems.slice(0, 6).map((result, index) => ({
    key: result.id || `${result.displayUrl || result.url || 'prompt'}-${index}`,
    index,
    label: `#${index + 1}`,
    rawPrompt: result.generationPrompt || result.prompt || item.generationPrompt || item.prompt || '',
    cleanPrompt: formatUserPrompt(result.prompt || item.prompt || result.generationPrompt || item.generationPrompt || '')
  }));
  const sharedCleanPrompt = visiblePromptItems.length > 1
    && visiblePromptItems[0].cleanPrompt
    && visiblePromptItems.every((entry) => entry.cleanPrompt === visiblePromptItems[0].cleanPrompt);
  const renderedPromptItems = sharedCleanPrompt
    ? [{ ...visiblePromptItems[0], label: `#1–#${visiblePromptItems.length}` }]
    : visiblePromptItems;
  const meta = isVideo
    ? [item.model, item.aspectRatio || item.aspect, item.duration ? `${item.duration}s` : '', item.fps ? `${item.fps}fps` : ''].filter(Boolean)
    : [item.model, item.resolutionTier ? (RESOLUTION_TIER_LABELS[item.resolutionTier] || item.resolutionTier) : item.size, item.quality ? formatQualityLabel(item.quality, t) : '', item.outputFormat ? OUTPUT_FORMAT_LABELS[item.outputFormat] || item.outputFormat : ''].filter(Boolean);
  const openPreview = (url, index) => setPreview({ url, index });
  const movePreview = (direction) => {
    setPreview((current) => {
      if (!current) return current;
      const nextIndex = current.index + direction;
      if (nextIndex < 0 || nextIndex >= urls.length) return current;
      return {
        ...current,
        index: nextIndex,
        url: urls[nextIndex]
      };
    });
  };

  return (
    <section className="historyWorkspacePanel">
      <div className="historyWorkspaceHero">
        <div>
          <span>{isVideo ? t('gallery.videoTask', '视频任务') : t('gallery.imageTask', '图片任务')} · {formatHistoryTime(item.createdAt)}</span>
          <h2>{isVideo ? t('rail.videoGeneration', '视频生成') : item.case?.title || t('gallery.imageGeneration', '图片生成')}</h2>
          <div className="historyPromptSection">
            {renderedPromptItems.map((entry) => (
              <article className="historyPromptItem" key={entry.key}>
                <strong>{entry.label}</strong>
                <HistoryPromptDisclosure prompt={entry.rawPrompt} onPreview={() => setPreview({ index: entry.index, promptOnly: true })} t={t} />
              </article>
            ))}
          </div>
          <em>{meta.join(' · ') || t('gallery.historyMetaFallback', '参数以历史图库记录为准')}</em>
        </div>
        <div className="historyDetailActions">
          <button type="button" className="primaryAction" onClick={() => onOpenWorkspace(isVideo ? 'video' : 'image')}>
            {isVideo ? <Video size={17} /> : <ImageIcon size={17} />}
            {isVideo ? t('gallery.openVideoCreate', '打开视频创作') : t('gallery.openImageCreate', '打开图片创作')}
          </button>
          {onClose ? (
            <button type="button" className="secondaryButton" onClick={onClose} aria-label={t('gallery.closeDetail', '收起详情')} title={t('gallery.closeDetail', '收起详情')}>
              <X size={16} />
            </button>
          ) : null}
        </div>
      </div>
      {isVideo ? (
        <VideoResultGrid urls={urls} downloadMeta={downloadMeta} resultMetadata={resultMetadata} onPreview={openPreview} onShare={onShare} t={t} />
      ) : (
        <ResultGrid urls={urls} outputFormat={item.outputFormat || 'png'} downloadMeta={downloadMeta} resultMetadata={resultMetadata} onPreview={openPreview} onShare={onShare} t={t} />
      )}
      {preview ? (
        isVideo && !preview.promptOnly ? (
          <VideoLightbox
            url={preview.url}
            index={preview.index}
            total={urls.length}
            downloadMeta={previewMeta}
            onShare={onShare}
            onPrevious={preview.index > 0 ? () => movePreview(-1) : undefined}
            onNext={preview.index < urls.length - 1 ? () => movePreview(1) : undefined}
            onClose={() => setPreview(null)}
            t={t}
          />
        ) : (
          <Lightbox
            url={preview.url}
            promptOnly={preview.promptOnly}
            index={preview.index}
            total={urls.length}
            outputFormat={previewMeta.outputFormat || item.outputFormat || 'png'}
            downloadMeta={previewMeta}
            onShare={onShare}
            onPrevious={preview.index > 0 ? () => movePreview(-1) : undefined}
            onNext={preview.index < urls.length - 1 ? () => movePreview(1) : undefined}
            onClose={() => setPreview(null)}
            t={t}
          />
        )
      ) : null}
    </section>
  );
}

export function GalleryWorkspacePanel({
  viewState,
  catalogState,
  historyState,
  galleryActions,
  t = (key, fallback) => fallback || key
}) {
  const {
    type,
    cases,
    categoryGroups,
    selected,
    onSelect,
    query,
    setQuery,
    category,
    setCategory,
    totalCaseCount,
    loading,
    videoInspirations,
    historyItems,
    historyStatus,
    historyHasMore,
    historyLoadingMore,
    selectedHistoryId,
    onSelectHistory,
    onDeleteHistory,
    onClearHistory,
    onLoadMoreHistory,
    favoriteTemplates,
    showFavoritesOnly,
    onToggleFavoritesOnly,
    onToggleTemplateFavorite,
    onReactTemplate,
    onResolveCase,
    onAppendTemplate,
    onOpenUpload,
    onShareResult,
    licenseNotice,
    onOpenWorkspace,
    onCloseHistoryDetail,
    onOpenMobileRail,
    theme,
    appearance,
    currentLanguage,
    onAppearanceChange,
    onAppearanceReset,
    onThemeToggle,
    onLanguageToggle,
    onOpenFirstRun
  } = unpackGalleryWorkspaceProps({ viewState, catalogState, historyState, galleryActions, t });
  const [visibleLimit, setVisibleLimit] = useState(INITIAL_TEMPLATE_LIMIT);
  const [promptLimit, setPromptLimit] = useState(6);
  const [activeKind, setActiveKind] = useState('image');
  const [sourceFilter, setSourceFilter] = useState('all');
  const [galleryPreview, setGalleryPreview] = useState(null);
  const [showBackToTop, setShowBackToTop] = useState(false);
  const previewResolveSeqRef = useRef(0);
  const inspirationWorkspaceRef = useRef(null);
  const searchInput = useRef(null);
  const isHistory = type === 'history';
  const isVideo = activeKind === 'video';
  const filteredSourceCases = useMemo(() => {
    if (sourceFilter === 'all') return cases;
    return cases.filter((item) => sourceFilter === 'user' ? isUserSubmittedCase(item) : !isUserSubmittedCase(item));
  }, [cases, sourceFilter]);
  const sourceCounts = useMemo(() => ({
    all: cases.length,
    original: cases.filter((item) => !isUserSubmittedCase(item)).length,
    user: cases.filter(isUserSubmittedCase).length
  }), [cases]);
  const [imageCases, promptOnlyCases] = useMemo(() => {
    const images = [];
    const prompts = [];
    filteredSourceCases.forEach((item) => (hasLibraryPreviewImage(item) ? images : prompts).push(item));
    return [images, prompts];
  }, [filteredSourceCases]);
  const visibleCases = imageCases.slice(0, visibleLimit);
  const promptVisibleLimit = imageCases.length ? promptLimit : Math.max(INITIAL_TEMPLATE_LIMIT, promptLimit);
  const visiblePromptCases = promptOnlyCases.slice(0, promptVisibleLimit);
  const visibleLibraryCaseCount = visibleCases.length + visiblePromptCases.length;
  const videoNeedle = query.trim().toLowerCase();
  const visibleVideoInspirations = (videoInspirations || []).filter((item) => {
    if (!videoNeedle) return true;
    return `${item.title} ${item.intent} ${item.summary}`.toLowerCase().includes(videoNeedle);
  });
  const visibleVideoItems = visibleVideoInspirations.slice(0, visibleLimit);
  const videoLocalHasMore = visibleLimit < visibleVideoInspirations.length;
  const historySessionItems = useMemo(() => groupHistorySessions(historyItems || []), [historyItems]);
  const [historySearch, setHistorySearch] = useState('');
  const [historyModeFilter, setHistoryModeFilter] = useState('all');
  const [selectedExportIds, setSelectedExportIds] = useState(() => new Set());
  const [exportingZip, setExportingZip] = useState(false);

  const filteredHistorySessionItems = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return historySessionItems.filter((item) => {
      const isVideo = item.mode === 'video' || item.kind === 'video';
      if (historyModeFilter === 'image' && isVideo) return false;
      if (historyModeFilter === 'video' && !isVideo) return false;
      if (!q) return true;
      const haystack = [item.prompt, item.case?.title, item.model, item.aspectRatio, item.aspect].filter(Boolean).join(' ').toLowerCase();
      return haystack.includes(q);
    });
  }, [historySessionItems, historySearch, historyModeFilter]);

  const visibleHistoryItems = filteredHistorySessionItems.slice(0, visibleLimit);
  const historyLocalHasMore = visibleLimit < filteredHistorySessionItems.length;
  const selectedHistoryItem = useMemo(() => {
    if (!isHistory || !selectedHistoryId) return null;
    return historySessionItems.find((item) => (
      selectedHistoryId === item.id
      || selectedHistoryId === item.sessionId
      || item.recordIds?.includes?.(selectedHistoryId)
    )) || null;
  }, [historySessionItems, isHistory, selectedHistoryId]);

  const toggleExportSelect = (id, nextChecked) => {
    setSelectedExportIds((current) => {
      const next = new Set(current);
      if (nextChecked) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const handleExportHistoryZip = async () => {
    if (exportingZip) return;
    const pool = selectedExportIds.size
      ? filteredHistorySessionItems.filter((item) => selectedExportIds.has(item.id))
      : visibleHistoryItems;
    const targets = pool.slice(0, 20);
    if (!targets.length) return;
    setExportingZip(true);
    try {
      const zipEntries = [];
      const manifest = [];
      for (let i = 0; i < targets.length; i += 1) {
        const item = targets[i];
        const resultList = historyResultItems(item);
        const isVideo = item.mode === 'video' || item.kind === 'video';
        const firstUrl = resultList[0]?.displayUrl || resultList[0]?.url || item.displayResultUrls?.[0] || item.resultUrls?.[0] || '';
        const resolvedUrl = firstUrl ? displayResultUrl(firstUrl) : '';
        manifest.push({
          id: item.id,
          prompt: item.prompt || '',
          model: item.model || '',
          mode: isVideo ? 'video' : 'image',
          createdAt: item.createdAt || ''
        });
        if (!resolvedUrl) continue;
        try {
          const response = await fetch(resolvedUrl);
          if (!response.ok) continue;
          const bytes = new Uint8Array(await response.arrayBuffer());
          const ext = isVideo ? resultVideoExtension(firstUrl) : resultExtension(firstUrl, item.outputFormat || 'png');
          const name = buildStudioDownloadFilename({
            ...downloadMetaFromHistoryItem(resultList[0] || item, isVideo),
            index: i,
            extension: ext
          });
          zipEntries.push({ name, data: bytes, modifiedAt: item.createdAt ? new Date(item.createdAt) : new Date() });
        } catch {
          // Skip assets that fail to fetch cleanly
        }
      }
      zipEntries.push({
        name: 'manifest.json',
        data: new TextEncoder().encode(JSON.stringify(manifest, null, 2)),
        modifiedAt: new Date()
      });
      const blob = createZipBlob(zipEntries);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `image-agent-studio-history-${new Date().toISOString().slice(0, 10)}.zip`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2500);
    } finally {
      setExportingZip(false);
    }
  };

  async function handleGalleryShare(url, index, meta) {
    if (!onShareResult) return;
    const draft = await prepareCommunityInspirationDraft({ url, index, meta });
    onShareResult(draft);
  }

  useEffect(() => {
    setVisibleLimit(INITIAL_TEMPLATE_LIMIT);
    setPromptLimit(6);
  }, [category, query, activeKind, sourceFilter, type, showFavoritesOnly]);

  const resetFilters = () => {
    setQuery('');
    setCategory('All');
    setSourceFilter('all');
    if (showFavoritesOnly) onToggleFavoritesOnly();
    searchInput.current?.focus();
  };

  const useLibraryItem = (item) => {
    onSelect(item);
    onAppendTemplate?.(item);
    onOpenWorkspace?.(item?.kind === 'video-inspiration' || item?.generation?.mode === 'video' ? 'video' : 'image');
  };
  const selectLibraryItem = (item) => {
    openTemplatePreview(item);
  };
  const buildTemplateDownloadMeta = (item) => ({
    mode: 'library-reference',
    providerId: item?.generation?.providerId || item?.generation?.model || '',
    categoryLabel: item?.category ? categoryLabel(item.category, t) : '',
    sourceLabel: caseCardMeta(item, t),
    title: item?.title || t('gallery.preview', '查看'),
    prompt: item?.prompt || item?.promptPreview || item?.summary || '',
    generationPrompt: item?.generationPrompt || item?.generation?.generationPrompt || '',
    ...(item?.generation || {}),
    createdAt: item?.createdAt || item?.updatedAt || ''
  });
  const resolvePreviewPool = (item) => {
    if (item?.kind === 'video-inspiration') return visibleVideoInspirations;
    if (!hasLibraryPreviewImage(item)) return promptOnlyCases;
    return imageCases;
  };
  const openTemplatePreview = (item, explicitPool = null) => {
    const pool = Array.isArray(explicitPool) && explicitPool.length ? explicitPool : resolvePreviewPool(item);
    const foundIndex = pool.findIndex((entry) => String(entry?.id) === String(item?.id));
    const listIndex = foundIndex >= 0 ? foundIndex : 0;
    const preview = templatePreviewImage(item);
    const fallback = templateThumbnail(item);
    const url = preview || fallback;
    const promptOnly = !url || Boolean(item?.imageUnavailable);
    const shouldResolve = Boolean(
      !item?.prompt
      && !item?.staticLibrary
      && onResolveCase
      && item?.id !== undefined
      && item?.id !== null
      && item?.id !== ''
    );
    const seq = previewResolveSeqRef.current + 1;
    previewResolveSeqRef.current = seq;
    setGalleryPreview({
      url: promptOnly ? '' : url,
      promptOnly,
      fallbackSrc: promptOnly ? '' : (preview && fallback && fallback !== preview ? fallback : ''),
      item,
      pool,
      resolving: shouldResolve,
      index: listIndex,
      total: pool.length || undefined,
      downloadMeta: buildTemplateDownloadMeta(item)
    });
    if (shouldResolve) {
      Promise.resolve(onResolveCase(item, { updateSelection: false }))
        .then((resolved) => {
          if (previewResolveSeqRef.current !== seq) return;
          const nextItem = resolved ? { ...item, ...resolved } : item;
          setGalleryPreview((current) => (current ? {
            ...current,
            item: nextItem,
            resolving: false,
            downloadMeta: buildTemplateDownloadMeta(nextItem)
          } : current));
        })
        .catch(() => {
          if (previewResolveSeqRef.current !== seq) return;
          setGalleryPreview((current) => (current ? { ...current, resolving: false } : current));
        });
    }
  };
  const moveTemplatePreview = (direction) => {
    const pool = galleryPreview?.pool || [];
    if (!pool.length) return;
    const nextIdx = (galleryPreview.index ?? 0) + direction;
    if (nextIdx < 0 || nextIdx >= pool.length) return;
    openTemplatePreview(pool[nextIdx], pool);
  };

  if (isHistory) {
    return (
      <section className={`galleryWorkspacePanel historyGalleryWorkspace ${selectedHistoryItem ? 'hasSelectedDetail' : ''}`} aria-label={t('workspace.history', '历史图库')}>
        <div className="galleryWorkspaceHead">
          <div className="galleryHeadTitleGroup">
            {onOpenMobileRail ? (
              <button type="button" className="mobileMenuButton" onClick={onOpenMobileRail} aria-label={t('topbar.menu', '导航菜单')}>
                <Menu size={18} />
              </button>
            ) : null}
            <div>
              <h2>{t('workspace.history', '历史图库')}</h2>
              <p>{t('gallery.historyHint', '点击任意记录会把图片放回画布，并继续基于这一轮创作。')}</p>
            </div>
          </div>
          <div className="galleryWorkspaceActions">
            {historyItems.length ? (
              <button type="button" className="secondaryButton" onClick={onClearHistory}>
                <Trash2 size={15} />
                {t('gallery.clear', '清空')}
              </button>
            ) : null}
            <button type="button" className="primaryAction" onClick={() => onOpenWorkspace?.('image')}>
              <Sparkles size={15} />
              {t('gallery.backToCreate', '回到创作')}
            </button>
            <TopUtilityActions
              theme={theme}
              appearance={appearance}
              currentLanguage={currentLanguage}
              onOpenFirstRun={onOpenFirstRun}
              onLanguageToggle={onLanguageToggle}
              onThemeToggle={onThemeToggle}
              onAppearanceChange={onAppearanceChange}
              onAppearanceReset={onAppearanceReset}
              t={t}
            />
          </div>
        </div>
        {historyItems.length ? (
          <div className="historyFilterToolbar">
            <SearchField
              className="historyFilterSearch"
              iconSize={14}
              value={historySearch}
              onChange={(event) => setHistorySearch(event.target.value)}
              onClear={() => setHistorySearch('')}
              clearLabel={t('gallery.clear', '清空')}
              placeholder={t('gallery.historySearchPlaceholder', '按提示词或模型筛选历史记录...')}
              ariaLabel={t('gallery.historySearchPlaceholder', '按提示词或模型筛选历史记录...')}
            />
            <div className="historyModePills" role="group" aria-label={t('gallery.historyTypeFilter', '类型筛选')}>
              {[
                ['all', t('gallery.filterAll', '全部')],
                ['image', t('workspace.image', '图片')],
                ['video', t('workspace.video', '视频')]
              ].map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  className={historyModeFilter === value ? 'active' : ''}
                  onClick={() => setHistoryModeFilter(value)}
                >
                  {label}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="secondaryButton historySelectToggleBtn"
              onClick={() => {
                if (selectedExportIds.size && visibleHistoryItems.every((item) => selectedExportIds.has(item.id))) {
                  setSelectedExportIds(new Set());
                } else {
                  setSelectedExportIds(new Set(visibleHistoryItems.map((item) => item.id)));
                }
              }}
            >
              {selectedExportIds.size ? t('gallery.clearExportSelection', '取消全选') : t('gallery.selectVisibleHistory', '全选当前')}
            </button>
            <button
              type="button"
              className="secondaryButton historyExportZipBtn"
              disabled={exportingZip || !filteredHistorySessionItems.length}
              onClick={handleExportHistoryZip}
            >
              <Package size={14} />
              <span>
                {exportingZip
                  ? t('gallery.exportingZip', '正在打包...')
                  : selectedExportIds.size
                    ? t('gallery.exportZipCount', '导出 ZIP ({count})', { count: selectedExportIds.size })
                    : t('gallery.exportZip', '导出 ZIP')}
              </span>
            </button>
          </div>
        ) : null}
        {historyItems.length && visibleHistoryItems.length && selectedHistoryItem ? (
          <HistoryDetailPanel item={selectedHistoryItem} onOpenWorkspace={onOpenWorkspace} onShare={handleGalleryShare} onClose={onCloseHistoryDetail} t={t} />
        ) : null}
        {historyItems.length ? (
          visibleHistoryItems.length ? (
            <div className="historyGalleryGrid">
              {visibleHistoryItems.map((item) => (
                <HistoryCard
                  item={item}
                  selected={selectedHistoryId === item.id || selectedHistoryId === item.sessionId}
                  checkedForExport={selectedExportIds.has(item.id)}
                  onToggleExportSelect={toggleExportSelect}
                  onSelect={onSelectHistory}
                  onDelete={onDeleteHistory}
                  onShare={handleGalleryShare}
                  t={t}
                  key={item.id}
                />
              ))}
              {historyLocalHasMore || historyHasMore ? (
                <button
                  type="button"
                  className="loadMoreButton galleryLoadMore"
                  onClick={() => {
                    if (historyLocalHasMore) {
                      setVisibleLimit((value) => value + TEMPLATE_PAGE_SIZE);
                      return;
                    }
                    onLoadMoreHistory?.();
                  }}
                  disabled={!historyLocalHasMore && historyLoadingMore}
                >
                  {historyLoadingMore ? t('gallery.loading', '正在加载') : t('gallery.loadMoreHistory', '加载更多历史')}
                </button>
              ) : null}
            </div>
          ) : (
            <div className="workspaceEmptyPanel">
              <Search size={28} />
              <h2>{t('gallery.historyFilterEmpty', '没有匹配的历史记录')}</h2>
              <button
                type="button"
                className="secondaryButton"
                onClick={() => {
                  setHistorySearch('');
                  setHistoryModeFilter('all');
                }}
              >
                {t('gallery.resetHistoryFilters', '清除筛选条件')}
              </button>
            </div>
          )
        ) : (
          <div className="workspaceEmptyPanel">
            <History size={34} />
            <h2>{historyStatus === 'loading' ? t('gallery.loadingHistory', '正在加载历史图库') : t('gallery.noHistory', '还没有历史图片')}</h2>
            <p>{t('gallery.noHistoryHint', '生成完成后会自动出现在当前会话和历史图库里。')}</p>
            {historyStatus !== 'loading' ? (
              <button
                type="button"
                className="primaryAction"
                onClick={() => onOpenWorkspace?.('image')}
              >
                {t('gallery.startFirstCreation', '开始第一张创作')}
              </button>
            ) : null}
          </div>
        )}
      </section>
    );
  }

  const hasActiveFilters = Boolean(query || (!isVideo && (category !== 'All' || sourceFilter !== 'all' || showFavoritesOnly)));

  return (
    <section
      ref={inspirationWorkspaceRef}
      className="galleryWorkspacePanel inspirationWorkspace"
      aria-label={t('workspace.inspiration', '灵感库')}
      onScroll={(event) => {
        const nextVisible = event.currentTarget.scrollTop > 480;
        if (nextVisible !== showBackToTop) setShowBackToTop(nextVisible);
      }}
    >
      <div className="galleryWorkspaceHead">
        <div className="galleryHeadTitleGroup">
          {onOpenMobileRail ? (
            <button type="button" className="mobileMenuButton" onClick={onOpenMobileRail} aria-label={t('topbar.menu', '导航菜单')}>
              <Menu size={18} />
            </button>
          ) : null}
          <h2>{t('gallery.inspirationSquare', '灵感广场')}</h2>
        </div>
        <div className="galleryWorkspaceActions">
          <div className="galleryKindSwitch" role="group" aria-label={t('gallery.inspirationType', '灵感类型')}>
            <button type="button" className={!isVideo ? 'active' : ''} aria-pressed={!isVideo} onClick={() => setActiveKind('image')}>
              <ImageIcon size={15} />
              {t('workspace.image', '图片创作')}
            </button>
            <button type="button" className={isVideo ? 'active' : ''} aria-pressed={isVideo} onClick={() => setActiveKind('video')}>
              <Video size={15} />
              {t('workspace.video', '视频创作')}
            </button>
          </div>
          <button type="button" className="primaryAction" onClick={() => onOpenWorkspace(isVideo ? 'video' : 'image')}>
            <Sparkles size={15} />
            {t('gallery.backToCreate', '回到创作')}
          </button>
          <TopUtilityActions
            theme={theme}
            appearance={appearance}
            currentLanguage={currentLanguage}
            onOpenFirstRun={onOpenFirstRun}
            onLanguageToggle={onLanguageToggle}
            onThemeToggle={onThemeToggle}
            onAppearanceChange={onAppearanceChange}
            onAppearanceReset={onAppearanceReset}
            t={t}
          />
        </div>
      </div>
      <div className="galleryWorkspaceToolbar">
        <SearchField
          ref={searchInput}
          className="gallerySearch"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onClear={() => { setQuery(''); searchInput.current?.focus(); }}
          clearLabel={t('gallery.clear', '清空')}
          ariaLabel={isVideo ? t('gallery.searchVideo', '搜索视频灵感') : t('gallery.searchImage', '搜索图片模板')}
          placeholder={isVideo ? t('gallery.searchVideo', '搜索视频灵感') : t('gallery.searchImage', '搜索图片模板')}
        />
        {!isVideo ? (
          <>
            <div className="gallerySourceSwitch" role="group" aria-label={t('gallery.sourceFilter', '灵感来源')}>
              {[
                ['all', t('gallery.sourceAll', '全部'), sourceCounts.all],
                ['original', t('gallery.sourceOriginal', '原始灵感'), sourceCounts.original],
                ['user', t('gallery.sourceUser', '用户上传'), sourceCounts.user]
              ].map(([value, label, count]) => (
                <button
                  type="button"
                  className={sourceFilter === value ? 'active' : ''}
                  key={value}
                  onClick={() => setSourceFilter(value)}
                  aria-pressed={sourceFilter === value}
                >
                  {label}<em>{count}</em>
                </button>
              ))}
            </div>
            <label className="galleryCategoryFilter">
              <Filter size={15} />
              <Select variant="embedded" value={category} onChange={(event) => setCategory(event.target.value)} aria-label={t('gallery.categoryFilter', '分类筛选')}>
                <option value="All">{t('gallery.allCategories', '全部分类')}</option>
                {categoryGroups.map((group) => <option value={group.id} key={group.id}>{group.label} · {group.count}</option>)}
              </Select>
            </label>
            <button
              type="button"
              className="galleryFilterButton uploadInspirationButton"
              onClick={onOpenUpload}
            >
              <Upload size={15} />
              {t('gallery.uploadInspiration', '上传灵感')}
            </button>
            <button
              type="button"
              className={`galleryFilterButton galleryFavoritesFilter ${showFavoritesOnly ? 'active' : ''}`}
              onClick={onToggleFavoritesOnly}
              aria-pressed={showFavoritesOnly}
            >
              <Star size={15} />
              {showFavoritesOnly ? t('gallery.favorited', '已收藏') : t('gallery.favoriteCount', '收藏 {count}', { count: favoriteTemplates.size })}
            </button>
          </>
        ) : null}
      </div>
      {!isVideo && categoryGroups.length > 1 ? (
        <div className="galleryQuickCategoryBar" role="group" aria-label={t('gallery.quickCategories', '快捷分类')}>
          <button type="button" className={category === 'All' ? 'active' : ''} onClick={() => setCategory('All')}>
            {t('gallery.allCategories', '全部分类')}
          </button>
          {categoryGroups.slice(0, 8).map((group) => (
            <button type="button" key={group.id} className={category === group.id ? 'active' : ''} onClick={() => setCategory(group.id)}>
              {group.label}<em>{group.count}</em>
            </button>
          ))}
        </div>
      ) : null}
      {hasActiveFilters ? (
        <div className="galleryResultsSummary" role="status" aria-live="polite" aria-atomic="true">
          {isVideo ? <Video size={14} /> : <ImageIcon size={14} />}
          <span>{isVideo ? `${visibleVideoItems.length} / ${visibleVideoInspirations.length}` : `${visibleLibraryCaseCount} / ${filteredSourceCases.length}`}</span>
          <button type="button" onClick={resetFilters}><X size={13} />{t('canvas.reset', '重置')}</button>
        </div>
      ) : null}
      <div className="inspirationCanvasGrid">
        {loading ? (
          <div className="workspaceEmptyPanel">
            <ImageIcon size={34} />
            <h2>{t('gallery.loadingInspiration', '正在加载灵感')}</h2>
            <p>{t('gallery.loadingInspirationHint', '素材库和提示词加载完成后会出现在这里。')}</p>
          </div>
        ) : isVideo ? (
          visibleVideoInspirations.length ? (
            <>
              {visibleVideoItems.map((item) => (
            <VideoInspirationCard item={item} selected={selected?.id === item.id} onSelect={selectLibraryItem} onAppend={useLibraryItem} t={t} key={item.id} />
              ))}
              {videoLocalHasMore ? (
                <button type="button" className="loadMoreButton galleryLoadMore" onClick={() => setVisibleLimit((value) => value + TEMPLATE_PAGE_SIZE)}>
                  {t('gallery.loadMoreCount', '加载更多 {visible}/{total}', { visible: Math.min(visibleLimit, visibleVideoInspirations.length), total: visibleVideoInspirations.length })}
                </button>
              ) : null}
            </>
          ) : (
            <div className="workspaceEmptyPanel">
              <Video size={34} />
              <h2>{t('gallery.noVideoMatch', '没有匹配的视频灵感')}</h2>
              <p>{t('gallery.tryAnotherKeyword', '换一个关键词再试试。')}</p>
            </div>
          )
        ) : filteredSourceCases.length ? (
          <>
            {visibleCases.map((item) => (
              <CaseCard
                item={item}
                selected={selected?.id === item.id}
                onPreview={openTemplatePreview}
                favorite={favoriteTemplates.has(templateKey(item))}
                onToggleFavorite={onToggleTemplateFavorite}
                onAppend={useLibraryItem}
                onReact={onReactTemplate}
                t={t}
                key={item.id}
              />
            ))}
            {visibleCases.length < imageCases.length ? (
              <button type="button" className="loadMoreButton galleryLoadMore galleryImageLoadMore" onClick={() => setVisibleLimit((value) => value + TEMPLATE_PAGE_SIZE)}>
                {t('gallery.loadMoreCount', '加载更多 {visible}/{total}', { visible: visibleCases.length, total: imageCases.length })}
              </button>
            ) : null}
            {promptOnlyCases.length ? (
              <section className="promptOnlyZone" aria-label={t('gallery.promptZone', '提示词专区')}>
                <div className="promptOnlyZoneHead">
                  <div>
                    <MessageSquareText size={16} />
                    <h3>{t('gallery.promptZone', '提示词专区')}</h3>
                  </div>
                  <em>{promptOnlyCases.length}</em>
                </div>
                <div className="promptOnlyGrid">
                  {visiblePromptCases.map((item) => (
                    <PromptCaseCard
                      item={item}
                      selected={selected?.id === item.id}
                      onSelect={selectLibraryItem}
                      onPreview={openTemplatePreview}
                      favorite={favoriteTemplates.has(templateKey(item))}
                      onToggleFavorite={onToggleTemplateFavorite}
                      onReact={onReactTemplate}
                      onAppend={useLibraryItem}
                      t={t}
                      key={item.id}
                    />
                  ))}
                </div>
                {visiblePromptCases.length < promptOnlyCases.length ? (
                  <button type="button" className="loadMoreButton galleryLoadMore galleryPromptLoadMore" onClick={() => setPromptLimit(promptVisibleLimit + 6)}>
                    {t('gallery.loadMoreCount', '加载更多 {visible}/{total}', { visible: visiblePromptCases.length, total: promptOnlyCases.length })}
                  </button>
                ) : null}
              </section>
            ) : null}
          </>
        ) : (
          <div className="workspaceEmptyPanel galleryEmptyState">
            <Search size={28} />
            <h2>{t('gallery.tryAnotherKeyword', '换一个关键词再试试。')}</h2>
            <button type="button" className="secondaryButton" onClick={resetFilters}>{t('canvas.reset', '重置')}</button>
          </div>
        )}
      </div>
      {!isVideo ? (
        <div className="galleryLicenseLine">
          <a href={licenseNotice?.url || COMMUNITY_LICENSE_NOTICE.url} target="_blank" rel="noreferrer">
            {licenseNotice?.name && licenseNotice.name !== COMMUNITY_LICENSE_NOTICE.name
              ? licenseNotice.name
              : t('gallery.licenseName', COMMUNITY_LICENSE_NOTICE.name)}
          </a>
          <p>
            {(licenseNotice?.notice || licenseNotice?.text) && (licenseNotice?.notice || licenseNotice?.text) !== COMMUNITY_LICENSE_NOTICE.text
              ? (licenseNotice?.notice || licenseNotice?.text)
              : t('gallery.licenseText', COMMUNITY_LICENSE_NOTICE.text)}
          </p>
          <strong>{`${filteredSourceCases.length} / ${Math.max(totalCaseCount, filteredSourceCases.length)}`}</strong>
        </div>
      ) : null}
      {showBackToTop ? (
        <button
          type="button"
          className="galleryBackToTop"
          onClick={() => inspirationWorkspaceRef.current?.scrollTo({ top: 0, behavior: 'smooth' })}
          aria-label={t('gallery.backToTop', '回到顶部')}
          title={t('gallery.backToTop', '回到顶部')}
        >
          <ArrowUp size={15} />
          <span>{t('gallery.backToTop', '回到顶部')}</span>
        </button>
      ) : null}
      <Lightbox
        url={galleryPreview?.url}
        promptOnly={galleryPreview?.promptOnly}
        promptLoading={Boolean(galleryPreview?.resolving)}
        fallbackSrc={galleryPreview?.fallbackSrc || ''}
        index={galleryPreview?.index || 0}
        total={galleryPreview?.total}
        downloadMeta={galleryPreview?.downloadMeta}
        favorite={Boolean(galleryPreview?.item && galleryPreview.item.kind !== 'video-inspiration' && favoriteTemplates.has(templateKey(galleryPreview.item)))}
        onToggleFavorite={galleryPreview?.item && galleryPreview.item.kind !== 'video-inspiration' ? () => onToggleTemplateFavorite?.(galleryPreview.item) : undefined}
        onPrevious={galleryPreview?.pool?.length && galleryPreview.index > 0 ? () => moveTemplatePreview(-1) : undefined}
        onNext={galleryPreview?.pool?.length && galleryPreview.index < galleryPreview.pool.length - 1 ? () => moveTemplatePreview(1) : undefined}
        onShare={handleGalleryShare}
        onUse={galleryPreview?.item ? (effectivePrompt) => {
          const baseItem = galleryPreview.item;
          const nextItem = typeof effectivePrompt === 'string' && effectivePrompt && effectivePrompt !== baseItem.prompt
            ? { ...baseItem, prompt: effectivePrompt }
            : baseItem;
          previewResolveSeqRef.current += 1;
          setGalleryPreview(null);
          useLibraryItem(nextItem);
        } : undefined}
        t={t}
        onClose={() => {
          previewResolveSeqRef.current += 1;
          setGalleryPreview(null);
        }}
      />
    </section>
  );
}
