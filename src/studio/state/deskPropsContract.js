export const CREATION_DESK_PROP_GROUPS = Object.freeze([
  'sessionState',
  'libraryState',
  'providerState',
  'onboardingState',
  'deskActions'
]);

export const GALLERY_WORKSPACE_PROP_GROUPS = Object.freeze([
  'viewState',
  'catalogState',
  'historyState',
  'galleryActions'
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
      theme: sessionState.theme ?? 'dark',
      appearance: sessionState.appearance ?? null,
      language: sessionState.language ?? 'zh-CN',
      currentLanguage: sessionState.currentLanguage ?? null,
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
      assistantRoute: providerState.assistantRoute ?? null,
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
      onSyncModels: deskActions.onSyncModels,
      onOpenMissingConnection: deskActions.onOpenMissingConnection,
      onProfileRefresh: deskActions.onProfileRefresh,
      onHistoryAdd: deskActions.onHistoryAdd,
      onSessionSnapshot: deskActions.onSessionSnapshot,
      onAppendTemplateConsumed: deskActions.onAppendTemplateConsumed,
      onOpenWorkspace: deskActions.onOpenWorkspace,
      onFirstRunRequestConsumed: deskActions.onFirstRunRequestConsumed,
      onShareResult: deskActions.onShareResult,
      onOpenMobileRail: deskActions.onOpenMobileRail,
      onAppearanceChange: deskActions.onAppearanceChange,
      onAppearanceReset: deskActions.onAppearanceReset,
      onThemeToggle: deskActions.onThemeToggle,
      onLanguageToggle: deskActions.onLanguageToggle,
      onOpenFirstRun: deskActions.onOpenFirstRun,
      onAssistantConfigChange: deskActions.onAssistantConfigChange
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
    theme: sessionState.theme ?? input.theme ?? 'dark',
    appearance: sessionState.appearance ?? input.appearance ?? null,
    canClientGenerationFallback: providerState.canClientGenerationFallback ?? input.canClientGenerationFallback ?? false,
    language: sessionState.language ?? input.language ?? 'zh-CN'
  };
}

/**
 * Packs the 33 top-level GalleryWorkspacePanel dependencies into four orthogonal
 * domain-grouped objects plus translator `t`, eliminating flat spread leakage.
 */
export function buildGalleryWorkspaceProps({
  viewState,
  catalogState,
  historyState,
  galleryActions,
  t
}) {
  return {
    viewState: {
      type: viewState.type,
      query: viewState.query ?? '',
      category: viewState.category ?? 'all',
      showFavoritesOnly: Boolean(viewState.showFavoritesOnly),
      loading: Boolean(viewState.loading),
      theme: viewState.theme ?? 'light',
      appearance: viewState.appearance ?? null,
      currentLanguage: viewState.currentLanguage ?? null
    },
    catalogState: {
      cases: catalogState.cases ?? [],
      categoryGroups: catalogState.categoryGroups ?? [],
      selected: catalogState.selected ?? null,
      totalCaseCount: catalogState.totalCaseCount ?? 0,
      videoInspirations: catalogState.videoInspirations ?? [],
      favoriteTemplates: catalogState.favoriteTemplates ?? [],
      licenseNotice: catalogState.licenseNotice ?? null
    },
    historyState: {
      historyItems: historyState.historyItems ?? [],
      historyStatus: historyState.historyStatus ?? 'idle',
      historyHasMore: Boolean(historyState.historyHasMore),
      historyLoadingMore: Boolean(historyState.historyLoadingMore),
      selectedHistoryId: historyState.selectedHistoryId ?? ''
    },
    galleryActions: {
      onSelect: galleryActions.onSelect,
      setQuery: galleryActions.setQuery,
      setCategory: galleryActions.setCategory,
      onSelectHistory: galleryActions.onSelectHistory,
      onDeleteHistory: galleryActions.onDeleteHistory,
      onClearHistory: galleryActions.onClearHistory,
      onLoadMoreHistory: galleryActions.onLoadMoreHistory,
      onToggleFavoritesOnly: galleryActions.onToggleFavoritesOnly,
      onToggleTemplateFavorite: galleryActions.onToggleTemplateFavorite,
      onReactTemplate: galleryActions.onReactTemplate,
      onResolveCase: galleryActions.onResolveCase,
      onAppendTemplate: galleryActions.onAppendTemplate,
      onOpenUpload: galleryActions.onOpenUpload,
      onShareResult: galleryActions.onShareResult,
      onOpenWorkspace: galleryActions.onOpenWorkspace,
      onCloseHistoryDetail: galleryActions.onCloseHistoryDetail,
      onOpenMobileRail: galleryActions.onOpenMobileRail,
      onAppearanceChange: galleryActions.onAppearanceChange,
      onAppearanceReset: galleryActions.onAppearanceReset,
      onThemeToggle: galleryActions.onThemeToggle,
      onLanguageToggle: galleryActions.onLanguageToggle,
      onOpenFirstRun: galleryActions.onOpenFirstRun
    },
    t
  };
}

export function unpackGalleryWorkspaceProps(input = {}) {
  const viewState = input.viewState || {};
  const catalogState = input.catalogState || {};
  const historyState = input.historyState || {};
  const galleryActions = input.galleryActions || {};
  return {
    ...input,
    ...viewState,
    ...catalogState,
    ...historyState,
    ...galleryActions,
    t: input.t || ((key, fallback) => fallback || key)
  };
}

