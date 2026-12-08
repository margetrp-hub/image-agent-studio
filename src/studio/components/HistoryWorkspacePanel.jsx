import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Cloud,
  Download,
  HardDrive,
  History,
  ImageIcon,
  Menu,
  MessageSquareText,
  Package,
  Search,
  Share2,
  Sparkles,
  Trash2,
  Video,
  X
} from 'lucide-react';
import { SearchField } from '../../ui/index.js';
import { TopUtilityActions } from './TopUtilityActions.jsx';
import { ProtectedHistoryThumb } from './media.jsx';
import { ResultGrid, VideoResultGrid } from './resultDisplay.jsx';
import { Lightbox, VideoLightbox } from './StudioLightbox.jsx';
import { compact } from '../util/formatters.js';
import { formatUserPrompt } from '../generation/promptComposition.js';
import { displayResultUrl } from '../util/assets.js';
import { createZipBlob } from '../util/zipExport.js';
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

const INITIAL_HISTORY_LIMIT = 12;
const HISTORY_PAGE_SIZE = 12;

function isDuplicatePreview(title, promptPreview) {
  const a = String(title || '').replace(/\s+/g, ' ').trim();
  const b = String(promptPreview || '').replace(/\s+/g, ' ').trim();
  if (!a || !b) return false;
  return a === b || a.startsWith(b) || b.startsWith(a);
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

  if (!item) return null;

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
      return { ...current, index: nextIndex, url: urls[nextIndex] };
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

export function HistoryWorkspacePanel({
  historyItems = [],
  historyStatus = 'idle',
  historyHasMore = false,
  historyLoadingMore = false,
  selectedHistoryId = '',
  onSelectHistory,
  onDeleteHistory,
  onClearHistory,
  onLoadMoreHistory,
  onCloseHistoryDetail,
  onOpenWorkspace,
  onShare,
  onOpenMobileRail,
  theme,
  appearance,
  currentLanguage,
  onOpenFirstRun,
  onLanguageToggle,
  onThemeToggle,
  onAppearanceChange,
  onAppearanceReset,
  t = (key, fallback) => fallback || key
}) {
  const [visibleLimit, setVisibleLimit] = useState(INITIAL_HISTORY_LIMIT);
  const [historySearch, setHistorySearch] = useState('');
  const [historyModeFilter, setHistoryModeFilter] = useState('all');
  const [selectedExportIds, setSelectedExportIds] = useState(() => new Set());
  const [exportingZip, setExportingZip] = useState(false);

  const historySessionItems = useMemo(() => groupHistorySessions(historyItems || []), [historyItems]);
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
    if (!selectedHistoryId) return null;
    return historySessionItems.find((item) => (
      selectedHistoryId === item.id
      || selectedHistoryId === item.sessionId
      || item.recordIds?.includes?.(selectedHistoryId)
    )) || null;
  }, [historySessionItems, selectedHistoryId]);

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
            <div className="galleryHeadTitleLine">
              <h2>{t('workspace.history', '历史图库')}</h2>
              {historySessionItems.length > 0 ? <em className="galleryCountBadge">{historySessionItems.length}</em> : null}
            </div>
            <p>{t('gallery.historyHint', '点击任意记录会把图片放回画布，并继续基于这一轮创作。')}</p>
          </div>
        </div>
        <div className="galleryWorkspaceActions">
          {historyItems.length ? (
            <button type="button" className="secondaryButton" onClick={onClearHistory}>
              <Trash2 size={15} />
              <span>{t('gallery.clear', '清空')}</span>
            </button>
          ) : null}
          <button type="button" className="primaryAction galleryBackToDeskBtn" onClick={() => onOpenWorkspace?.('image')}>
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
        <HistoryDetailPanel item={selectedHistoryItem} onOpenWorkspace={onOpenWorkspace} onShare={onShare} onClose={onCloseHistoryDetail} t={t} />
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
                onShare={onShare}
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
                    setVisibleLimit((value) => value + HISTORY_PAGE_SIZE);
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
        <div className="historyEmptyStage">
          <div className="workspaceEmptyPanel">
            <span className="historyEmptyIcon"><History size={28} /></span>
            <h2>{historyStatus === 'loading' ? t('gallery.loadingHistory', '正在加载历史图库') : t('gallery.noHistory', '还没有历史作品')}</h2>
            <p>{t('gallery.noHistoryHint', '生成完成后会自动保存在这里，支持随时回溯提示词、恢复画布与批量打包下载。')}</p>
            {historyStatus !== 'loading' ? (
              <div className="historyEmptyActions">
                <button
                  type="button"
                  className="primaryAction"
                  onClick={() => onOpenWorkspace?.('image')}
                >
                  <Sparkles size={15} />
                  <span>{t('gallery.startFirstCreation', '开始第一张创作')}</span>
                </button>
                <button
                  type="button"
                  className="secondaryButton"
                  onClick={() => onOpenWorkspace?.('inspiration')}
                >
                  <ImageIcon size={15} />
                  <span>{t('gallery.browseInspiration', '浏览灵感广场')}</span>
                </button>
              </div>
            ) : null}
          </div>
          {historyStatus !== 'loading' ? (
            <div className="historyEmptyTips">
              <article>
                <HardDrive size={16} />
                <div>
                  <strong>{t('gallery.historyTipLocalTitle', '本地即时留存')}</strong>
                  <small>{t('gallery.historyTipLocalDesc', '访客模式下每次生成结果与参数都会留在本地工作区，方便再次微调。')}</small>
                </div>
              </article>
              <article>
                <Cloud size={16} />
                <div>
                  <strong>{t('gallery.historyTipCloudTitle', '登录后云端漫游')}</strong>
                  <small>{t('gallery.historyTipCloudDesc', '登录账号后自动同步创作会话与成品图，跨设备无缝衔接。')}</small>
                </div>
              </article>
              <article>
                <Package size={16} />
                <div>
                  <strong>{t('gallery.historyTipZipTitle', '一键打包交付')}</strong>
                  <small>{t('gallery.historyTipZipDesc', '支持多选历史记录导出含参数清单（manifest.json）的 ZIP 归档。')}</small>
                </div>
              </article>
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}
