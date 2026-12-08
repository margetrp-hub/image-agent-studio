import React from 'react';
import { CanvasPlane } from './CanvasPlane.jsx';
import { StudioErrorBoundary } from './StudioErrorBoundary.jsx';

const CanvasComposerSection = React.lazy(() => import('./CanvasComposerSection.jsx').then((module) => ({
  default: module.CanvasComposerSection
})));

const WorkflowStoryboard = React.lazy(() => import('./workflowStoryboard.jsx').then((module) => ({
  default: module.WorkflowStoryboard
})));
const RightContextPanel = React.lazy(() => import('./RightContextPanel.jsx').then((module) => ({
  default: module.RightContextPanel
})));
const DeskParameterDrawer = React.lazy(() => import('./DeskParameterDrawer.jsx').then((module) => ({
  default: module.DeskParameterDrawer
})));

export function DeskCanvasStage({ workflowCanvasActive, canvasPlaneProps, storyboardProps, t }) {
  if (workflowCanvasActive) {
    return (
      <StudioErrorBoundary scope="panel" t={t}>
        <CanvasPlane
          viewportState={canvasPlaneProps.viewportState}
          graphState={canvasPlaneProps.graphState}
          editorState={canvasPlaneProps.editorState}
          generationState={canvasPlaneProps.generationState}
          previewState={canvasPlaneProps.previewState}
          nodeActions={canvasPlaneProps.nodeActions}
          t={t}
        />
      </StudioErrorBoundary>
    );
  }
  return (
    <StudioErrorBoundary scope="panel" t={t}>
      <React.Suspense
        fallback={(
          <div className="galleryRouteSkeleton workflowRouteSkeleton" aria-busy="true" aria-label={t('common.loading', '加载中')}>
            <div className="gallerySkeletonBar" />
            <div className="gallerySkeletonGrid"><span /><span /><span /></div>
          </div>
        )}
      >
        <WorkflowStoryboard {...storyboardProps} t={t} />
      </React.Suspense>
    </StudioErrorBoundary>
  );
}

export function DeskCanvasPanels({ rightContextProps, parameterDrawerProps, composerSectionProps, t }) {
  return (
    <>
      <StudioErrorBoundary scope="panel" t={t}>
        <React.Suspense fallback={null}>
          <RightContextPanel {...rightContextProps} t={t} />
        </React.Suspense>
      </StudioErrorBoundary>
      <StudioErrorBoundary scope="panel" t={t}>
        <React.Suspense fallback={null}>
          <DeskParameterDrawer {...parameterDrawerProps} t={t} />
        </React.Suspense>
      </StudioErrorBoundary>
      <StudioErrorBoundary scope="panel" t={t}>
        <React.Suspense fallback={null}>
          <CanvasComposerSection {...composerSectionProps} t={t} />
        </React.Suspense>
      </StudioErrorBoundary>
    </>
  );
}
