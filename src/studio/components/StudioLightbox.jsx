import { Check, ChevronLeft, ChevronRight, Download, ImageIcon, Share2, X } from 'lucide-react';
import '../../styles/studio.prompt-lightbox.css';
import { StudioModal, CopyTextButton } from './studioModal.jsx';
import { PromptSectionList } from './promptTools.jsx';
import { ProtectedStudioImage } from './media.jsx';
import {
  buildStudioDownloadFilename,
  formatHistoryTime,
  formatQualityLabel,
  RESOLUTION_TIER_LABELS,
  resultExtension,
  resultVideoExtension
} from '../util/resultFiles.js';
import { displayResultUrl } from '../util/assets.js';

function navigatePreview(event, onPrevious, onNext) {
  if (event.defaultPrevented || event.target.closest('input, textarea, video, [contenteditable="true"]')) return;
  const action = event.key === 'ArrowLeft' ? onPrevious : event.key === 'ArrowRight' ? onNext : null;
  if (action) {
    event.preventDefault();
    action();
  }
}

function PreviewNavigation({ onPrevious, onNext, t }) {
  return <>
    {onPrevious ? <button type="button" className="lightboxNavButton lightboxNavPrevious" onClick={onPrevious} aria-label={t('canvas.previousResult', '上一张')} title={t('canvas.previousResult', '上一张')}><ChevronLeft size={22} /></button> : null}
    {onNext ? <button type="button" className="lightboxNavButton lightboxNavNext" onClick={onNext} aria-label={t('canvas.nextResult', '下一张')} title={t('canvas.nextResult', '下一张')}><ChevronRight size={22} /></button> : null}
  </>;
}

function PreviewToolbar({ url, downloadName, onShare, onClose, title, t }) {
  return (
    <header className="lightboxToolbar">
      <span>{title}</span>
      <div className="lightboxMediaActions">
        {url ? <a href={url} download={downloadName} aria-label={t('canvas.download', '下载')} title={t('canvas.download', '下载')}><Download size={17} /></a> : null}
        {url && onShare ? <button type="button" onClick={onShare} aria-label={t('canvas.shareResult', '分享到灵感库')} title={t('canvas.shareResult', '分享到灵感库')}><Share2 size={17} /></button> : null}
        <button type="button" className="iconButton studioModalClose" onClick={onClose} aria-label={t('settings.close', '关闭')} title={t('settings.close', '关闭')}><X size={18} /></button>
      </div>
    </header>
  );
}

export function Lightbox({ url, fallbackSrc = '', promptOnly = false, promptLoading = false, index = 0, total, outputFormat = 'png', downloadMeta, onClose, onShare, onUse, onPrevious, onNext, t = (key, fallback) => fallback || key }) {
  const isOpen = Boolean(url || promptOnly);
  const isReferencePreview = downloadMeta?.mode === 'reference' || downloadMeta?.mode === 'library-reference';
  const isVideoPreview = downloadMeta?.mode === 'video';
  const promptText = downloadMeta?.generationPrompt || downloadMeta?.prompt || '';
  const position = total > 0 ? `#${index + 1} / ${total}` : `#${index + 1}`;
  const title = promptOnly ? t('lightbox.promptLabel', '完整提示词') : isReferencePreview ? t('references.preview', '查看参考图') : t('lightbox.preview', '预览');
  const downloadName = buildStudioDownloadFilename({ ...(downloadMeta || {}), mode: isVideoPreview ? 'video' : 'image', index, extension: isVideoPreview ? resultVideoExtension(url) : resultExtension(url || 'prompt.txt', outputFormat) });
  const meta = [
    downloadMeta?.model || downloadMeta?.providerId,
    downloadMeta?.aspectRatio || downloadMeta?.aspect,
    downloadMeta?.size,
    downloadMeta?.resolutionTier ? RESOLUTION_TIER_LABELS[downloadMeta.resolutionTier] || downloadMeta.resolutionTier : '',
    formatQualityLabel(downloadMeta?.quality, t),
    downloadMeta?.outputFormat?.toUpperCase?.() || '',
    downloadMeta?.createdAt ? formatHistoryTime(downloadMeta.createdAt) : ''
  ].filter(Boolean);
  return (
    <StudioModal open={isOpen} onClose={onClose} title={title} overlayClassName="lightboxOverlay" className={`lightboxPanel ${promptOnly ? 'promptOnlyLightboxPanel' : ''}`} onKeyDown={(event) => navigatePreview(event, onPrevious, onNext)}>
      <PreviewToolbar title={title} url={promptOnly ? '' : displayResultUrl(url)} downloadName={downloadName} onShare={onShare ? () => onShare(url, index, downloadMeta) : undefined} onClose={onClose} t={t} />
      {!promptOnly ? <div className="lightboxImageStage">
        <PreviewNavigation onPrevious={onPrevious} onNext={onNext} t={t} />
        {isVideoPreview ? <video src={url} controls playsInline /> : <ProtectedStudioImage src={url} fallbackSrc={fallbackSrc} alt={`${isReferencePreview ? t('references.title', '参考图') : t('lightbox.imageAlt', '生成结果')} ${index + 1}`} fallback={<ImageIcon size={24} />} rootMargin="0px" />}
      </div> : null}
      <aside className="lightboxPromptPanel">
        <div className="lightboxPromptHead">
          <div><span>{promptOnly ? downloadMeta?.title || '' : t('lightbox.promptLabel', '完整提示词')}</span><strong>{position}</strong></div>
          <div className="lightboxPromptActions">
            {promptText ? <CopyTextButton text={promptText} t={t} /> : null}
            {onUse ? <button type="button" className="primaryAction lightboxUseButton" onClick={onUse}><Check size={14} />{t('gallery.useTemplate', '使用')}</button> : null}
          </div>
        </div>
        <div className="lightboxMetaChips">{[...new Set(meta)].map((item) => <span key={item}>{item}</span>)}</div>
        {promptLoading ? <p className="promptLoadingHint" role="status">{t('lightbox.loadingPrompt', '正在加载完整提示词...')}</p> : null}
        <PromptSectionList prompt={promptText} t={t} />
      </aside>
    </StudioModal>
  );
}

export function VideoLightbox({ url, index = 0, total, downloadMeta, onClose, onShare, onPrevious, onNext, t = (key, fallback) => fallback || key }) {
  const downloadName = buildStudioDownloadFilename({ ...(downloadMeta || {}), mode: 'video', index, extension: resultVideoExtension(url) });
  const title = `${t('canvas.videoResult', '视频结果')} · ${total > 0 ? `${index + 1} / ${total}` : index + 1}`;
  return (
    <StudioModal open={Boolean(url)} onClose={onClose} title={title} overlayClassName="lightboxOverlay" className="lightboxPanel videoLightboxPanel" onKeyDown={(event) => navigatePreview(event, onPrevious, onNext)}>
      <PreviewToolbar title={title} url={url} downloadName={downloadName} onShare={onShare ? () => onShare(url, index, downloadMeta) : undefined} onClose={onClose} t={t} />
      <div className="lightboxImageStage">
        <video src={url} controls playsInline />
        <PreviewNavigation onPrevious={onPrevious} onNext={onNext} t={t} />
      </div>
    </StudioModal>
  );
}
