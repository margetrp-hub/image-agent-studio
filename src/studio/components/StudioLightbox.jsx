import { useEffect, useMemo, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Download, ImageIcon, Share2, Star, X } from 'lucide-react';
import '../../styles/studio.prompt-lightbox.css';
import { StudioModal, CopyTextButton } from './studioModal.jsx';
import { PromptSectionList } from './promptTools.jsx';
import { ProtectedStudioImage } from './media.jsx';
import { applyPromptTemplateArgs, extractPromptTemplateArgs } from '../util/promptTemplate.js';
import { createDelayedLoading } from '../util/uxPrimitives.js';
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

export function Lightbox({ url, fallbackSrc = '', promptOnly = false, promptLoading = false, index = 0, total, outputFormat = 'png', downloadMeta, favorite = false, onToggleFavorite, onClose, onShare, onUse, onPrevious, onNext, t = (key, fallback) => fallback || key }) {
  const isOpen = Boolean(url || promptOnly);
  const isReferencePreview = downloadMeta?.mode === 'reference' || downloadMeta?.mode === 'library-reference';
  const isVideoPreview = downloadMeta?.mode === 'video';
  const promptText = downloadMeta?.generationPrompt || downloadMeta?.prompt || '';
  const templateArgs = useMemo(() => extractPromptTemplateArgs(promptText), [promptText]);
  const [argValues, setArgValues] = useState({});
  const [applyArgs, setApplyArgs] = useState(true);
  const [showPromptLoading, setShowPromptLoading] = useState(false);
  useEffect(() => {
    const ctrl = createDelayedLoading({ delayMs: 160, minDurationMs: 320, onChange: setShowPromptLoading });
    ctrl.setLoading(Boolean(promptLoading));
    return () => ctrl.destroy();
  }, [promptLoading]);
  useEffect(() => {
    const initial = {};
    templateArgs.forEach((arg) => {
      initial[arg.name] = arg.defaultValue || '';
    });
    setArgValues(initial);
    setApplyArgs(true);
  }, [promptText, templateArgs]);
  const effectivePrompt = templateArgs.length && applyArgs
    ? applyPromptTemplateArgs(promptText, argValues)
    : promptText;
  const position = total > 0 ? `#${index + 1} / ${total}` : `#${index + 1}`;
  const title = promptOnly ? t('lightbox.promptLabel', '完整提示词') : isReferencePreview ? t('references.preview', '查看参考图') : t('lightbox.preview', '预览');
  const displayHeading = downloadMeta?.title || '';
  const downloadName = buildStudioDownloadFilename({ ...(downloadMeta || {}), mode: isVideoPreview ? 'video' : 'image', index, extension: isVideoPreview ? resultVideoExtension(url) : resultExtension(url || 'prompt.txt', outputFormat) });
  const meta = [
    downloadMeta?.categoryLabel,
    downloadMeta?.sourceLabel,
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
          <div>
            <span>{displayHeading ? `${t('lightbox.promptLabel', '完整提示词')} · ${position}` : t('lightbox.promptLabel', '完整提示词')}</span>
            <strong>{displayHeading || position}</strong>
          </div>
          <div className="lightboxPromptActions">
            {promptOnly && onPrevious ? <button type="button" className="secondaryButton lightboxMiniNav" onClick={onPrevious} aria-label={t('canvas.previousResult', '上一张')} title={t('canvas.previousResult', '上一张')}><ChevronLeft size={15} /></button> : null}
            {promptOnly && onNext ? <button type="button" className="secondaryButton lightboxMiniNav" onClick={onNext} aria-label={t('canvas.nextResult', '下一张')} title={t('canvas.nextResult', '下一张')}><ChevronRight size={15} /></button> : null}
            {onToggleFavorite ? <button type="button" className={`secondaryButton lightboxFavButton ${favorite ? 'isFavorited' : ''}`} onClick={onToggleFavorite} aria-pressed={favorite} aria-label={favorite ? t('lightbox.unfavorite', '取消收藏') : t('lightbox.favorite', '收藏灵感')} title={favorite ? t('lightbox.unfavorite', '取消收藏') : t('lightbox.favorite', '收藏灵感')}><Star size={14} /></button> : null}
            {effectivePrompt ? <CopyTextButton text={effectivePrompt} t={t} /> : null}
            {onUse ? <button type="button" className="primaryAction lightboxUseButton" onClick={() => onUse(effectivePrompt)}><Check size={14} />{t('gallery.useTemplate', '使用')}</button> : null}
          </div>
        </div>
        <div className="lightboxMetaChips">{[...new Set(meta)].map((item) => <span key={item}>{item}</span>)}</div>
        {showPromptLoading ? <p className="promptLoadingHint" role="status">{t('lightbox.loadingPrompt', '正在加载完整提示词...')}</p> : null}
        {templateArgs.length ? (
          <div className="lightboxTemplateArgs">
            <div className="lightboxTemplateArgHead">
              <strong>{t('lightbox.templateArgsTitle', '模板参数替换 ({count})', { count: templateArgs.length })}</strong>
              <div>
                <button type="button" onClick={() => setApplyArgs((value) => !value)}>{applyArgs ? t('lightbox.showRawTemplate', '查看原模板') : t('lightbox.applyTemplateArgs', '已填充参数')}</button>
                <button type="button" onClick={() => {
                  const reset = {};
                  templateArgs.forEach((arg) => { reset[arg.name] = arg.defaultValue || ''; });
                  setArgValues(reset);
                }}>{t('lightbox.templateArgsReset', '重置参数')}</button>
              </div>
            </div>
            <div className="lightboxTemplateArgList">
              {templateArgs.map((arg) => (
                <label className="lightboxTemplateArgRow" key={arg.name}>
                  <span>{arg.name}</span>
                  <input
                    type="text"
                    aria-label={arg.name}
                    value={argValues[arg.name] ?? ''}
                    placeholder={arg.defaultValue || arg.name}
                    onChange={(event) => {
                      setArgValues((current) => ({ ...current, [arg.name]: event.target.value }));
                      setApplyArgs(true);
                    }}
                  />
                </label>
              ))}
            </div>
          </div>
        ) : null}
        <PromptSectionList prompt={effectivePrompt} t={t} />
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
