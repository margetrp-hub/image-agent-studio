import React from 'react';
import {
  ArrowDown,
  ArrowUp,
  Copy,
  Images,
  MessageSquareText,
  PanelLeftClose,
  Upload,
  X
} from 'lucide-react';
import { LazyImage } from './media.jsx';
import { Select } from '../../ui/index.js';
import { PromptSectionList } from './promptTools.jsx';
import { REFERENCE_ROLES } from '../util/studioHelpers.js';
import { formatFileSize } from '../util/formatters.js';
import { createReferenceItem, supportedReferenceFiles } from '../util/reference.js';

const MaskEditor = React.lazy(() => import('./maskEditor.jsx').then((module) => ({
  default: module.MaskEditor
})));

export const RightContextPanel = React.memo(function RightContextPanel({
  uiState,
  referenceState,
  promptState,
  providerState,
  resultState,
  t
}) {
  const { layoutSections, toggleLayoutSection, mode, setStatus, setMessage, status } = uiState;
  const {
    referenceFiles, videoReferenceFiles, referenceSideCount, referenceSideLimit,
    maskEditorRef, maskSourceFile, maskSourcePreview, setReferenceItems, maskExportUrl,
    setMaskExportUrl, clearReferenceImages, handleMaskExportReady, selectedCanvasNode,
    generateMaskFromPanel, videoDropActive, setVideoDropActive, appendVideoReferenceImage,
    videoReferencePasteFiles, videoReferencePreviews, referencePreviews,
    selectedLibraryReferenceThumb, selectedLibraryReferenceFull, selectedLibraryReferenceFallback,
    selectedLibraryReferenceTitle, selectedCase, referenceDropActive, setReferenceDropActive,
    appendReferenceImages, referencePasteFiles, referenceItems, updateReferenceRole,
    moveReferenceImage, removeReferenceImage, removeVideoReferenceImage
  } = referenceState;
  const {
    sidePromptText, sidePromptSource, prompt, copySidePrompt, promptSuggestion,
    replaceSuggestion, useSuggestionForGenerate
  } = promptState;
  const { videoModel, model } = providerState;
  const { setPreviewImage } = resultState;
  const collapsedCount = mode === 'video' ? videoReferenceFiles.length : referenceFiles.length;
  return (
    <aside className={`referenceSidePanel contextSidePanel ${layoutSections.references ? 'isOpen' : 'isCollapsed'} promptWorkspaceDocked`} aria-label={t('context.title', '创作上下文')}>
      {layoutSections.references ? (
        <>
          <div className="referenceSideHead">
            <div>
              <strong>{t('context.title', '创作上下文')}</strong>
              <span>{`${mode === 'mask' ? t('context.maskEdits', '蒙版与局部重绘') : referenceFiles.length || videoReferenceFiles.length ? t('references.selected', '已选择 {count} 张', { count: mode === 'video' ? videoReferenceFiles.length : referenceFiles.length }) : t('references.sideHint', '拖拽、粘贴或上传')} · ${sidePromptText ? sidePromptSource : t('context.promptEmpty', '空')}`}</span>
            </div>
            <button type="button" aria-expanded="true" onClick={() => toggleLayoutSection('references')} aria-label={t('context.collapse', '收起创作上下文')}>
              <PanelLeftClose size={15} />
            </button>
          </div>
          <div className="rightContextStack">
            <section className="rightContextSection referenceContextSection isActive">
              <div className="rightContextSectionHead">
                <span><Images size={15} />{t('references.title', '参考图')}</span>
                <em>{referenceSideCount}/{referenceSideLimit}</em>
              </div>
              <>
                {mode === 'mask' ? (
                  <div className="referenceSideBody maskReferenceSideBody">
                    <React.Suspense fallback={null}>
                      <MaskEditor
                        ref={maskEditorRef}
                        imageFile={maskSourceFile}
                        imagePreview={maskSourcePreview}
                        onUpload={(files) => {
                          const nextFile = supportedReferenceFiles(files, 1)[0];
                          if (!nextFile) {
                            setStatus('error');
                            setMessage(t('references.unsupportedFormat', '只支持 PNG / JPG / WebP 参考图。'));
                            return;
                          }
                          setReferenceItems([createReferenceItem(nextFile, 'identity')]);
                          if (maskExportUrl) {
                            URL.revokeObjectURL(maskExportUrl);
                            setMaskExportUrl('');
                          }
                          setStatus('idle');
                          setMessage('');
                        }}
                        onClearImage={clearReferenceImages}
                        onExportReady={handleMaskExportReady}
                        onError={(nextMessage) => {
                          setStatus('error');
                          setMessage(nextMessage);
                        }}
                        onGenerate={selectedCanvasNode ? generateMaskFromPanel : null}
                        generating={status === 'loading'}
                        t={t}
                      />
                    </React.Suspense>
                    {maskExportUrl ? (
                      <div className="maskExportPreview">
                        <img src={maskExportUrl} alt={t('references.exportedMask', '已导出 mask.png')} />
                        <span>{t('references.exportedMask', '已导出 mask.png')}</span>
                      </div>
                    ) : null}
                  </div>
                ) : mode === 'video' ? (
                  <div className={`referenceSideBody ${videoReferencePreviews.length ? 'hasReferenceItems' : ''}`}>
                    <label
                      className={`uploadDrop sideUploadDrop ${videoDropActive ? 'isDragging' : ''}`}
                      tabIndex={0}
                      onDragEnter={(event) => {
                        event.preventDefault();
                        setVideoDropActive(true);
                      }}
                      onDragOver={(event) => {
                        event.preventDefault();
                        setVideoDropActive(true);
                      }}
                      onDragLeave={() => setVideoDropActive(false)}
                      onDrop={(event) => {
                        event.preventDefault();
                        setVideoDropActive(false);
                        appendVideoReferenceImage(event.dataTransfer?.files);
                      }}
                      onPaste={videoReferencePasteFiles}
                    >
                      <Upload size={18} />
                      <span>{videoReferenceFiles.length ? t('references.replaceVideo', '更换 / 拖入更多') : t('references.optionalUpload', '拖拽 / 粘贴 / 上传参考图，可选')}</span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        onChange={(event) => {
                          appendVideoReferenceImage(event.target.files);
                          event.target.value = '';
                        }}
                      />
                    </label>
                    {videoReferencePreviews.length ? (
                      <div className="referenceThumbs sideReferenceThumbs videoReferenceThumbs">
                        {videoReferencePreviews.map((url, index) => (
                          <figure key={url}>
                            <button
                              type="button"
                              className="referencePreviewButton"
                              onClick={() => setPreviewImage({
                                url,
                                index,
                                downloadMeta: {
                                  mode: 'image',
                                  providerId: mode === 'video' ? videoModel : model,
                                  prompt: prompt.trim(),
                                  createdAt: new Date().toISOString()
                                }
                              })}
                              aria-label={t('references.preview', '查看参考图')}
                            >
                              <LazyImage src={url} alt={videoReferenceFiles[index]?.name || t('references.videoReference', '视频参考图')} />
                            </button>
                            <button type="button" onClick={removeVideoReferenceImage} aria-label={t('references.remove', '移除参考图')}>
                              <X size={13} />
                            </button>
                          </figure>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : (
                  <div className={`referenceSideBody ${referencePreviews.length ? 'hasReferenceItems' : ''} ${selectedLibraryReferenceThumb ? 'hasLibraryReference' : ''}`}>
                    {selectedLibraryReferenceThumb ? (
                      <figure className="libraryReferencePreview">
                        <button
                          type="button"
                          className="referencePreviewButton"
                          onClick={() => setPreviewImage({
                            url: selectedLibraryReferenceFull || selectedLibraryReferenceThumb,
                            fallbackSrc: selectedLibraryReferenceFallback,
                            index: 0,
                            downloadMeta: {
                              mode: 'library-reference',
                              providerId: model,
                              prompt: selectedCase?.prompt || selectedCase?.promptPreview || prompt.trim(),
                              createdAt: new Date().toISOString()
                            }
                          })}
                          aria-label={t('references.preview', '查看参考图')}
                        >
                          <LazyImage src={selectedLibraryReferenceThumb} alt={selectedCase?.imageAlt || selectedLibraryReferenceTitle} />
                        </button>
                        <figcaption>
                          <span>{t('references.libraryPreview', '灵感图')}</span>
                          <strong>{selectedLibraryReferenceTitle}</strong>
                        </figcaption>
                      </figure>
                    ) : null}
                    <label
                      className={`uploadDrop sideUploadDrop ${referenceDropActive ? 'isDragging' : ''}`}
                      tabIndex={0}
                      onDragEnter={(event) => {
                        event.preventDefault();
                        setReferenceDropActive(true);
                      }}
                      onDragOver={(event) => {
                        event.preventDefault();
                        setReferenceDropActive(true);
                      }}
                      onDragLeave={() => setReferenceDropActive(false)}
                      onDrop={(event) => {
                        event.preventDefault();
                        setReferenceDropActive(false);
                        appendReferenceImages(event.dataTransfer?.files);
                      }}
                      onPaste={referencePasteFiles}
                    >
                      <Upload size={18} />
                      <span>{referenceFiles.length ? t('references.addMore', '继续添加 / 拖入更多') : t('references.upload', '拖拽 / 粘贴 / 上传参考图')}</span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        multiple
                        onChange={(event) => {
                          appendReferenceImages(event.target.files);
                          event.target.value = '';
                        }}
                      />
                    </label>
                    {referencePreviews.length ? (
                      <div className="referenceThumbs sideReferenceThumbs">
                        {referencePreviews.map((url, index) => (
                          <figure key={url}>
                            <button
                              type="button"
                              className="referencePreviewButton"
                              onClick={() => setPreviewImage({
                                url,
                                index,
                                downloadMeta: {
                                  mode: 'reference',
                                  providerId: mode === 'video' ? videoModel : model,
                                  prompt: prompt.trim(),
                                  createdAt: new Date().toISOString()
                                }
                              })}
                              aria-label={t('references.preview', '查看参考图')}
                            >
                              <LazyImage src={url} alt={referenceItems[index]?.file?.name || t('references.referenceIndex', '参考 {index}', { index: index + 1 })} />
                            </button>
                            <figcaption>
                              <Select
                                value={referenceItems[index]?.role || 'identity'}
                                onChange={(event) => updateReferenceRole(index, event.target.value)}
                                aria-label={t('references.role', '参考图 {index} 角色', { index: index + 1 })}
                              >
                                {REFERENCE_ROLES.map((role) => (
                                  <option key={role.value} value={role.value}>{t(`references.roles.${role.value}`, role.label)}</option>
                                ))}
                              </Select>
                              <span>{index === 0 ? t('references.mainReference', '主参考') : t('references.referenceIndex', '参考 {index}', { index: index + 1 })}</span>
                            </figcaption>
                            <div className="referenceFileMeta">
                              <strong>{referenceItems[index]?.file?.name || t('references.referenceIndex', '参考 {index}', { index: index + 1 })}</strong>
                              <span>{formatFileSize(referenceItems[index]?.file?.size) || t('references.preview', '查看参考图')}</span>
                            </div>
                            <div className="referenceThumbActions">
                              <button type="button" onClick={() => moveReferenceImage(index, -1)} disabled={index === 0} aria-label={t('references.moveBefore', '前移参考图')}>
                                <ArrowUp size={13} />
                              </button>
                              <button type="button" onClick={() => moveReferenceImage(index, 1)} disabled={index === referencePreviews.length - 1} aria-label={t('references.moveAfter', '后移参考图')}>
                                <ArrowDown size={13} />
                              </button>
                              <button type="button" onClick={() => removeReferenceImage(index)} aria-label={t('references.remove', '移除参考图')}>
                                <X size={13} />
                              </button>
                            </div>
                          </figure>
                        ))}
                      </div>
                    ) : null}
                  </div>
                )}
              </>
            </section>
            <section className="rightContextSection promptContextSection isActive">
              <div className="rightContextSectionHead">
                <span><MessageSquareText size={15} />{t('context.prompt', '提示词')}</span>
                <em>{sidePromptText ? sidePromptSource : t('context.promptEmpty', '空')}</em>
              </div>
              <div className="rightPromptBody">
                {sidePromptText ? (
                  <>
                    <div className="rightPromptActions">
                      <button type="button" onClick={copySidePrompt}>
                        <Copy size={13} />
                        {t('composer.copy', '复制')}
                      </button>
                      {promptSuggestion ? (
                        <button type="button" onClick={replaceSuggestion}>{t('composer.putIntoInput', '放入输入框')}</button>
                      ) : null}
                      {promptSuggestion ? (
                        <button type="button" className="primary" onClick={useSuggestionForGenerate}>{t('suggestion.useThis', '用这版生成')}</button>
                      ) : null}
                    </div>
                    <PromptSectionList prompt={sidePromptText} t={t} />
                  </>
                ) : (
                  <div className="rightPromptEmpty">
                    <MessageSquareText size={24} />
                    <strong>{t('context.promptEmptyTitle', '还没有提示词')}</strong>
                    <span>{t('context.promptEmptyHint', '在底部对话框输入想法，或从灵感库选用后会显示在这里。')}</span>
                  </div>
                )}
              </div>
            </section>
          </div>
        </>
      ) : (
        <button
          type="button"
          className="referenceSideCollapsed"
          aria-expanded="false"
          aria-label={collapsedCount > 0 ? t('context.collapsedWithCount', '创作上下文（已选 {count} 张参考）', { count: collapsedCount }) : t('context.title', '创作上下文')}
          onClick={() => toggleLayoutSection('references')}
        >
          <Images size={17} />
          {collapsedCount > 0 ? <em className="referenceSideCollapsedBadge">{collapsedCount}</em> : null}
          <span>{t('context.title', '创作上下文')}</span>
        </button>
      )}
    </aside>
  );
});
