import { buildCanvasContinuationPlan } from '../generation/promptComposition.js';
import { normalizeAspect, sizeFromAspect } from '../util/imageOptions.js';
import { createReferenceItem } from '../util/reference.js';
import { imageUrlToFile } from '../util/studioHelpers.js';
import { pushStudioToast } from '../util/toastBus.js';

/**
 * Encapsulates canvas node editing, continuation, reroll, reference-reuse,
 * and deletion actions for CreationDesk.
 */
export function useCanvasNodeActions({
  selectedCanvasNode,
  selectedCanvasNodeId,
  canvasEditorNodeId,
  canvasEditorMode,
  canvasEditorPrompt,
  aspect,
  customSize,
  maskEditorRef,
  setSelectedCanvasNodeId,
  setCanvasEditorNodeId,
  setCanvasEditorMode,
  setCanvasEditorPrompt,
  setCanvasNodes,
  setCanvasCustomLinks,
  setCanvasLinkDraft,
  setReferenceItems,
  setMode,
  setPrompt,
  setAspect,
  setCustomSize,
  setPendingCanvasGenerate,
  setPendingCanvasReroll,
  setPreviewImage,
  setPreviewVideo,
  setStatus,
  setMessage,
  updateLayoutSections,
  t
}) {
  async function selectedCanvasReferenceFiles(node = selectedCanvasNode) {
    if (!node || node.kind === 'video' || !node.url) return [];
    try {
      const file = await imageUrlToFile(node.url, `canvas-${node.canvasIndex || 1}.png`);
      return [file];
    } catch {
      throw new Error(t(
        'statusMessages.canvasReferenceUnreadable',
        '选中的画布图片无法作为参考图读取，请重新选择图片节点或从历史图库里打开。'
      ));
    }
  }

  async function copyCanvasNodePrompt(node) {
    const text = node?.prompt?.trim();
    if (!text) return;
    await navigator.clipboard.writeText(text);
    const copiedMsg = t('statusMessages.nodePromptCopied', '#{index} 的提示词已复制。', { index: node.canvasIndex || '' });
    setStatus('success');
    setMessage(copiedMsg);
    pushStudioToast({ title: copiedMsg, variant: 'success', durationMs: 2400 });
    window.setTimeout(() => setStatus('idle'), 1200);
  }

  async function setCanvasNodeAsReference(node) {
    if (!node || node.kind === 'video' || !node.url) return;
    try {
      const file = await imageUrlToFile(node.url, `canvas-${node.canvasIndex || 1}.png`);
      setReferenceItems([createReferenceItem(file, 'identity')]);
      setSelectedCanvasNodeId(node.id);
      setMode('edit');
      updateLayoutSections({ references: true, bottomComposer: true });
      const refMsg = t('statusMessages.nodeReferenceSet', '#{index} 已设为本轮参考图。', { index: node.canvasIndex || '' });
      setStatus('success');
      setMessage(refMsg);
      pushStudioToast({ title: refMsg, variant: 'success', durationMs: 2600 });
      window.setTimeout(() => setStatus('idle'), 1200);
    } catch (error) {
      setStatus('error');
      setMessage(error?.message || t('statusMessages.nodeReferenceFailed', '这张图暂时无法设为参考图。'));
    }
  }

  function previewCanvasNode(node) {
    if (!node?.url) return;
    if (node.kind === 'video') {
      setPreviewVideo({
        url: node.url,
        index: Math.max(0, (node.canvasIndex || 1) - 1),
        downloadMeta: node.downloadMeta || null
      });
      return;
    }
    setPreviewImage({
      url: node.url,
      index: Math.max(0, (node.canvasIndex || 1) - 1),
      downloadMeta: node.downloadMeta || null
    });
  }

  function deleteCanvasNode(node) {
    if (!node?.id) return;
    const deletedIds = new Set([node.id]);
    let prevNodesSnapshot = null;
    let prevLinksSnapshot = null;
    const prevSelectedId = selectedCanvasNodeId;
    setCanvasNodes((current) => {
      prevNodesSnapshot = current;
      let changed = true;
      while (changed) {
        changed = false;
        for (const item of current) {
          if (!deletedIds.has(item.id) && deletedIds.has(item.parentId)) {
            deletedIds.add(item.id);
            changed = true;
          }
        }
      }
      return current.filter((item) => !deletedIds.has(item.id));
    });
    setCanvasCustomLinks((current) => {
      prevLinksSnapshot = current;
      return current.filter((link) => !deletedIds.has(link.fromId) && !deletedIds.has(link.toId));
    });
    setCanvasLinkDraft((current) => (current && deletedIds.has(current.fromId) ? null : current));
    if (deletedIds.has(selectedCanvasNodeId)) setSelectedCanvasNodeId('');
    if (deletedIds.has(canvasEditorNodeId)) closeCanvasEditor();
    const delMsg = t('statusMessages.nodeDeleted', '#{index} 已从当前画布移除。', { index: node.canvasIndex || '' });
    setStatus('success');
    setMessage(delMsg);
    pushStudioToast({
      title: delMsg,
      variant: 'info',
      durationMs: 5200,
      action: {
        label: t('toast.undo', '撤销'),
        onClick: () => {
          if (prevNodesSnapshot) setCanvasNodes(prevNodesSnapshot);
          if (prevLinksSnapshot) setCanvasCustomLinks(prevLinksSnapshot);
          if (prevSelectedId) setSelectedCanvasNodeId(prevSelectedId);
          const restored = t('toast.restored', '已撤销刚才的操作');
          setStatus('success');
          setMessage(restored);
        }
      }
    });
    window.setTimeout(() => setStatus('idle'), 1200);
  }

  function openCanvasEditor(node, nextMode = 'image') {
    if (!node) return;
    setSelectedCanvasNodeId(node.id);
    setCanvasEditorNodeId(node.id);
    setCanvasEditorMode(nextMode);
    setCanvasEditorPrompt('');
    setMode(nextMode);
    updateLayoutSections({
      bottomComposer: false,
      references: nextMode === 'mask'
    });
    setStatus('idle');
    setMessage('');
  }

  function closeCanvasEditor() {
    setCanvasEditorNodeId('');
    setCanvasEditorPrompt('');
  }

  function generateFromCanvasEditor(node, modeOverride = canvasEditorMode) {
    if (!node) return;
    const nextPrompt = canvasEditorPrompt.trim();
    const normalizedMode = modeOverride === 'video' ? 'video' : modeOverride === 'mask' ? 'mask' : modeOverride === 'edit' ? 'edit' : 'image';
    const continuationPlan = normalizedMode === 'image' || normalizedMode === 'video'
      ? buildCanvasContinuationPlan(node, nextPrompt, { mode: normalizedMode })
      : null;
    const generationPrompt = continuationPlan
      ? continuationPlan.generationPrompt
      : nextPrompt;
    setSelectedCanvasNodeId(node.id);
    setMode(normalizedMode);
    if (normalizedMode === 'mask') {
      updateLayoutSections({ references: true, bottomComposer: false });
      setPrompt(generationPrompt);
      if (!maskEditorRef.current?.exportMask?.()) {
        setStatus('idle');
        setMessage(t('statusMessages.maskPaintRequired', '先在 Mask 面板涂抹需要重绘的区域，再回到这张图点生成。'));
        return;
      }
    }
    setPrompt(generationPrompt);
    setPendingCanvasGenerate({
      nodeId: node.id,
      mode: normalizedMode,
      prompt: generationPrompt,
      rawPrompt: nextPrompt,
      workflow: continuationPlan?.workflow || null,
      referenceItems: [],
      referencesOpen: normalizedMode !== 'image',
      selectedCanvasNodeSnapshot: { ...node },
      requestId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    });
  }

  function rerollCanvasNode(node, { aspect: nextAspect } = {}) {
    if (!node || node.kind === 'video') return;
    const plan = buildCanvasContinuationPlan(node, '', { mode: 'image' });
    const generationPrompt = plan.generationPrompt || node.generationPrompt || node.prompt || '';
    if (!generationPrompt) {
      setStatus('error');
      setMessage(t('statusMessages.rerollNoPrompt', '这张图没有可复用的提示词，无法重出。'));
      window.setTimeout(() => setStatus('idle'), 1600);
      return;
    }
    const resolvedAspect = nextAspect
      ? normalizeAspect(nextAspect, sizeFromAspect(nextAspect, customSize))
      : aspect;
    const resolvedSize = sizeFromAspect(resolvedAspect, customSize);
    closeCanvasEditor();
    setSelectedCanvasNodeId(node.id);
    setMode('image');
    if (nextAspect && resolvedAspect !== 'custom') {
      setAspect(resolvedAspect);
      setCustomSize(resolvedSize);
    }
    setPrompt(generationPrompt);
    setPendingCanvasReroll({
      nodeId: node.id,
      prompt: generationPrompt,
      rawPrompt: '',
      workflow: plan.workflow || node.workflow || null,
      aspect: resolvedAspect,
      size: resolvedSize,
      selectedCanvasNodeSnapshot: { ...node },
      requestId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    });
  }

  function generateMaskFromPanel() {
    if (!selectedCanvasNode) {
      setStatus('error');
      setMessage(t('statusMessages.maskSelectNode', '请先选中一张画布图片，再用 Mask 继续生成。'));
      return;
    }
    setCanvasEditorMode('mask');
    setCanvasEditorNodeId(selectedCanvasNode.id);
    generateFromCanvasEditor(selectedCanvasNode, 'mask');
  }

  function changeCanvasEditorMode(nextMode) {
    setCanvasEditorMode(nextMode);
    setMode(nextMode);
    updateLayoutSections({
      references: nextMode === 'mask',
      bottomComposer: false
    });
    setStatus('idle');
    setMessage('');
  }

  function selectCanvasNode(node) {
    setSelectedCanvasNodeId(node.id);
    setCanvasEditorNodeId(node.id);
    setCanvasEditorMode('image');
    setCanvasEditorPrompt('');
    const nextPrompt = node.prompt
      ? t('statusMessages.continueNodePrefix', '继续优化 #{index}：', { index: node.canvasIndex || '' })
      : '';
    setPrompt(nextPrompt);
    updateLayoutSections({ bottomComposer: true });
    setMode((current) => (current === 'video' ? 'video' : 'image'));
    setStatus('idle');
    setMessage('');
  }

  return {
    selectedCanvasReferenceFiles,
    copyCanvasNodePrompt,
    setCanvasNodeAsReference,
    previewCanvasNode,
    deleteCanvasNode,
    openCanvasEditor,
    closeCanvasEditor,
    generateFromCanvasEditor,
    rerollCanvasNode,
    generateMaskFromPanel,
    changeCanvasEditorMode,
    selectCanvasNode
  };
}
