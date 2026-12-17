import React, { useEffect, useRef } from 'react';
import {
  BotMessageSquare,
  CirclePlus,
  History,
  Images,
  KeyRound,
  Languages,
  LogIn,
  LogOut,
  MessageSquareText,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Rocket,
  Sparkles,
  Sun,
  ShieldCheck,
  Trash2,
  Video,
  WalletCards,
  WandSparkles
} from 'lucide-react';
import { ProtectedHistoryThumb } from './media.jsx';
import { Tooltip } from '../../ui/index.js';
import {
  groupHistorySessions,
  historyResultItems,
  historyResultUrls,
  safeImageCandidate
} from '../util/historyView.js';
import { formatHistoryTime } from '../util/resultFiles.js';
import { trapTabKey } from '../util/focusTrap.js';

function compactRailText(value, length = 180) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  return text.length > length ? `${text.slice(0, length)}...` : text;
}

export function LeftRail({
  workspaceState,
  accountState,
  historyState,
  shellState,
  t = (key, fallback) => fallback || key
}) {
  const { activeWorkspace, onWorkspaceChange, onNewSession } = workspaceState;
  const {
    accountLabel, accountDetail, accountCredits, isAdmin,
    onOpenSettings, onOpenFirstRun, onOpenBilling, onOpenAdmin, onLogin, onLogout
  } = accountState;
  const {
    currentProject, historyItems, selectedHistoryId,
    onSelectHistory, onDeleteHistory, onFocusCurrentProject
  } = historyState;
  const {
    theme, onThemeToggle, collapsed, onToggleCollapse,
    mobileOpen = false, onCloseMobile, currentLanguage, onLanguageToggle,
    embedded = false
  } = shellState;
  const railRef = useRef(null);
  const mobileCloseRef = useRef(null);
  const previousFocusRef = useRef(null);

  useEffect(() => {
    if (!mobileOpen) return undefined;
    previousFocusRef.current = document.activeElement;
    const frame = requestAnimationFrame(() => mobileCloseRef.current?.focus?.());
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseMobile?.();
      } else {
        trapTabKey(railRef.current, event);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('keydown', onKeyDown);
      const previous = previousFocusRef.current;
      previousFocusRef.current = null;
      if (previous && typeof previous.focus === 'function') {
        previous.focus();
      }
    };
  }, [mobileOpen, onCloseMobile]);
  const isInspirationWorkspace = activeWorkspace === 'inspiration';
  const isHistoryWorkspace = activeWorkspace === 'history';
  const safeAccountLabel = accountLabel || t('rail.notLoggedIn', '未登录');
  const rawDetail = accountDetail || t('rail.chooseKey', '点击配置连接');
  const safeAccountDetail = rawDetail === safeAccountLabel ? t('rail.chooseKey', '点击配置连接') : rawDetail;
  const currentProjectId = currentProject?.sessionId || currentProject?.id || '';
  const currentRecordIds = new Set(currentProject?.recordIds || []);
  const historySessionItems = groupHistorySessions(historyItems || []);
  const recentProjectItems = [
    currentProject,
    ...historySessionItems.filter((item) => {
      const itemId = item.sessionId || item.id;
      if (itemId === currentProjectId) return false;
      return !(item.recordIds || [item.id]).some((recordId) => currentRecordIds.has(recordId));
    })
  ].filter(Boolean).slice(0, 5);

  if (collapsed && !mobileOpen) {
    const historyTip = historySessionItems.length > 0
      ? `${t('rail.history', '历史图库')} (${historySessionItems.length})`
      : t('rail.history', '历史图库');
    return (
      <aside className="templateRail collapsed" aria-label={t('rail.aria', '创作侧栏')}>
        <Tooltip side="right" content={t('rail.expand', '展开侧栏')}>
          <button type="button" className="railIconAction" onClick={onToggleCollapse} aria-label={t('rail.expand', '展开侧栏')}>
            <PanelLeftOpen size={18} />
          </button>
        </Tooltip>
        <Tooltip side="right" content={t('rail.workspace', '工作台')}>
          <button
            type="button"
            className={`railIconAction ${!isHistoryWorkspace && !isInspirationWorkspace ? 'active' : ''}`}
            onClick={() => {
              if (isHistoryWorkspace || isInspirationWorkspace) onWorkspaceChange('image');
              onToggleCollapse();
            }}
            aria-label={t('rail.workspace', '工作台')}
          >
            <MessageSquareText size={18} />
          </button>
        </Tooltip>
        <Tooltip side="right" content={historyTip}>
          <button
            type="button"
            className={`railIconAction ${isHistoryWorkspace ? 'active' : ''}`}
            data-workspace="history"
            onClick={() => { onWorkspaceChange('history'); onToggleCollapse(); }}
            aria-label={t('rail.history', '历史图库')}
          >
            <History size={18} />
            {historySessionItems.length > 0 ? <span>{historySessionItems.length}</span> : null}
          </button>
        </Tooltip>
        <Tooltip side="right" content={t('rail.inspiration', '灵感广场')}>
          <button
            type="button"
            className={`railIconAction ${isInspirationWorkspace ? 'active' : ''}`}
            data-workspace="inspiration"
            onClick={() => { onWorkspaceChange('inspiration'); onToggleCollapse(); }}
            aria-label={t('rail.inspiration', '灵感广场')}
          >
            <Sparkles size={18} />
          </button>
        </Tooltip>
        <div className="collapsedRailBottom">
          <Tooltip side="right" content={`${safeAccountLabel} · ${t('rail.settings', '连接设置')}`}>
            <button type="button" className="railAvatarButton" data-action="open-settings" onClick={onOpenSettings} aria-label={t('rail.settings', '连接设置')}>
              <span className="collapsedRailAvatar">{String(safeAccountLabel).slice(0, 1).toUpperCase()}</span>
            </button>
          </Tooltip>
          {onLogin ? (
            <Tooltip side="right" content={t('rail.loginHint', '登录 / 注册账号')}>
              <button type="button" className="railIconAction" data-action="open-login" onClick={onLogin} aria-label={t('topbar.login', '登录')}>
                <LogIn size={17} />
              </button>
            </Tooltip>
          ) : null}
        </div>
      </aside>
    );
  }

  return (
    <>
      {mobileOpen ? <div className="mobileRailBackdrop" onClick={onCloseMobile} aria-hidden="true" /> : null}
      <aside
        ref={railRef}
        className={`templateRail ${mobileOpen ? 'mobileOpen' : ''}`}
        role={mobileOpen ? 'dialog' : undefined}
        aria-modal={mobileOpen ? 'true' : undefined}
        aria-label={t('rail.aria', '创作侧栏')}
      >
      {!embedded ? (
        <div className="sideBrand">
          <span className="sideBrandMark"><WandSparkles size={15} /></span>
          <span>
            <strong>{t('rail.brand', 'Image Studio')}</strong>
            <em>{t('rail.brandMeta', 'Studio')}</em>
          </span>
          <Tooltip side="right" content={t('rail.collapse', '收起侧栏')}>
            <button ref={mobileCloseRef} type="button" className="sideCollapseButton" onClick={mobileOpen ? onCloseMobile : onToggleCollapse} aria-label={t('rail.collapse', '收起侧栏')}>
              <PanelLeftClose size={15} />
            </button>
          </Tooltip>
        </div>
      ) : null}
      <div className={embedded ? 'railNewSessionRow' : undefined}>
        <button type="button" className="newChatButton" onClick={() => { onNewSession(); onCloseMobile?.(); }}>
          <CirclePlus size={16} />
          {t('rail.newSession', '新建会话')}
        </button>
        {embedded ? (
          <Tooltip side="right" content={t('rail.collapse', '收起侧栏')}>
            <button ref={mobileCloseRef} type="button" className="sideCollapseButton" onClick={mobileOpen ? onCloseMobile : onToggleCollapse} aria-label={t('rail.collapse', '收起侧栏')}>
              <PanelLeftClose size={15} />
            </button>
          </Tooltip>
        ) : null}
      </div>
      <nav className="sidePrimaryNav" aria-label={t('rail.workspaces', '工作区')}>
        <button type="button" className={activeWorkspace === 'image' || activeWorkspace === 'video' ? 'active' : ''} data-workspace="image" onClick={() => { onWorkspaceChange('image'); onCloseMobile?.(); }}>
          <MessageSquareText size={16} />
          {t('workspace.desk', '工作台')}
        </button>
        <button type="button" className={isHistoryWorkspace ? 'active' : ''} data-workspace="history" onClick={() => { onWorkspaceChange('history'); onCloseMobile?.(); }}>
          <History size={16} />
          {t('workspace.history', '历史图库')}
        </button>
        <button type="button" className={isInspirationWorkspace ? 'active' : ''} data-workspace="inspiration" onClick={() => { onWorkspaceChange('inspiration'); onCloseMobile?.(); }}>
          <Sparkles size={16} />
          {t('workspace.inspiration', '灵感广场')}
        </button>
      </nav>
      <div className="sideChatBlock">
        <div className="sideProjectHead">
          <span className="sideSectionLabel">{t('rail.project', '项目')}</span>
          <button type="button" onClick={() => { onWorkspaceChange('history'); onCloseMobile?.(); }}>{t('rail.all', '全部')}</button>
        </div>
        {recentProjectItems.length ? (
          <div className="sideProjectList">
            {recentProjectItems.map((item, index) => {
              const isVideo = item.mode === 'video' || item.kind === 'video';
              const resultItems = historyResultItems(item);
              const urls = resultItems.length
                ? resultItems.map((result) => result.displayUrl || result.url).filter(Boolean)
                : historyResultUrls(item);
              const title = item.titleKey
                ? t(item.titleKey, item.title || '')
                : item.title || (isVideo ? t('rail.videoGeneration', '视频生成') : item.case?.title || compactRailText(item.prompt, 24) || t('rail.unnamedSession', '未命名会话'));
              const count = urls.length;
              const thumb = safeImageCandidate(urls[0] || item.case?.image || item.case?.thumbnail || '');
              const fullTime = formatHistoryTime(item.createdAt, currentLanguage?.value);
              const modelTag = compactRailText(item.model || item.providerId || '', 24);
              const bottomMeta = modelTag || fullTime;
              const bottomTitle = [fullTime, modelTag].filter(Boolean).join(' · ');
              const resultLabel = item.canvasCount
                ? (item.canvasCount === 1
                  ? t('rail.nodeCountOne', '1 节点')
                  : t('rail.nodeCount', '{count} 节点', { count: item.canvasCount }))
                : isVideo
                  ? t('rail.video', '视频')
                  : count
                    ? t('rail.imageCount', '{count} 张', { count })
                    : item.queueCount
                      ? t('rail.taskCount', '{count} 个任务', { count: item.queueCount })
                      : t('rail.noResultYet', '待生成');
              const summary = compactRailText(item.prompt || item.generationPrompt || item.case?.promptPreview || '', 34);
              const activeRecordIds = item.recordIds || [item.id];
              const isActiveProject = item.current
                || selectedHistoryId === item.id
                || selectedHistoryId === item.sessionId
                || activeRecordIds.includes(selectedHistoryId);
              return (
                <div className={`sideProjectItem ${isActiveProject ? 'active' : ''}`} key={item.id}>
                  <button
                    type="button"
                    className="sideProjectOpen"
                    title={summary || title}
                    onClick={() => {
                      if (item.current) {
                        onWorkspaceChange('image');
                        onFocusCurrentProject?.();
                        onCloseMobile?.();
                        return;
                      }
                      onSelectHistory(item);
                      onCloseMobile?.();
                    }}
                  >
                    <span className="sideProjectThumb">
                      {thumb ? (
                        <ProtectedHistoryThumb
                          src={thumb}
                          fallback={<span className="sideProjectFallback">{isVideo ? <Video size={16} /> : <Images size={16} />}</span>}
                        />
                      ) : (
                        <span className="sideProjectFallback">{isVideo ? <Video size={16} /> : <Images size={16} />}</span>
                      )}
                    </span>
                    <span className="sideProjectText">
                      <span className="sideProjectTopline">
                        <strong title={title}>{title}</strong>
                        {resultLabel ? <b>{resultLabel}</b> : null}
                      </span>
                      <em title={bottomTitle}>{bottomMeta}</em>
                    </span>
                  </button>
                  <button
                    type="button"
                    className="sideProjectDelete"
                    onClick={() => {
                      if (item.current) {
                        onNewSession();
                        onCloseMobile?.();
                        return;
                      }
                      onDeleteHistory(item);
                    }}
                    aria-label={t('rail.deleteNamed', '删除 {title}', { title })}
                    title={item.current ? t('rail.clearCurrent', '清空当前会话') : t('rail.delete', '删除')}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              );
            })}
          </div>
        ) : (
          <button type="button" className="sideChatCard emptyProjectCard" onClick={() => { onNewSession(); onCloseMobile?.(); }}>
            <span className="sideChatIcon"><BotMessageSquare size={16} /></span>
            <span>
              <strong>{t('rail.noProject', '还没有项目')}</strong>
              <em>{t('rail.noProjectHint', '新建会话后，生成记录会出现在这里。')}</em>
            </span>
          </button>
        )}
      </div>
      <div className="railBottomBar">
          <button type="button" className="railAccountCard" data-action="open-settings" onClick={() => { onOpenSettings(); onCloseMobile?.(); }}>
          <span className="railAvatar">{String(safeAccountLabel).slice(0, 1).toUpperCase()}</span>
          <span>
            <strong>{safeAccountLabel}</strong>
            <em>{accountCredits !== null && accountCredits !== undefined ? `${accountCredits} ${t('rail.credits', '积分')}` : safeAccountDetail}</em>
          </span>
          <KeyRound size={15} />
        </button>
        {!embedded && (mobileOpen || (accountCredits !== null && accountCredits !== undefined) || onLogin || onLogout || isAdmin) ? (
          <div className="railPreferenceRow">
            {accountCredits !== null && accountCredits !== undefined ? <Tooltip side="top" content={t('rail.billing', '积分充值')}><button type="button" className="railThemeButton" onClick={() => { onOpenBilling(); onCloseMobile?.(); }} aria-label={t('rail.billing', '积分充值')}><WalletCards size={16} /></button></Tooltip> : null}
            {mobileOpen && onOpenFirstRun ? <button type="button" className="railThemeButton" onClick={() => { onOpenFirstRun(); onCloseMobile?.(); }} aria-label={t('rail.quickSetup', '快速向导')}><Rocket size={15} /></button> : null}
            {mobileOpen ? (
              <button type="button" className="railThemeButton railLanguageButton" onClick={onLanguageToggle} aria-label={t('language.switchTo', 'Switch language')}>
                <Languages size={16} />
                <span>{currentLanguage?.shortLabel || ''}</span>
              </button>
            ) : null}
            {mobileOpen ? (
              <button type="button" className="railThemeButton" onClick={onThemeToggle} aria-label={theme === 'dark' ? t('rail.light', '切换浅色') : t('rail.dark', '切换深色')}>
                {theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
              </button>
            ) : null}
            {onLogin ? (
              <Tooltip side="top" content={t('rail.loginHint', '登录 / 注册账号')}>
                <button type="button" className="railThemeButton railLoginBtn" data-action="open-login" onClick={() => { onLogin(); onCloseMobile?.(); }} aria-label={t('topbar.login', '登录')}>
                  <LogIn size={15} />
                  {!mobileOpen ? <span>{t('rail.loginShort', '登录 / 注册')}</span> : null}
                </button>
              </Tooltip>
            ) : null}
            {onLogout ? <Tooltip side="top" content={t('topbar.logout', '退出')}><button type="button" className="railThemeButton" onClick={() => { onLogout(); onCloseMobile?.(); }} aria-label={t('topbar.logout', '退出')}><LogOut size={16} /></button></Tooltip> : null}
            {isAdmin ? (
              <Tooltip side="top" content={t('rail.admin', '管理控制台')}>
                <button type="button" className="railThemeButton railAdminButton" onClick={() => { onOpenAdmin(); onCloseMobile?.(); }} aria-label={t('rail.admin', '管理控制台')}>
                  <ShieldCheck size={16} />
                </button>
              </Tooltip>
            ) : null}
          </div>
        ) : null}
      </div>
    </aside>
    </>
  );
}
