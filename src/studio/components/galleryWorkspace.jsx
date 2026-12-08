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
  ArrowLeft,
  ArrowUp,
  Check,
  Copy,
  Filter,
  ImageIcon,
  Info,
  Menu,
  MessageSquareText,
  Search,
  Share2,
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
import { HistoryWorkspacePanel } from './HistoryWorkspacePanel.jsx';
import '../../styles/studio.gallery-workspace-base.css';
import '../../styles/studio.gallery-cards.css';

import { compact, templateKey } from '../util/formatters.js';
import { prepareCommunityInspirationDraft } from '../util/share.js';
import { COMMUNITY_LICENSE_NOTICE } from '../util/library.js';
import { readablePromptSummary } from '../util/promptTemplate.js';
import { categoryLabel } from '../util/studioHelpers.js';
import { unpackGalleryWorkspaceProps } from '../state/deskPropsContract.js';
import { VIDEO_ASPECT_OPTIONS, VIDEO_MOTIONS } from '../util/videoOptions.js';
import {
  caseCardMeta,
  hasLibraryPreviewImage,
  imageFallback,
  riskLabel,
  templatePreviewImage,
  templateThumbnail
} from '../util/templates.js';

import { ProtectedStudioImage } from './media.jsx';
import '../../styles/studio.gallery-filters.css';
import '../../styles/studio.gallery-cards-responsive.css';
import { Lightbox } from './StudioLightbox.jsx';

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
        </div>
      </button>
      <div className="caseTileActions">
        <button
          type="button"
          className="secondaryMiniButton"
          onClick={(event) => {
            event.stopPropagation();
            onSelect(item);
          }}
          aria-label={`${t('gallery.preview', '查看')} ${item.title}`}
        >
          <Info size={13} />
          <span>{t('gallery.viewPrompt', '查看提示词')}</span>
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
      </div>
    </div>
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
  const [videoIntentFilter, setVideoIntentFilter] = useState('all');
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
  const videoIntentGroups = useMemo(() => {
    const counts = new Map();
    (videoInspirations || []).forEach((item) => {
      const intent = String(item?.intent || '').trim();
      if (!intent) return;
      counts.set(intent, (counts.get(intent) || 0) + 1);
    });
    return [...counts.entries()].map(([id, count]) => ({ id, count })).sort((a, b) => b.count - a.count);
  }, [videoInspirations]);
  const videoNeedle = query.trim().toLowerCase();
  const visibleVideoInspirations = (videoInspirations || []).filter((item) => {
    if (videoIntentFilter !== 'all' && String(item?.intent || '').trim() !== videoIntentFilter) return false;
    if (!videoNeedle) return true;
    return `${item.title} ${item.intent} ${item.summary}`.toLowerCase().includes(videoNeedle);
  });
  const visibleVideoItems = visibleVideoInspirations.slice(0, visibleLimit);
  const videoLocalHasMore = visibleLimit < visibleVideoInspirations.length;

  async function handleGalleryShare(url, index, meta) {
    if (!onShareResult) return;
    const draft = await prepareCommunityInspirationDraft({ url, index, meta });
    onShareResult(draft);
  }

  useEffect(() => {
    setVisibleLimit(INITIAL_TEMPLATE_LIMIT);
    setPromptLimit(6);
  }, [category, query, activeKind, sourceFilter, videoIntentFilter, type, showFavoritesOnly]);

  const resetFilters = () => {
    setQuery('');
    setCategory('All');
    setSourceFilter('all');
    setVideoIntentFilter('all');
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
      <HistoryWorkspacePanel
        historyItems={historyItems}
        historyStatus={historyStatus}
        historyHasMore={historyHasMore}
        historyLoadingMore={historyLoadingMore}
        selectedHistoryId={selectedHistoryId}
        onSelectHistory={onSelectHistory}
        onDeleteHistory={onDeleteHistory}
        onClearHistory={onClearHistory}
        onLoadMoreHistory={onLoadMoreHistory}
        onCloseHistoryDetail={onCloseHistoryDetail}
        onOpenWorkspace={onOpenWorkspace}
        onShare={handleGalleryShare}
        onOpenMobileRail={onOpenMobileRail}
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
    );
  }

  const hasActiveFilters = Boolean(query || (isVideo ? videoIntentFilter !== 'all' : (category !== 'All' || sourceFilter !== 'all' || showFavoritesOnly)));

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
          <button type="button" className="primaryAction galleryBackToDeskBtn" onClick={() => onOpenWorkspace(isVideo ? 'video' : 'image')}>
            <ArrowLeft size={15} />
            <span>{t('gallery.backToCreate', '回到创作')}</span>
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
      {isVideo && videoIntentGroups.length > 1 ? (
        <div className="galleryQuickCategoryBar" role="group" aria-label={t('gallery.videoIntents', '视频类型')}>
          <button type="button" className={videoIntentFilter === 'all' ? 'active' : ''} onClick={() => setVideoIntentFilter('all')}>
            {t('gallery.allVideoIntents', '全部视频')}<em>{(videoInspirations || []).length}</em>
          </button>
          {videoIntentGroups.slice(0, 8).map((group) => (
            <button type="button" key={group.id} className={videoIntentFilter === group.id ? 'active' : ''} onClick={() => setVideoIntentFilter(group.id)}>
              {group.id}<em>{group.count}</em>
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
