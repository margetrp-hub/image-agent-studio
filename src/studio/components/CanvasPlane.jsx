import { ImageIcon, SlidersHorizontal, Video } from 'lucide-react';
import { CanvasConnection } from './canvasConnection.jsx';
import { CanvasNodeCard } from './canvasNodeCard.jsx';
import { CanvasViewToolbar } from './canvasViewToolbar.jsx';
import { ProtectedStudioImage } from './media.jsx';
import { CANVAS_PLANE_HEIGHT, CANVAS_PLANE_WIDTH } from '../util/canvasConstants.js';
import { canvasLinkPreviewGeometry } from '../util/canvasGeometry.js';

export function CanvasPlane({
  viewportState,
  graphState,
  editorState,
  generationState,
  previewState,
  nodeActions,
  t
}) {
  const {
    canvasView, canvasPerformanceMode, visibleCanvasNodeIds, imageAspectOptions,
    setCanvasZoom, resetCanvasView, frameCanvasNodes
  } = viewportState;
  const {
    canvasNodes, selectedCanvasNode, selectedCanvasNodeId, renderedCanvasEdges,
    canvasLinkPreview, canvasLinkDraft, resolveCanvasEdgeLineageClass,
    childNodeIds, parentNodeIds, linkedNodeIds
  } = graphState;
  const {
    canvasEditorNodeId, canvasEditorPrompt, canvasEditorMode, setCanvasEditorPrompt,
    openCanvasEditor, closeCanvasEditor, changeCanvasEditorMode, generateFromCanvasEditor
  } = editorState;
  const {
    mode, status, outputFormat, currentDownloadMeta,
    generationActionClass, generationActionDisabled, generationActionLabel, openBottomParamShelf
  } = generationState;
  const {
    primaryVideoResult, workPreviewImage, workPreviewFallback, previewAlt, hasPrimaryResult, selectedCase
  } = previewState;
  const {
    startCanvasNodeDrag, startCanvasNodeResize, finishCanvasLink, startCanvasLink,
    handleCanvasNodeMediaClick, previewCanvasNode, handleShareResult,
    setCanvasNodeAsReference, copyCanvasNodePrompt, deleteCanvasNode, rerollCanvasNode
  } = nodeActions;
  return (
    <>
      <CanvasViewToolbar
        zoom={canvasView.zoom}
        hasNodes={Boolean(canvasNodes.length)}
        hasSelection={Boolean(selectedCanvasNode)}
        onZoom={setCanvasZoom}
        onReset={resetCanvasView}
        onFit={() => frameCanvasNodes(canvasNodes)}
        onFocus={() => frameCanvasNodes([selectedCanvasNode])}
        t={t}
      />
      <div
        className="canvasPlane"
        style={{
          width: CANVAS_PLANE_WIDTH,
          height: CANVAS_PLANE_HEIGHT,
          transform: `translate(calc(-50% + ${canvasView.x}px), calc(-50% + ${canvasView.y}px)) scale(${canvasView.zoom})`
        }}
      >
        {renderedCanvasEdges.length || canvasLinkPreview ? (
          <svg className={`canvasLinks ${selectedCanvasNodeId ? 'hasSelection' : ''} ${canvasLinkDraft ? 'isLinking' : ''} ${canvasPerformanceMode ? 'performanceMode' : ''}`} width={CANVAS_PLANE_WIDTH} height={CANVAS_PLANE_HEIGHT} viewBox={`0 0 ${CANVAS_PLANE_WIDTH} ${CANVAS_PLANE_HEIGHT}`} aria-hidden="true">
            <defs>
              <marker id="canvasLinkArrow" markerWidth="12" markerHeight="12" refX="10" refY="6" orient="auto" markerUnits="userSpaceOnUse">
                <path className="canvasLinkArrow" d="M 1 2 L 10 6 L 1 10 z" />
              </marker>
              <marker id="canvasLinkArrowActive" markerWidth="15" markerHeight="15" refX="12" refY="7.5" orient="auto" markerUnits="userSpaceOnUse">
                <path className="canvasLinkArrowActive" d="M 1 2 L 12 7.5 L 1 13 z" />
              </marker>
            </defs>
            {renderedCanvasEdges.map((edge) => <CanvasConnection key={edge.id} from={edge.from} to={edge.to} type={edge.type} lineageClass={resolveCanvasEdgeLineageClass(edge)} performanceMode={canvasPerformanceMode} />)}
            {canvasLinkPreview?.point ? (() => {
              const path = canvasLinkPreviewGeometry(canvasLinkPreview.from, canvasLinkPreview.point, CANVAS_PLANE_WIDTH, CANVAS_PLANE_HEIGHT);
              return <path className="canvasLinkPreview" d={path} />;
            })() : null}
          </svg>
        ) : null}
        {canvasNodes.length ? canvasNodes.map((node) => (
          <CanvasNodeCard
            key={node.id}
            node={node}
            outputFormat={outputFormat}
            currentDownloadMeta={currentDownloadMeta}
            visibleCanvasNodeIds={visibleCanvasNodeIds}
            canvasZoom={canvasView.zoom}
            canvasPerformanceMode={canvasPerformanceMode}
            selectedCanvasNodeId={selectedCanvasNodeId}
            childNodeIds={childNodeIds}
            parentNodeIds={parentNodeIds}
            linkedNodeIds={linkedNodeIds}
            canvasLinkDraft={canvasLinkDraft}
            canvasEditorNodeId={canvasEditorNodeId}
            canvasEditorPrompt={canvasEditorPrompt}
            canvasEditorMode={canvasEditorMode}
            status={status}
            generationActionClass={generationActionClass}
            generationActionDisabled={generationActionDisabled}
            generationActionLabel={generationActionLabel}
            t={t}
            onStartNodeDrag={startCanvasNodeDrag}
            onStartNodeResize={startCanvasNodeResize}
            onFinishCanvasLink={finishCanvasLink}
            onStartCanvasLink={startCanvasLink}
            onMediaClick={handleCanvasNodeMediaClick}
            onOpenEditor={openCanvasEditor}
            onCloseEditor={closeCanvasEditor}
            onEditorPromptChange={setCanvasEditorPrompt}
            onEditorModeChange={changeCanvasEditorMode}
            onPreview={previewCanvasNode}
            onShare={handleShareResult}
            onSetAsReference={setCanvasNodeAsReference}
            onCopyPrompt={copyCanvasNodePrompt}
            onDelete={deleteCanvasNode}
            onGenerateFromEditor={generateFromCanvasEditor}
            onReroll={rerollCanvasNode}
            imageAspectOptions={imageAspectOptions}
          />
        )) : primaryVideoResult ? (
          <div className="canvasNode emptyCanvasNode previewFallbackNode">
            <Video size={28} />
            <strong>{t('canvas.videoResult', '视频结果')}</strong>
            <span>{t('canvas.nextNodeHint', '下一次生成会在画布里形成节点关系。')}</span>
          </div>
        ) : mode === 'video' ? (
          <div className="canvasNode emptyCanvasNode videoDraftNode">
            <Video size={30} />
            <strong>{t('canvas.videoDraftTitle', '视频创作初稿')}</strong>
            <span>{t('canvas.videoDraftHint', '输入分镜或画面描述，配置时长、比例和参考图；生成前会先确认模型与接口。')}</span>
            <button type="button" onClick={openBottomParamShelf}>
              <SlidersHorizontal size={14} />
              {t('canvas.videoDraftParams', '检查视频参数')}
            </button>
          </div>
        ) : workPreviewImage ? (
          <div className="canvasNode sourceNode previewFallbackNode">
            <ProtectedStudioImage
              src={workPreviewImage}
              fallbackSrc={workPreviewFallback}
              alt={previewAlt}
            />
            <span className="canvasNodeLabel">{hasPrimaryResult ? '#1' : selectedCase?.title || t('canvas.sourceImage', '参考画面')}</span>
          </div>
        ) : (
          <div className="canvasNode emptyCanvasNode">
            <ImageIcon size={28} />
            <strong>{t('canvas.title', '画布')}</strong>
            <span>{t('canvas.empty', '在底部输入想法并生成，第一张会成为 #1；选中任意图片后，再补充要求即可继续延伸。')}</span>
          </div>
        )}
      </div>
    </>
  );
}
