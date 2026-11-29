import React from 'react';
import { Lightbox, VideoLightbox } from './resultDisplay.jsx';
import { AccountBillingDialog } from './accountBillingDialog.jsx';

const RegenerateDialog = React.lazy(() => import('./regenerateDialog.jsx').then((module) => ({
  default: module.RegenerateDialog
})));
const GenerationConfirmDialog = React.lazy(() => import('./generationConfirmDialog.jsx').then((module) => ({
  default: module.GenerationConfirmDialog
})));
const CommandPalette = React.lazy(() => import('./commandPalette.jsx').then((module) => ({
  default: module.CommandPalette
})));
const CompareOverlay = React.lazy(() => import('./compareOverlay.jsx').then((module) => ({
  default: module.CompareOverlay
})));
const SettingsPanel = React.lazy(() => import('./settingsPanel.jsx').then((module) => ({
  default: module.SettingsPanel
})));
const FirstRunGuide = React.lazy(() => import('./firstRunGuide.jsx').then((module) => ({
  default: module.FirstRunGuide
})));
const InspirationUploadDialog = React.lazy(() => import('./inspirationUploadDialog.jsx').then((module) => ({
  default: module.InspirationUploadDialog
})));

export function StudioDeskOverlays({
  regenerateDialogOpen,
  setRegenerateDialogOpen,
  generationConfirmOpen,
  generationConfirmTask,
  commandPaletteOpen,
  setCommandPaletteOpen,
  paletteCommands,
  compareState,
  setCompareState,
  previewImage,
  setPreviewImage,
  previewVideo,
  setPreviewVideo,
  outputFormat,
  currentDownloadMeta,
  handleShareResult,
  t,
  regenerateProps,
  generationConfirmProps
}) {
  return (
    <>
      {regenerateDialogOpen ? (
        <React.Suspense fallback={null}>
          <RegenerateDialog
            open={regenerateDialogOpen}
            onClose={() => setRegenerateDialogOpen(false)}
            t={t}
            {...regenerateProps}
          />
        </React.Suspense>
      ) : null}
      {generationConfirmOpen ? (
        <React.Suspense fallback={null}>
          <GenerationConfirmDialog
            open={generationConfirmOpen}
            prompt={generationConfirmTask?.prompt || ''}
            t={t}
            {...generationConfirmProps}
          />
        </React.Suspense>
      ) : null}
      {commandPaletteOpen ? (
        <React.Suspense fallback={null}>
          <CommandPalette
            open={commandPaletteOpen}
            onClose={() => setCommandPaletteOpen(false)}
            commands={paletteCommands}
            t={t}
          />
        </React.Suspense>
      ) : null}
      {compareState ? (
        <React.Suspense fallback={null}>
          <CompareOverlay
            open={Boolean(compareState)}
            beforeUrl={compareState.beforeUrl}
            afterUrl={compareState.afterUrl}
            beforeLabel={compareState.beforeLabel}
            afterLabel={compareState.afterLabel}
            onClose={() => setCompareState(null)}
            t={t}
          />
        </React.Suspense>
      ) : null}
      <Lightbox
        url={previewImage?.url}
        fallbackSrc={previewImage?.fallbackSrc || ''}
        index={previewImage?.index || 0}
        outputFormat={outputFormat}
        downloadMeta={previewImage?.downloadMeta || currentDownloadMeta}
        t={t}
        onShare={handleShareResult}
        onClose={() => setPreviewImage(null)}
      />
      <VideoLightbox
        url={previewVideo?.url || previewVideo}
        index={previewVideo?.index || 0}
        downloadMeta={previewVideo?.downloadMeta || currentDownloadMeta}
        onShare={handleShareResult}
        t={t}
        onClose={() => setPreviewVideo('')}
      />
    </>
  );
}

export function StudioAppModals({
  firstRunOpen,
  handleCloseFirstRun,
  handleFirstRunComplete,
  handleFirstRunTestConnection,
  platformCatalog,
  handleFirstRunPlatformSelection,
  settingsOpen,
  setSettingsOpen,
  settingsProps,
  billingOpen,
  setBillingOpen,
  setProfile,
  client,
  profile,
  billingConfig,
  inspirationUploadOpen,
  setInspirationUploadOpen,
  inspirationUploadDraft,
  setInspirationUploadDraft,
  handleCreateCommunityPrompt,
  t
}) {
  return (
    <>
      {firstRunOpen ? (
        <React.Suspense fallback={null}>
          <FirstRunGuide
            open
            onClose={handleCloseFirstRun}
            onComplete={handleFirstRunComplete}
            onTestConnection={handleFirstRunTestConnection}
            platformCatalog={platformCatalog}
            onSelectPlatform={handleFirstRunPlatformSelection}
            t={t}
          />
        </React.Suspense>
      ) : null}
      {settingsOpen ? (
        <React.Suspense fallback={null}>
          <SettingsPanel
            open={settingsOpen}
            onClose={() => setSettingsOpen(false)}
            platformCatalog={platformCatalog}
            t={t}
            {...settingsProps}
          />
        </React.Suspense>
      ) : null}
      {billingOpen ? (
        <AccountBillingDialog
          open
          onClose={() => setBillingOpen(false)}
          onRedeemed={(nextCredits) => setProfile((current) => ({ ...current, credits: nextCredits }))}
          client={client}
          credits={profile?.credits}
          recharge={billingConfig.recharge}
          t={t}
        />
      ) : null}
      {inspirationUploadOpen ? (
        <React.Suspense fallback={null}>
          <InspirationUploadDialog
            open={inspirationUploadOpen}
            initialValue={inspirationUploadDraft}
            onClose={() => { setInspirationUploadOpen(false); setInspirationUploadDraft(null); }}
            onSubmit={handleCreateCommunityPrompt}
            t={t}
          />
        </React.Suspense>
      ) : null}
    </>
  );
}
