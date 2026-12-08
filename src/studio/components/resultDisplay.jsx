import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowUpRight, ChevronLeft, ChevronRight, Columns2, Download, ImageIcon, LoaderCircle, Share2, Sparkles, Video, WandSparkles } from 'lucide-react';
import {
  buildStudioDownloadFilename,
  resultExtension,
  resultVideoExtension
} from '../util/resultFiles.js';
import { embedPngMetadata } from '../util/pngMetadata.js';

function ResultMediaImage({ src, alt }) {
  const imgRef = useRef(null);
  const [loaded, setLoaded] = useState(false);

  useLayoutEffect(() => {
    const img = imgRef.current;
    if (img && img.complete && img.naturalWidth > 0) {
      setLoaded(true);
    } else {
      setLoaded(false);
    }
  }, [src]);

  return (
    <img
      ref={imgRef}
      src={src}
      alt={alt}
      decoding="async"
      className={`resultMediaImage ${loaded ? 'isLoaded' : 'isLoading'}`}
      onLoad={() => setLoaded(true)}
      onError={() => setLoaded(true)}
    />
  );
}

function EmptyStageShowcase({ isVideo = false, stageContext, t }) {
  const Icon = isVideo ? Video : ImageIcon;
  const title = stageContext?.title || (isVideo ? t('canvas.videoResult', '视频结果') : t('composer.resultTitle', '生成结果'));
  const subtitle = stageContext?.subtitle || t('composer.emptyResultHint', '输入描述后点击生成，作品会呈现在这里');
  const metaItems = Array.isArray(stageContext?.metaItems) ? stageContext.metaItems.filter(Boolean) : [];
  const starters = Array.isArray(stageContext?.starters) ? stageContext.starters : [];
  return (
    <div className={`emptyResult${stageContext ? ' hasStageShowcase' : ''}`}>
      <div className="emptyResultFrame">
        <span className="emptyResultIcon"><Icon size={24} /></span>
        <p>{title}</p>
        <small>{subtitle}</small>
      </div>
      {metaItems.length ? (
        <div className="emptyStageMeta" aria-label={t('single.activeConfig', '当前参数')}>
          {metaItems.map((item, idx) => <span key={idx}>{item}</span>)}
        </div>
      ) : null}
      {starters.length ? (
        <div className="emptyStageStarters">
          <span className="emptyStageSectionLabel">{t('single.quickStarters', '快捷起手式')}</span>
          <div className="emptyStageStarterGrid">
            {starters.map((item) => (
              <button
                key={item.id}
                type="button"
                className="emptyStageStarterCard"
                onClick={() => stageContext.onApplyStarter?.(item.prompt)}
              >
                <strong>{item.title}</strong>
                <span>{item.preview}</span>
              </button>
            ))}
          </div>
        </div>
      ) : null}
      {stageContext?.onOpenInspiration ? (
        <button type="button" className="emptyStageExploreBtn" onClick={stageContext.onOpenInspiration}>
          <Sparkles size={14} />
          <span>{t('single.browseInspiration', '浏览灵感广场')}</span>
          <ArrowUpRight size={14} />
        </button>
      ) : null}
    </div>
  );
}

export const ResultGrid = memo(function ResultGrid({
  urls,
  featured = false,
  carousel = false,
  outputFormat = 'png',
  downloadMeta,
  resultMetadata,
  generatingCount = 0,
  compareAvailable = false,
  onCompare,
  onExtendToCanvas,
  onCritique,
  critiquing = false,
  embedPngMetadataEnabled = true,
  onPreview,
  onShare,
  stageContext = null,
  t = (key, fallback) => fallback || key
}) {
  const [activeIndex, setActiveIndex] = useState(0);
  const pendingSkeletons = Math.max(0, Math.min(4, Number(generatingCount || 0)));

  useEffect(() => {
    if (carousel) setActiveIndex(Math.max(0, urls.length - 1));
  }, [carousel, urls]);

  if (!urls.length && !pendingSkeletons) {
    return <EmptyStageShowcase isVideo={false} stageContext={stageContext} t={t} />;
  }
  const currentIndex = Math.min(activeIndex, Math.max(0, urls.length - 1));
  const visibleResults = carousel && urls.length
    ? [{ url: urls[currentIndex], index: currentIndex }]
    : urls.map((url, index) => ({ url, index }));
  const carouselEnabled = carousel && urls.length > 1;

  const handleDownloadClick = async (event, url, index, meta, extension) => {
    if (!embedPngMetadataEnabled || extension !== 'png') return;
    event.preventDefault();
    const filename = buildStudioDownloadFilename({
      ...(meta || {}),
      mode: 'image',
      index,
      extension
    });
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error('DOWNLOAD_FETCH_FAILED');
      const rawBytes = new Uint8Array(await response.arrayBuffer());
      const taggedBytes = await embedPngMetadata(rawBytes, meta || {});
      const blob = new Blob([taggedBytes], { type: 'image/png' });
      const blobUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = blobUrl;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 2500);
    } catch {
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
    }
  };

  return (
    <div className={`resultGrid${featured ? ' resultGridFeatured' : ''}${carouselEnabled ? ' resultGridCarousel' : ''}`}>
      {visibleResults.map(({ url, index }) => {
        const meta = resultMetadata?.[index] || downloadMeta || {};
        const extension = resultExtension(url, meta?.outputFormat || outputFormat);
        return (
          <figure key={`${url}-${index}`}>
            <button type="button" className="resultPreviewButton" onClick={() => onPreview(url, index)} aria-label={`${t('lightbox.preview', '预览')} ${index + 1}`} title={t('lightbox.preview', '预览')}>
              <ResultMediaImage src={url} alt={`${t('lightbox.imageAlt', '生成结果')} ${index + 1}`} />
            </button>
            <div className="resultMediaActions">
              <a
                className="resultDownloadButton"
                href={url}
                download={buildStudioDownloadFilename({
                  ...meta,
                  mode: 'image',
                  index,
                  extension
                })}
                onClick={(event) => handleDownloadClick(event, url, index, meta, extension)}
                aria-label={t('canvas.download', '下载')}
                title={t('canvas.download', '下载')}
              >
                <Download size={16} />
              </a>
              {onCritique ? (
                <button
                  type="button"
                  className={`resultActionButton resultCritiqueButton ${critiquing ? 'isBusy' : ''}`}
                  disabled={critiquing}
                  onClick={(event) => {
                    event.stopPropagation();
                    onCritique(url, index, meta);
                  }}
                  aria-label={critiquing ? t('autoTune.critiquing', 'AI 审片中...') : t('autoTune.critiqueAction', 'AI 审片调优')}
                  title={critiquing ? t('autoTune.critiquing', 'AI 审片中...') : t('autoTune.critiqueAction', 'AI 审片调优')}
                >
                  {critiquing ? <LoaderCircle size={16} className="spin" /> : <WandSparkles size={16} />}
                </button>
              ) : null}
              {compareAvailable && onCompare ? (
                <button
                  type="button"
                  className="resultActionButton"
                  onClick={(event) => {
                    event.stopPropagation();
                    onCompare(url, index, meta);
                  }}
                  aria-label={t('compare.title', '前后对比')}
                  title={t('compare.title', '前后对比')}
                >
                  <Columns2 size={16} />
                </button>
              ) : null}
              {onExtendToCanvas ? (
                <button
                  type="button"
                  className="resultActionButton"
                  onClick={(event) => {
                    event.stopPropagation();
                    onExtendToCanvas(url, index, meta);
                  }}
                  aria-label={t('canvas.extendResult', '推回画布继续改')}
                  title={t('canvas.extendResult', '推回画布继续改')}
                >
                  <ArrowUpRight size={16} />
                </button>
              ) : null}
              {onShare ? (
                <button
                  type="button"
                  className="resultShareButton"
                  onClick={(event) => {
                    event.stopPropagation();
                    onShare(url, index, meta);
                  }}
                  aria-label={t('canvas.shareResult', '分享到灵感库')}
                  title={t('canvas.shareResult', '分享到灵感库')}
                >
                  <Share2 size={16} />
                </button>
              ) : null}
            </div>
          </figure>
        );
      })}
      {Array.from({ length: urls.length ? (carousel ? 0 : pendingSkeletons) : pendingSkeletons }).map((_, idx) => (
        <figure key={`pending-skeleton-${idx}`} className="resultSkeletonCard" aria-label={t('composer.generatingPlaceholder', '正在生成图像')}>
          <div className="resultSkeletonShimmer" />
          <span className="resultSkeletonLabel">{t('composer.generatingPlaceholder', '正在生成图像...')}</span>
        </figure>
      ))}
      {carouselEnabled ? (
        <>
          <button
            type="button"
            className="resultCarouselButton resultCarouselPrevious"
            onClick={() => setActiveIndex((index) => Math.max(0, index - 1))}
            disabled={currentIndex === 0}
            aria-label={t('canvas.previousResult', '上一张')}
            title={t('canvas.previousResult', '上一张')}
          >
            <ChevronLeft size={20} />
          </button>
          <button
            type="button"
            className="resultCarouselButton resultCarouselNext"
            onClick={() => setActiveIndex((index) => Math.min(urls.length - 1, index + 1))}
            disabled={currentIndex === urls.length - 1}
            aria-label={t('canvas.nextResult', '下一张')}
            title={t('canvas.nextResult', '下一张')}
          >
            <ChevronRight size={20} />
          </button>
          <div className="resultCarouselPosition" aria-live="polite">
            <span>{currentIndex + 1} / {urls.length}</span>
            {currentIndex === urls.length - 1 ? <em>{t('canvas.latestResult', '最新')}</em> : null}
          </div>
        </>
      ) : null}
    </div>
  );
});

export const VideoResultGrid = memo(function VideoResultGrid({ urls, downloadMeta, resultMetadata, onPreview, onShare, stageContext = null, t = (key, fallback) => fallback || key }) {
  if (!urls.length) {
    return <EmptyStageShowcase isVideo stageContext={stageContext} t={t} />;
  }
  return (
    <div className="resultGrid videoResultGrid">
      {urls.map((url, index) => (
        <figure key={`${url}-${index}`}>
          <button type="button" className="resultPreviewButton" onClick={() => onPreview(url, index)} aria-label={`${t('lightbox.preview', '预览')} ${index + 1}`} title={t('lightbox.preview', '预览')}>
            <video src={url} muted playsInline preload="metadata" />
          </button>
          <div className="resultMediaActions">
            <a className="resultDownloadButton" href={url} download={buildStudioDownloadFilename({
              ...(resultMetadata?.[index] || downloadMeta || {}),
              mode: 'video',
              index,
              extension: resultVideoExtension(url)
            })} aria-label={t('canvas.download', '下载')} title={t('canvas.download', '下载')}>
              <Download size={16} />
            </a>
            {onShare ? (
              <button
                type="button"
                className="resultShareButton"
                onClick={(event) => {
                  event.stopPropagation();
                  onShare(url, index, resultMetadata?.[index] || downloadMeta);
                }}
                aria-label={t('canvas.shareResult', '分享到灵感库')}
                title={t('canvas.shareResult', '分享到灵感库')}
              >
                <Share2 size={16} />
              </button>
            ) : null}
          </div>
        </figure>
      ))}
    </div>
  );
});

export function WorkPreviewResultActions({ url, index = 0, outputFormat = 'png', isVideo = false, downloadMeta, onPreview, onShare, t = (key, fallback) => fallback || key }) {
  if (!url) return null;
  const extension = isVideo ? resultVideoExtension(url) : resultExtension(url, outputFormat);
  const downloadName = buildStudioDownloadFilename({
    ...(downloadMeta || {}),
    mode: isVideo ? 'video' : 'image',
    index,
    extension
  });
  return (
    <div className="workPreviewActions">
      <button type="button" onClick={onPreview}>
        {isVideo ? <Video size={15} /> : <ImageIcon size={15} />}
        {t('lightbox.preview', '预览')}
      </button>
      <a href={url} download={downloadName}>
        <Download size={15} />
        {t('canvas.download', '下载')}
      </a>
      {onShare ? (
        <button type="button" onClick={() => onShare(url, index, downloadMeta)} aria-label={t('canvas.shareResult', '分享生成结果')} title={t('canvas.shareResult', '分享生成结果')}>
          <Share2 size={15} />
          {t('lightbox.share', '分享')}
        </button>
      ) : null}
    </div>
  );
}
