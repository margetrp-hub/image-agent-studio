export const CREATION_DESK_PROP_GROUPS = Object.freeze([
  'sessionState',
  'libraryState',
  'providerState',
  'onboardingState',
  'deskActions'
]);

/**
 * Packs the 40 top-level CreationDesk dependencies into five orthogonal
 * domain-grouped objects so the workstation shell maintains a strict contract.
 */
export function buildCreationDeskProps({
  sessionState,
  libraryState,
  providerState,
  onboardingState,
  deskActions
}) {
  return {
    sessionState: {
      sessionId: sessionState.sessionId,
      activeWorkspace: sessionState.activeWorkspace,
      remoteSession: sessionState.remoteSession,
      remoteSessionReady: Boolean(sessionState.remoteSessionReady),
      persistenceKey: sessionState.persistenceKey,
      sessionSnapshot: sessionState.sessionSnapshot,
      promptPresets: sessionState.promptPresets,
      focusSignal: sessionState.focusSignal ?? 0,
      language: sessionState.language ?? 'zh-CN',
      t: sessionState.t
    },
    libraryState: {
      selectedCase: libraryState.selectedCase ?? null,
      selectedHistory: libraryState.selectedHistory ?? null,
      appendTemplateRequest: libraryState.appendTemplateRequest ?? null
    },
    providerState: {
      apiKey: providerState.apiKey ?? '',
      client: providerState.client,
      assistantClient: providerState.assistantClient,
      assistantProviderSettings: providerState.assistantProviderSettings,
      providerSettings: providerState.providerSettings,
      providerProfiles: providerState.providerProfiles ?? [],
      activeProviderProfileId: providerState.activeProviderProfileId ?? '',
      modelOptions: providerState.modelOptions,
      modelsStatus: providerState.modelsStatus,
      usageSummary: providerState.usageSummary ?? null,
      isAuthenticated: Boolean(providerState.isAuthenticated),
      canClientGenerationFallback: Boolean(providerState.canClientGenerationFallback)
    },
    onboardingState: {
      firstRunRequest: onboardingState.firstRunRequest ?? null
    },
    deskActions: {
      onResolveCase: deskActions.onResolveCase,
      onProviderChange: deskActions.onProviderChange,
      onSelectProvider: deskActions.onSelectProvider,
      onRequireLogin: deskActions.onRequireLogin,
      onOpenSettings: deskActions.onOpenSettings,
      onOpenMissingConnection: deskActions.onOpenMissingConnection,
      onProfileRefresh: deskActions.onProfileRefresh,
      onHistoryAdd: deskActions.onHistoryAdd,
      onSessionSnapshot: deskActions.onSessionSnapshot,
      onAppendTemplateConsumed: deskActions.onAppendTemplateConsumed,
      onOpenWorkspace: deskActions.onOpenWorkspace,
      onFirstRunRequestConsumed: deskActions.onFirstRunRequestConsumed,
      onShareResult: deskActions.onShareResult,
      onOpenMobileRail: deskActions.onOpenMobileRail
    }
  };
}

/**
 * Unpacks grouped CreationDesk domain objects into the flat dependency map
 * consumed by internal desk hooks (while staying tolerant of legacy callers).
 */
export function unpackCreationDeskProps(input = {}) {
  const sessionState = input.sessionState || {};
  const libraryState = input.libraryState || {};
  const providerState = input.providerState || {};
  const onboardingState = input.onboardingState || {};
  const deskActions = input.deskActions || {};
  return {
    ...input,
    ...sessionState,
    ...libraryState,
    ...providerState,
    ...onboardingState,
    ...deskActions,
    focusSignal: sessionState.focusSignal ?? input.focusSignal ?? 0,
    canClientGenerationFallback: providerState.canClientGenerationFallback ?? input.canClientGenerationFallback ?? false,
    language: sessionState.language ?? input.language ?? 'zh-CN'
  };
}
