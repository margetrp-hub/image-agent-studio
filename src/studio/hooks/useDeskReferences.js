import { useEffect } from 'react';
import { IMAGE_REFERENCE_LIMIT, createReferenceItem, filePreviewUrl, supportedReferenceFiles } from '../util/reference.js';
import { extractPngMetadata } from '../util/pngMetadata.js';
import { normalizeAspect, normalizeQuality, normalizeResolutionTier, normalizeSize } from '../util/imageOptions.js';
import { pushStudioToast } from '../util/toastBus.js';

export function useDeskReferences({
  mode,
  setMode,
  customSize,
  setAspect,
  setCustomSize,
  setQuality,
  setResolutionTier,
  setPrompt,
  setStatus,
  setMessage,
  imageAspectOptions,
  referenceItems,
  setReferenceItems,
  setReferencePreviews,
  videoReferenceFiles,
  setVideoReferenceFiles,
  setVideoReferencePreviews,
  maskExportUrl,
  setMaskExportUrl,
  detectedPngMeta,
  setDetectedPngMeta,
  t
}) {
  useEffect(() => {
    const previews = referenceItems.map((item) => filePreviewUrl(item.file));
    setReferencePreviews(previews);
    return () => previews.forEach((url) => URL.revokeObjectURL(url));
  }, [referenceItems]);

  useEffect(() => () => {
    if (maskExportUrl) URL.revokeObjectURL(maskExportUrl);
  }, [maskExportUrl]);

  useEffect(() => {
    const previews = videoReferenceFiles.map(filePreviewUrl);
    setVideoReferencePreviews(previews);
    return () => previews.forEach((url) => URL.revokeObjectURL(url));
  }, [videoReferenceFiles]);

  function appendReferenceImages(files) {
    const nextFiles = supportedReferenceFiles(files, IMAGE_REFERENCE_LIMIT);
    if (!nextFiles.length) {
      setStatus('error');
      setMessage(t('statusMessages.referenceUnsupported', '只支持 PNG / JPG / WebP 参考图。'));
      return;
    }
    if (mode === 'image') setMode('edit');
    setReferenceItems((current) => [
      ...current,
      ...nextFiles.map((file, index) => createReferenceItem(file, current.length + index === 0 ? 'identity' : 'style'))
    ].slice(0, IMAGE_REFERENCE_LIMIT));
    setStatus('idle');
    setMessage('');
    const pngFile = nextFiles.find((file) => /\.png$/i.test(file?.name || '') || file?.type === 'image/png');
    if (pngFile?.arrayBuffer) {
      pngFile.arrayBuffer()
        .then((buffer) => extractPngMetadata(new Uint8Array(buffer)))
        .then((meta) => {
          if (meta && (meta.prompt || meta.model || meta.aspect || meta.size || meta.quality || meta.resolutionTier)) {
            setDetectedPngMeta({ fileName: pngFile.name, ...meta });
          }
        })
        .catch(() => {});
    }
  }

  function applyDetectedPngMeta() {
    if (!detectedPngMeta) return;
    if (detectedPngMeta.prompt) setPrompt(detectedPngMeta.prompt);
    if (detectedPngMeta.aspect) {
      const normalizedAspect = normalizeAspect(detectedPngMeta.aspect, customSize);
      setAspect(normalizedAspect);
      const matched = imageAspectOptions.find((item) => item.value === normalizedAspect);
      if (matched?.size) setCustomSize(matched.size);
    }
    if (detectedPngMeta.size) setCustomSize(normalizeSize(detectedPngMeta.size));
    if (detectedPngMeta.quality) setQuality(normalizeQuality(detectedPngMeta.quality));
    if (detectedPngMeta.resolutionTier) setResolutionTier(normalizeResolutionTier(detectedPngMeta.resolutionTier));
    setDetectedPngMeta(null);
    const appliedMsg = t('references.pngMetaApplied', '已导入图片内嵌的提示词与创作参数。');
    setStatus('success');
    setMessage(appliedMsg);
    pushStudioToast({ title: appliedMsg, variant: 'success', durationMs: 3000 });
  }

  function appendVideoReferenceImage(files) {
    const nextFiles = supportedReferenceFiles(files, 1);
    if (!nextFiles.length) {
      setStatus('error');
      setMessage(t('statusMessages.referenceUnsupported', '只支持 PNG / JPG / WebP 参考图。'));
      return;
    }
    setVideoReferenceFiles(nextFiles);
    setStatus('idle');
    setMessage('');
  }

  function referencePasteFiles(event) {
    const files = supportedReferenceFiles(event.clipboardData?.files, IMAGE_REFERENCE_LIMIT);
    if (!files.length) return;
    event.preventDefault();
    appendReferenceImages(files);
  }

  function videoReferencePasteFiles(event) {
    const files = supportedReferenceFiles(event.clipboardData?.files, 1);
    if (!files.length) return;
    event.preventDefault();
    appendVideoReferenceImage(files);
  }

  function removeReferenceImage(index) {
    setReferenceItems((current) => current.filter((_, itemIndex) => itemIndex !== index));
    if (referenceItems.length <= 1 && mode === 'edit') setMode('image');
  }

  function clearReferenceImages() {
    setReferenceItems([]);
    if (mode === 'edit') setMode('image');
    if (maskExportUrl) {
      URL.revokeObjectURL(maskExportUrl);
      setMaskExportUrl('');
    }
  }

  function handleMaskExportReady(url) {
    if (maskExportUrl) URL.revokeObjectURL(maskExportUrl);
    setMaskExportUrl(url);
    setStatus('success');
    setMessage(t('statusMessages.maskExported', 'Mask 已导出，可用于本次局部重绘。'));
    window.setTimeout(() => setStatus('idle'), 1400);
  }

  function moveReferenceImage(index, direction) {
    setReferenceItems((current) => {
      const nextIndex = index + direction;
      if (nextIndex < 0 || nextIndex >= current.length) return current;
      const next = [...current];
      [next[index], next[nextIndex]] = [next[nextIndex], next[index]];
      return next;
    });
  }

  function updateReferenceRole(index, role) {
    setReferenceItems((current) => current.map((item, itemIndex) => (
      itemIndex === index ? { ...item, role } : item
    )));
  }

  function removeVideoReferenceImage() {
    setVideoReferenceFiles([]);
  }

  useEffect(() => {
    function handleWindowPaste(event) {
      const target = event.target;
      if (target?.closest?.('textarea, input:not([type="file"]), [contenteditable="true"]')) return;
      if (mode === 'edit' || mode === 'mask') {
        const files = supportedReferenceFiles(event.clipboardData?.files, IMAGE_REFERENCE_LIMIT);
        if (!files.length) return;
        event.preventDefault();
        appendReferenceImages(files);
      }
      if (mode === 'video') {
        const files = supportedReferenceFiles(event.clipboardData?.files, 1);
        if (!files.length) return;
        event.preventDefault();
        appendVideoReferenceImage(files);
      }
    }
    window.addEventListener('paste', handleWindowPaste);
    return () => window.removeEventListener('paste', handleWindowPaste);
  }, [mode]);

  return {
    appendReferenceImages,
    applyDetectedPngMeta,
    appendVideoReferenceImage,
    referencePasteFiles,
    videoReferencePasteFiles,
    removeReferenceImage,
    clearReferenceImages,
    handleMaskExportReady,
    moveReferenceImage,
    updateReferenceRole,
    removeVideoReferenceImage
  };
}
