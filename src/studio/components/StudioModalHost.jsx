import React from 'react';
import { StudioErrorBoundary } from './StudioErrorBoundary.jsx';

const Lightbox = React.lazy(() => import('./StudioLightbox.jsx').then((module) => ({
  default: module.Lightbox
})));
const VideoLightbox = React.lazy(() => import('./StudioLightbox.jsx').then((module) => ({
  default: module.VideoLightbox
})));

const AccountBillingDialog = React.lazy(() => import('./accountBillingDialog.jsx').then((module) => ({
  default: module.AccountBillingDialog
})));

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
const StudioAuthDialog = React.lazy(() => import('./StudioAuthDialog.jsx').then((module) => ({
  default: module.StudioAuthDialog
})));

export function StudioDeskOverlays({
  dialogState,
  paletteState,
  mediaPreviewState,
  confirmBundle,
  t
}) {
  const { regenerateDialogOpen, setRegenerateDialogOpen } = dialogState;
  const { commandPaletteOpen, setCommandPaletteOpen, paletteCommands } = paletteState;
  const {
    compareState, setCompareState, previewImage, setPreviewImage,
    previewVideo, setPreviewVideo, outputFormat, currentDownloadMeta, handleShareResult
  } = mediaPreviewState;
  const {
    generationConfirmOpen, generationConfirmTask, regenerateProps, generationConfirmProps
  } = confirmBundle;
  return (
    <>
      {regenerateDialogOpen ? (
        <StudioErrorBoundary scope="modal" t={t} onRetry={() => setRegenerateDialogOpen(false)}>
          <React.Suspense fallback={null}>
            <RegenerateDialog
              open={regenerateDialogOpen}
              onClose={() => setRegenerateDialogOpen(false)}
              t={t}
              {...regenerateProps}
            />
          </React.Suspense>
        </StudioErrorBoundary>
      ) : null}
      {generationConfirmOpen ? (
        <StudioErrorBoundary scope="modal" t={t}>
          <React.Suspense fallback={null}>
            <GenerationConfirmDialog
              open={generationConfirmOpen}
              prompt={generationConfirmTask?.prompt || ''}
              t={t}
              {...generationConfirmProps}
            />
          </React.Suspense>
        </StudioErrorBoundary>
      ) : null}
      {commandPaletteOpen ? (
        <StudioErrorBoundary scope="modal" t={t}>
          <React.Suspense fallback={null}>
            <CommandPalette
              open={commandPaletteOpen}
              onClose={() => setCommandPaletteOpen(false)}
              commands={paletteCommands}
              t={t}
            />
          </React.Suspense>
        </StudioErrorBoundary>
      ) : null}
      {compareState ? (
        <StudioErrorBoundary scope="modal" t={t}>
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
        </StudioErrorBoundary>
      ) : null}
      {previewImage?.url ? (
        <StudioErrorBoundary scope="modal" t={t} onRetry={() => setPreviewImage(null)}>
          <React.Suspense fallback={null}>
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
          </React.Suspense>
        </StudioErrorBoundary>
      ) : null}
      {(previewVideo?.url || previewVideo) ? (
        <StudioErrorBoundary scope="modal" t={t} onRetry={() => setPreviewVideo('')}>
          <React.Suspense fallback={null}>
            <VideoLightbox
              url={previewVideo?.url || previewVideo}
              index={previewVideo?.index || 0}
              downloadMeta={previewVideo?.downloadMeta || currentDownloadMeta}
              onShare={handleShareResult}
              t={t}
              onClose={() => setPreviewVideo('')}
            />
          </React.Suspense>
        </StudioErrorBoundary>
      ) : null}
    </>
  );
}

export function StudioAppModals({
  onboardingState,
  authDialogState,
  settingsState,
  billingState,
  communityState,
  language,
  t
}) {
  const {
    firstRunOpen, handleCloseFirstRun, handleFirstRunComplete,
    handleFirstRunTestConnection, platformCatalog, handleFirstRunPlatformSelection
  } = onboardingState;
  const {
    authDialogOpen, authDialogMode, authDialogReason,
    handleCloseAuthDialog, handleAuthDialogSuccess, handleUseOwnKeyFromAuth
  } = authDialogState || {};
  const { settingsOpen, setSettingsOpen, settingsIntent = 'library', setSettingsIntent, settingsProps } = settingsState;
  const { billingOpen, setBillingOpen, setProfile, client, profile, billingConfig } = billingState;
  const {
    inspirationUploadOpen, setInspirationUploadOpen,
    inspirationUploadDraft, setInspirationUploadDraft, handleCreateCommunityPrompt
  } = communityState;
  return (
    <>
      {firstRunOpen ? (
        <StudioErrorBoundary scope="modal" t={t}>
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
        </StudioErrorBoundary>
      ) : null}
      {settingsOpen ? (
        <StudioErrorBoundary scope="modal" t={t}>
          <React.Suspense fallback={null}>
            <SettingsPanel
              dialogState={{
                open: settingsOpen,
                initialView: settingsIntent,
                onClose: () => {
                  setSettingsOpen(false);
                  setSettingsIntent?.('library');
                },
                onOpenOnboarding: settingsProps.onOpenOnboarding
              }}
              gatewayAuthState={{
                isAuthenticated: settingsProps.isAuthenticated,
                onLogin: settingsProps.onLogin,
                apiKey: settingsProps.apiKey,
                keys: settingsProps.keys,
                onSelectKey: settingsProps.onSelectKey,
                providerSettings: settingsProps.providerSettings,
                onProviderChange: settingsProps.onProviderChange,
                platformCatalog,
                onSelectPlatformProvider: settingsProps.onSelectPlatformProvider,
                providerConnections: settingsProps.providerConnections,
                providerConnectionsEnabled: settingsProps.providerConnectionsEnabled,
                onBindProvider: settingsProps.onBindProvider,
                onDeleteProviderConnection: settingsProps.onDeleteProviderConnection,
                onTestProviderConnection: settingsProps.onTestProviderConnection
              }}
              profileLibraryState={{
                providerProfiles: settingsProps.providerProfiles,
                activeProviderProfileId: settingsProps.activeProviderProfileId,
                onSelectProvider: settingsProps.onSelectProvider,
                onSaveProvider: settingsProps.onSaveProvider,
                onDeleteProvider: settingsProps.onDeleteProvider
              }}
              assistantState={{
                assistantProviderProfileId: settingsProps.assistantProviderProfileId,
                assistantModel: settingsProps.assistantModel,
                onAssistantConfigChange: settingsProps.onAssistantConfigChange
              }}
              connectionSyncState={{
                modelOptions: settingsProps.modelOptions,
                modelsStatus: settingsProps.modelsStatus,
                modelSyncError: settingsProps.modelSyncError,
                onSyncModels: settingsProps.onSyncModels,
                onTestActiveConnection: settingsProps.onTestActiveConnection
              }}
              workspacePrefsState={{
                theme: settingsProps.theme,
                appearance: settingsProps.appearance,
                onAppearanceChange: settingsProps.onAppearanceChange,
                onAppearanceReset: settingsProps.onAppearanceReset,
                onThemeToggle: settingsProps.onThemeToggle,
                currentLanguage: settingsProps.currentLanguage,
                onLanguageToggle: settingsProps.onLanguageToggle,
                accountLabel: settingsProps.accountLabel,
                accountCredits: settingsProps.accountCredits,
                isAdmin: settingsProps.isAdmin,
                onLogout: settingsProps.onLogout,
                onOpenBilling: settingsProps.onOpenBilling,
                onOpenAdmin: settingsProps.onOpenAdmin
              }}
              t={t}
            />
          </React.Suspense>
        </StudioErrorBoundary>
      ) : null}
      {billingOpen ? (
        <StudioErrorBoundary scope="modal" t={t} onRetry={() => setBillingOpen(false)}>
          <React.Suspense fallback={null}>
            <AccountBillingDialog
              open
              onClose={() => setBillingOpen(false)}
              onRedeemed={(nextCredits) => setProfile((current) => ({ ...current, credits: nextCredits }))}
              client={client}
              credits={profile?.credits}
              recharge={billingConfig.recharge}
              t={t}
            />
          </React.Suspense>
        </StudioErrorBoundary>
      ) : null}
      {inspirationUploadOpen ? (
        <StudioErrorBoundary scope="modal" t={t}>
          <React.Suspense fallback={null}>
            <InspirationUploadDialog
              open={inspirationUploadOpen}
              initialValue={inspirationUploadDraft}
              onClose={() => { setInspirationUploadOpen(false); setInspirationUploadDraft(null); }}
              onSubmit={handleCreateCommunityPrompt}
              t={t}
            />
          </React.Suspense>
        </StudioErrorBoundary>
      ) : null}
      {authDialogOpen ? (
        <StudioErrorBoundary scope="modal" t={t} onRetry={handleCloseAuthDialog}>
          <React.Suspense fallback={null}>
            <StudioAuthDialog
              open={authDialogOpen}
              initialMode={authDialogMode}
              reason={authDialogReason}
              onClose={handleCloseAuthDialog}
              onSuccess={handleAuthDialogSuccess}
              onUseOwnKey={handleUseOwnKeyFromAuth}
              language={language}
              t={t}
            />
          </React.Suspense>
        </StudioErrorBoundary>
      ) : null}
    </>
  );
}
