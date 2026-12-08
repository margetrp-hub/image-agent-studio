import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { getLoginUrl, loadSession, STUDIO_GATEWAY_PROXY, STUDIO_STANDALONE } from '../../aiGatewayClient';
import { createHistoryClient } from '../runtime/clients.js';
import {
  clearCurrentSessionCache,
  clearPersistedHistory,
  deletePersistedHistory,
  HISTORY_PAGE_SIZE,
  loadCurrentSession,
  loadHistory,
  loadPersistedHistory,
  loadStaticLibraryData,
  LOCAL_HISTORY_LIMIT,
  prepareCurrentSessionForServer,
  saveCurrentSession,
  saveHistory,
  sessionSnapshotComparePayload
} from '../runtime/studioShared.js';
import { historyScopeFromIdentity, mergeHistoryRecords } from '../storage/index.js';
import { clearDraft, loadDraft } from '../storage/draftStorage.js';
import { loadTemplateFavorites, saveTemplateFavorites } from '../storage/templateFavoritesStorage.js';
import { templateKey } from '../util/formatters.js';
import { pushStudioToast } from '../util/toastBus.js';
import { CURRENT_PROJECT_QUEUE_STATUSES } from '../util/generationJobs.js';
import { buildHistoryInspirationCases, mergeHistoryInspirationCases } from '../util/historyInspiration.js';
import { currentSessionProject } from '../util/historyView.js';
import { EMPTY_SITE_DATA, normalizeLibraryPayload } from '../util/library.js';
import { buildLibrarySearchIndex, searchLibraryIndex } from '../util/librarySearch.js';
import { hasMeaningfulSessionContent } from '../util/sessionPredicates.js';
import { buildCommunityInspirationDraft, prepareShareImage } from '../util/share.js';
import { buildCategoryGroups, categoryLabel } from '../util/studioHelpers.js';

function isPreservedCommunityItem(item) {
  return Boolean(item?.kind === 'community-prompt' || String(item?.id || '').startsWith('share-'));
}

function mergePreservedCommunityCases(currentData, nextData) {
  const base = nextData || EMPTY_SITE_DATA;
  const preserved = (currentData?.cases || []).filter(isPreservedCommunityItem);
  if (!preserved.length) return base;
  const baseCases = Array.isArray(base.cases) ? base.cases : [];
  const seen = new Set(baseCases.map((item) => String(item?.id || '')));
  const additions = preserved.filter((item) => !seen.has(String(item?.id || '')));
  if (!additions.length) return base;
  const mergedCases = [...additions, ...baseCases];
  const mergedCategories = [...new Set([
    ...(Array.isArray(base.categories) ? base.categories : []),
    ...additions.map((item) => item?.category).filter(Boolean)
  ])].sort();
  return {
    ...base,
    totalCases: Math.max(Number(base.totalCases || 0) + additions.length, mergedCases.length),
    categories: mergedCategories,
    cases: mergedCases
  };
}

/**
 * Owns template/inspiration library loading, pagination-backed history records,
 * remote current-session hydration/debounced snapshots, and workspace switching.
 */
export function useStudioLibraryAndHistory({
  initialCurrentSession,
  session,
  profile,
  activeWorkspace,
  setActiveWorkspace,
  setSettingsOpen,
  setCreditsEnabled,
  setBootError,
  handleRequireLogin,
  setInspirationUploadOpen,
  setInspirationUploadDraft,
  STUDIO_STANDALONE,
  t
}) {
  const [siteData, setSiteData] = useState(null);
  const [libraryRequested, setLibraryRequested] = useState(() => Boolean(loadDraft()?.caseId));
  const [selectedCase, setSelectedCase] = useState(null);
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [category, setCategory] = useState('All');
  const [favoriteTemplates, setFavoriteTemplates] = useState(() => loadTemplateFavorites());
  const [showFavoritesOnly, setShowFavoritesOnly] = useState(false);
  const [historyItems, setHistoryItems] = useState(() => loadHistory());
  const [historyStatus, setHistoryStatus] = useState('idle');
  const [historyNextOffset, setHistoryNextOffset] = useState(null);
  const [historyLoadingMore, setHistoryLoadingMore] = useState(false);
  const [selectedHistory, setSelectedHistory] = useState(null);
  const [appendTemplateRequest, setAppendTemplateRequest] = useState(null);
  const [remoteSession, setRemoteSession] = useState(null);
  const [remoteSessionReady, setRemoteSessionReady] = useState(() => !session?.accessToken);
  const [currentSessionSnapshot, setCurrentSessionSnapshot] = useState(() => initialCurrentSession);
  const [deskSessionId, setDeskSessionId] = useState(() => initialCurrentSession?.sessionId || `desk-${Date.now()}`);
  const sessionSaveRef = useRef({ timer: null, lastPayload: '' });

  const persistenceKey = session?.accessToken || 'local-workspace';
  const historyScope = () => historyScopeFromIdentity(session, profile);

  function resetLibraryForLogout() {
    setSiteData(EMPTY_SITE_DATA);
    setSelectedCase(null);
    setSelectedHistory(null);
    setHistoryItems(loadHistory('guest'));
    setHistoryStatus('idle');
  }

  useEffect(() => {
    if (activeWorkspace === 'inspiration') setLibraryRequested(true);
  }, [activeWorkspace]);

  useEffect(() => {
    if (!session?.accessToken) setCreditsEnabled(false);
    if (!libraryRequested) return;
    const controller = new AbortController();
    const signal = controller.signal;
    if (!session?.accessToken) {
      let active = true;
      setSiteData((current) => (current?.cases?.some(isPreservedCommunityItem) ? current : null));
      loadStaticLibraryData({ signal })
        .then((nextSiteData) => {
          if (!active) return;
          setSiteData((current) => mergePreservedCommunityCases(current, nextSiteData));
          setSelectedCase(null);
        })
        .catch(() => {
          if (!active) return;
          setSiteData((current) => mergePreservedCommunityCases(current, EMPTY_SITE_DATA));
          setSelectedCase(null);
        });
      return () => { active = false; controller.abort(); };
    }
    let active = true;
    const libraryClient = createHistoryClient({ session });
    setSiteData((current) => (current?.cases?.some(isPreservedCommunityItem) ? current : null));
    libraryClient.listLibrary({ signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]) })
      .then((payload) => {
        if (!active) return;
        const nextSiteData = normalizeLibraryPayload(payload);
        if (!nextSiteData.cases.length) {
          return loadStaticLibraryData({ signal, skipService: true });
        }
        return nextSiteData;
      })
      .then((nextSiteData) => {
        if (!active) return;
        setSiteData((current) => mergePreservedCommunityCases(current, nextSiteData));
        const savedDraft = loadDraft();
        const cases = nextSiteData?.cases || [];
        const draftedCase = savedDraft?.caseId ? cases.find((item) => String(item.id) === String(savedDraft.caseId)) : null;
        setSelectedCase(draftedCase || null);
      })
      .catch((error) => {
        if (!active) return;
        loadStaticLibraryData({ signal, skipService: true })
          .then((nextSiteData) => {
            if (!active) return;
            setSiteData((current) => mergePreservedCommunityCases(current, nextSiteData));
            setBootError('');
          })
          .catch(() => {
            if (!active) return;
            setSiteData((current) => mergePreservedCommunityCases(current, EMPTY_SITE_DATA));
            setBootError(error.message);
          });
      });
    return () => { active = false; controller.abort(); };
  }, [session?.accessToken, libraryRequested]);

  useEffect(() => {
    let active = true;
    const scope = historyScope();
    setHistoryStatus('loading');
    setHistoryNextOffset(null);
    if (STUDIO_STANDALONE && !session?.accessToken) {
      loadPersistedHistory(scope).then((localRecords) => {
        if (!active) return;
        setHistoryItems(localRecords);
        setHistoryStatus(localRecords.length ? 'local' : 'idle');
      });
      return () => { active = false; };
    }
    const historyClient = createHistoryClient({ session });
    Promise.all([
      historyClient.listRecords({ limit: HISTORY_PAGE_SIZE }),
      loadPersistedHistory(scope)
    ])
      .then(([{ records, nextOffset }, localRecords]) => {
        if (!active) return;
        const merged = mergeHistoryRecords(records, localRecords);
        setHistoryItems(merged);
        saveHistory(merged, scope);
        setHistoryNextOffset(nextOffset);
        setHistoryStatus('synced');
      })
      .catch(async (error) => {
        if (!active) return;
        if (
          !STUDIO_STANDALONE
          && !STUDIO_GATEWAY_PROXY
          && error?.status === 401
          && (error?.code === 'WORKSPACE_TOKEN_REQUIRED' || error?.code === 'AUTH_REQUIRED')
          && typeof window !== 'undefined'
        ) {
          window.location.replace(getLoginUrl({ reason: 'workspace_token' }));
          return;
        }
        const localRecords = await loadPersistedHistory(scope);
        if (!active) return;
        setHistoryItems(localRecords);
        setHistoryStatus(localRecords.length ? 'local' : 'idle');
      });
    return () => { active = false; };
  }, [persistenceKey, profile?.id, profile?.email, profile?.username]);

  function handleLoadMoreHistory() {
    if (historyNextOffset === null || historyLoadingMore) return;
    const historyClient = createHistoryClient({ session });
    const scope = historyScope();
    setHistoryLoadingMore(true);
    historyClient.listRecords({ limit: HISTORY_PAGE_SIZE, offset: historyNextOffset })
      .then(({ records, nextOffset }) => {
        const merged = mergeHistoryRecords(records, historyItems);
        setHistoryItems(merged);
        saveHistory(merged, scope);
        setHistoryNextOffset(nextOffset);
        setHistoryStatus('synced');
      })
      .catch(() => setHistoryStatus(historyItems.length ? 'local' : 'idle'))
      .finally(() => setHistoryLoadingMore(false));
  }

  useEffect(() => {
    let active = true;
    setRemoteSessionReady(false);
    const localSnapshot = loadCurrentSession(deskSessionId);
    if (localSnapshot) {
      setCurrentSessionSnapshot({ ...localSnapshot, sessionId: deskSessionId });
    }
    if (!session?.accessToken) {
      setRemoteSession(null);
      setRemoteSessionReady(true);
      return () => { active = false; };
    }
    const historyClient = createHistoryClient({ session });
    historyClient.getCurrentSession(deskSessionId)
      .then((snapshot) => (snapshot ? historyClient.resolveSessionAssets(snapshot) : null))
      .then((snapshot) => {
        if (!active) return;
        if (snapshot) {
          const remoteSnapshot = { ...snapshot, sessionId: deskSessionId };
          const remoteUpdated = Date.parse(remoteSnapshot.updatedAt || '') || 0;
          const localUpdated = Date.parse(localSnapshot?.updatedAt || '') || 0;
          if (localUpdated && localUpdated > remoteUpdated && hasMeaningfulSessionContent(localSnapshot)) {
            setCurrentSessionSnapshot({ ...localSnapshot, sessionId: deskSessionId });
          } else {
            const merged = saveCurrentSession({ ...remoteSnapshot, sessionId: deskSessionId });
            setCurrentSessionSnapshot(merged);
          }
        }
        setRemoteSession(snapshot ? { ...snapshot, sessionId: deskSessionId } : null);
        setRemoteSessionReady(true);
      })
      .catch(() => {
        if (!active) return;
        setRemoteSession(null);
        setRemoteSessionReady(true);
      });
    return () => { active = false; };
  }, [deskSessionId, persistenceKey, profile?.id, profile?.email, profile?.username]);

  const historyHighlightCases = useMemo(() => buildHistoryInspirationCases(historyItems, { t }), [historyItems, t]);
  const inspirationSourceCases = useMemo(
    () => mergeHistoryInspirationCases(siteData?.cases || [], historyHighlightCases),
    [siteData, historyHighlightCases]
  );
  const categoryGroups = useMemo(() => buildCategoryGroups(inspirationSourceCases, t), [inspirationSourceCases, t]);
  const librarySearchIndex = useMemo(
    () => buildLibrarySearchIndex(inspirationSourceCases, (val) => categoryLabel(val, t)),
    [inspirationSourceCases, t]
  );
  const visibleCases = useMemo(() => searchLibraryIndex(librarySearchIndex, {
    query: deferredQuery, category, favorites: favoriteTemplates, favoritesOnly: showFavoritesOnly
  }), [librarySearchIndex, deferredQuery, category, favoriteTemplates, showFavoritesOnly]);

  const filteredHistoryItems = useMemo(() => {
    if (activeWorkspace === 'image') return historyItems.filter((item) => item.mode !== 'video' && item.kind !== 'video');
    if (activeWorkspace === 'video') return historyItems.filter((item) => item.mode === 'video' || item.kind === 'video');
    return historyItems;
  }, [historyItems, activeWorkspace]);

  const currentProject = useMemo(
    () => currentSessionProject(currentSessionSnapshot || remoteSession, CURRENT_PROJECT_QUEUE_STATUSES),
    [currentSessionSnapshot, remoteSession]
  );

  function handleWorkspaceChange(nextWorkspace, options = {}) {
    setSettingsOpen(false);
    setActiveWorkspace(nextWorkspace);
    setQuery('');
    setCategory('All');
    if ((nextWorkspace === 'image' || nextWorkspace === 'video') && selectedHistory && options.preserveHistory) {
      handleSelectHistory(selectedHistory, { openWorkspace: false, adoptSession: true });
    }
    if (nextWorkspace !== 'history' && !options.preserveHistory) {
      setSelectedHistory(null);
    }
    setSelectedCase((current) => {
      if (!current) return current;
      if (nextWorkspace === 'video') return current.kind === 'video-inspiration' ? current : null;
      if (nextWorkspace === 'image') return current.kind === 'video-inspiration' ? null : current;
      return current;
    });
  }

  function handleNewSession() {
    if (sessionSaveRef.current.timer) {
      window.clearTimeout(sessionSaveRef.current.timer);
      sessionSaveRef.current.timer = null;
    }
    sessionSaveRef.current.lastPayload = '';
    clearDraft();
    const previousDeskSessionId = deskSessionId;
    const nextDeskSessionId = `desk-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    clearCurrentSessionCache(previousDeskSessionId);
    setCurrentSessionSnapshot(null);
    setRemoteSession(null);
    setSelectedCase(null);
    setSelectedHistory(null);
    setAppendTemplateRequest(null);
    setQuery('');
    setCategory('All');
    setActiveWorkspace('image');
    setDeskSessionId(nextDeskSessionId);
    const latestSession = loadSession() || session;
    const historyClient = createHistoryClient({ session: latestSession });
    historyClient.clearCurrentSession(nextDeskSessionId).catch(() => {});
    pushStudioToast({ title: t('toast.newSession', '已开启新会话'), variant: 'info', durationMs: 2200 });
  }

  function handleSelectCase(item) {
    setSelectedHistory(null);
    setSelectedCase(item);
  }

  async function resolveLibraryCase(item, options = {}) {
    const updateSelection = options.updateSelection !== false;
    if (!item || item.prompt || item.staticLibrary || item.id === undefined || item.id === null || item.id === '') return item;
    const historyClient = createHistoryClient({ session });
    if (item?.kind === 'video-inspiration') {
      const resolvedInspiration = await historyClient.getVideoInspiration(item.id);
      if (!resolvedInspiration) return item;
      const nextCase = { ...item, ...resolvedInspiration };
      setSiteData((current) => (!current?.videoInspirations ? current : {
        ...current,
        videoInspirations: current.videoInspirations.map((ins) => (String(ins.id) === String(nextCase.id) ? nextCase : ins))
      }));
      if (updateSelection) {
        setSelectedCase((current) => (current && String(current.id) === String(nextCase.id) ? nextCase : current));
      }
      return nextCase;
    }
    const resolvedCase = await historyClient.getLibraryCase(item.id);
    if (!resolvedCase) return item;
    const nextCase = { ...item, ...resolvedCase };
    setSiteData((current) => (!current?.cases ? current : {
      ...current,
      cases: current.cases.map((caseItem) => (String(caseItem.id) === String(nextCase.id) ? nextCase : caseItem))
    }));
    if (updateSelection) {
      setSelectedCase((current) => (current && String(current.id) === String(nextCase.id) ? nextCase : current));
    }
    return nextCase;
  }

  async function handleAppendTemplate(item) {
    setSelectedHistory(null);
    const resolved = await resolveLibraryCase(item, { updateSelection: false }).catch(() => item);
    const nextPrompt = resolved?.prompt || resolved?.promptPreview || item?.prompt || item?.promptPreview || item?.summary || '';
    if (!nextPrompt) return;
    setSelectedCase(resolved || item);
    setActiveWorkspace(!STUDIO_STANDALONE && (resolved || item)?.kind === 'video-inspiration' ? 'video' : 'image');
    setAppendTemplateRequest({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      prompt: nextPrompt
    });
    pushStudioToast({
      title: t('toast.templateApplied', '已带入模板提示词'),
      description: resolved?.title || item?.title || '',
      variant: 'success'
    });
  }

  async function handleCreateCommunityPrompt(item) {
    const historyClient = createHistoryClient({ session });
    let image = item.image;
    if (/^\/studio-api\/(?:community-prompts|library-assets)\//.test(image || '')) {
      const resolved = await historyClient.resolveAssetUrl(image);
      try { image = await prepareShareImage(resolved); }
      finally { if (resolved.startsWith('blob:')) URL.revokeObjectURL(resolved); }
    }
    const created = await historyClient.createCommunityPrompt({ ...item, image });
    if (!created) return;
    setSiteData((current) => ({
      ...(current || {}),
      totalCases: Math.max(Number(current?.totalCases || 0) + 1, (current?.cases || []).length + 1),
      categories: [...new Set([...(current?.categories || []), created.category].filter(Boolean))].sort(),
      cases: [created, ...((current?.cases || []).filter((caseItem) => String(caseItem.id) !== String(created.id)))]
    }));
    setCategory(created.category || 'Community Prompts');
    setActiveWorkspace('inspiration');
    setInspirationUploadOpen(false);
    setInspirationUploadDraft(null);
    pushStudioToast({
      title: t('toast.published', '已发布到灵感库'),
      description: created.title || '',
      variant: 'success'
    });
  }

  async function handleOpenCommunityShare(draft) {
    if (!session?.accessToken) {
      await handleRequireLogin({
        reason: t('auth.reasonCommunity', '登录后即可发布灵感至社区并同步云端记录。'),
        onSuccess: () => {
          setInspirationUploadDraft(draft || null);
          setInspirationUploadOpen(true);
        }
      });
      return;
    }
    setInspirationUploadDraft(draft || null);
    setInspirationUploadOpen(true);
  }

  async function handleReactTemplate(item, action) {
    try {
      if (action === 'copy' || action === 'share') {
        const resolved = await resolveLibraryCase(item, { updateSelection: false });
        if (action === 'share') {
          await handleOpenCommunityShare(buildCommunityInspirationDraft({
            url: resolved.image || '',
            title: resolved.title,
            meta: { ...resolved.generation, ...resolved, prompt: resolved.prompt }
          }));
          return;
        }
        if (resolved.prompt) {
          await navigator.clipboard.writeText(resolved.prompt);
          pushStudioToast({
            title: t('toast.copied', '已复制到剪贴板'),
            description: resolved.title || '',
            variant: 'success',
            durationMs: 2400
          });
        }
      }
      if (!String(item?.id || '').startsWith('share-')) return;
      if (STUDIO_STANDALONE && !session?.accessToken) {
        await handleRequireLogin({
          reason: t('auth.reasonCommunityAction', '登录后即可对社区灵感互动或管理你的分享。')
        });
        return;
      }
      const historyClient = createHistoryClient({ session });
      if (action === 'withdraw') {
        if (!window.confirm(t('gallery.withdrawConfirmation', '撤回这条公开分享？其他用户将无法继续查看，已下载或复制的内容无法收回。'))) return;
        await historyClient.withdrawCommunityPrompt(item.id);
        setSiteData((current) => (current?.cases ? {
          ...current,
          totalCases: Math.max(0, Number(current.totalCases || 0) - 1),
          cases: current.cases.filter((entry) => String(entry.id) !== String(item.id))
        } : current));
        setSelectedCase((current) => (String(current?.id) === String(item.id) ? null : current));
        pushStudioToast({ title: t('toast.withdrawn', '已撤回公开分享'), variant: 'info' });
        return;
      }
      const updated = await historyClient.reactCommunityPrompt(item.id, action);
      if (!updated) return;
      setSiteData((current) => (current?.cases ? {
        ...current,
        cases: current.cases.map((caseItem) => (String(caseItem.id) === String(updated.id) ? { ...caseItem, ...updated } : caseItem))
      } : current));
    } catch (error) {
      window.alert(`${t('gallery.actionFailed', '操作未完成，请重试。')}\n${error?.message || ''}`);
    }
  }

  function handleToggleTemplateFavorite(item) {
    const key = templateKey(item);
    if (!key) return;
    const added = !favoriteTemplates.has(key);
    setFavoriteTemplates((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      saveTemplateFavorites(next);
      return next;
    });
    pushStudioToast({
      title: added ? t('toast.favoriteAdded', '已加入收藏') : t('toast.favoriteRemoved', '已取消收藏'),
      description: item?.title || '',
      variant: added ? 'success' : 'info',
      durationMs: 2200
    });
  }

  function handleSelectHistory(item, options = {}) {
    const { openWorkspace = true, adoptSession = openWorkspace } = options;
    const cases = siteData?.cases || [];
    const matchedCase = item.case?.id ? cases.find((caseItem) => caseItem.id === item.case.id) : null;
    setSelectedCase(matchedCase || item.case || null);
    setSelectedHistory(item);
    if (adoptSession && item.sessionId && item.sessionId !== deskSessionId) {
      if (sessionSaveRef.current.timer) {
        window.clearTimeout(sessionSaveRef.current.timer);
        sessionSaveRef.current.timer = null;
      }
      sessionSaveRef.current.lastPayload = '';
      setRemoteSession(null);
      const seeded = loadCurrentSession(item.sessionId);
      setCurrentSessionSnapshot(seeded ? { ...seeded, sessionId: item.sessionId } : null);
      setDeskSessionId(item.sessionId);
    }
    if (openWorkspace) {
      setActiveWorkspace(!STUDIO_STANDALONE && (item.mode === 'video' || item.kind === 'video') ? 'video' : 'image');
    }
  }

  function handleHistoryAdd(item) {
    setSelectedHistory(null);
    const normalizedItem = { ...item, sessionId: item.sessionId || deskSessionId };
    setHistoryItems((current) => {
      const nextItems = [normalizedItem, ...current.filter((historyItem) => historyItem.id !== normalizedItem.id)].slice(0, LOCAL_HISTORY_LIMIT);
      saveHistory(nextItems, historyScope());
      return nextItems;
    });
    const latestSession = loadSession() || session;
    if (STUDIO_STANDALONE && !latestSession?.accessToken) {
      setHistoryStatus('local');
      return;
    }
    const historyClient = createHistoryClient({ session: latestSession });
    historyClient.saveRecord(normalizedItem)
      .then((savedRecord) => historyClient.resolveRecordAssets(savedRecord))
      .then((savedRecord) => {
        setHistoryItems((current) => {
          const nextItems = mergeHistoryRecords([savedRecord], current.filter((h) => h.id !== normalizedItem.id && h.id !== savedRecord.id));
          saveHistory(nextItems, historyScopeFromIdentity(latestSession, profile));
          return nextItems;
        });
        setHistoryStatus('synced');
      })
      .catch(() => setHistoryStatus('local'));
  }

  function handleSessionSnapshot(snapshot) {
    setCurrentSessionSnapshot(snapshot);
    if (!remoteSessionReady) return;
    const latestSession = loadSession() || session;
    if (STUDIO_STANDALONE && !latestSession?.accessToken) return;
    const payload = prepareCurrentSessionForServer(snapshot);
    if (!payload) return;
    const encoded = sessionSnapshotComparePayload(snapshot);
    if (sessionSaveRef.current.lastPayload === encoded) return;
    sessionSaveRef.current.lastPayload = encoded;
    if (sessionSaveRef.current.timer) window.clearTimeout(sessionSaveRef.current.timer);
    sessionSaveRef.current.timer = window.setTimeout(() => {
      const historyClient = createHistoryClient({ session: latestSession });
      historyClient.saveCurrentSession(payload)
        .catch(() => { sessionSaveRef.current.lastPayload = ''; });
    }, 800);
  }

  function handleDeleteHistory(recordId) {
    if (recordId && typeof recordId === 'object') {
      const recordIds = recordId.recordIds || [recordId.id];
      recordIds.forEach((id) => handleDeleteHistory(id));
      return;
    }
    setHistoryItems((current) => {
      const nextItems = current.filter((item) => item.id !== recordId);
      saveHistory(nextItems, historyScope());
      return nextItems;
    });
    deletePersistedHistory(recordId, historyScope());
    if (selectedHistory?.id === recordId || selectedHistory?.sessionId === recordId || selectedHistory?.recordIds?.includes?.(recordId)) {
      setSelectedHistory(null);
    }
    const latestSession = loadSession() || session;
    if (STUDIO_STANDALONE && !latestSession?.accessToken) {
      setHistoryStatus('local');
      return;
    }
    const historyClient = createHistoryClient({ session: latestSession });
    historyClient.deleteRecord(recordId).catch(() => setHistoryStatus('local'));
  }

  function handleClearHistory() {
    const scope = historyScope();
    saveHistory([], scope);
    clearPersistedHistory(scope);
    setHistoryItems([]);
    setSelectedHistory(null);
    const latestSession = loadSession() || session;
    if (STUDIO_STANDALONE && !latestSession?.accessToken) {
      setHistoryStatus('idle');
      return;
    }
    const historyClient = createHistoryClient({ session: latestSession });
    historyClient.clearRecords().catch(() => setHistoryStatus('local'));
  }

  return {
    siteData,
    libraryRequested,
    selectedCase,
    setSelectedCase,
    query,
    setQuery,
    category,
    setCategory,
    favoriteTemplates,
    showFavoritesOnly,
    setShowFavoritesOnly,
    historyItems,
    historyStatus,
    historyNextOffset,
    historyLoadingMore,
    selectedHistory,
    setSelectedHistory,
    appendTemplateRequest,
    setAppendTemplateRequest,
    remoteSession,
    remoteSessionReady,
    currentSessionSnapshot,
    deskSessionId,
    persistenceKey,
    categoryGroups,
    visibleCases,
    filteredHistoryItems,
    currentProject,
    resetLibraryForLogout,
    resolveLibraryCase,
    handleWorkspaceChange,
    handleNewSession,
    handleSelectCase,
    handleAppendTemplate,
    handleCreateCommunityPrompt,
    handleOpenCommunityShare,
    handleReactTemplate,
    handleToggleTemplateFavorite,
    handleSelectHistory,
    handleHistoryAdd,
    handleSessionSnapshot,
    handleDeleteHistory,
    handleClearHistory,
    handleLoadMoreHistory
  };
}
