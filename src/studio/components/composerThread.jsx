import React, { forwardRef, useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, CornerDownLeft, History, Sparkles, User } from 'lucide-react';

export const ComposerThread = forwardRef(function ComposerThread({
  messages,
  onUseFinalPrompt,
  t = (key, fallback) => fallback || key
}, ref) {
  const recentMessages = Array.isArray(messages) ? messages.slice(-8) : [];
  const hasContent = Boolean(recentMessages.length);
  const [historyOpen, setHistoryOpen] = useState(false);
  const prevCountRef = useRef(recentMessages.length);

  useEffect(() => {
    if (recentMessages.length > prevCountRef.current) {
      setHistoryOpen(true);
    }
    prevCountRef.current = recentMessages.length;
  }, [recentMessages.length]);

  if (!hasContent) return null;

  return (
    <div className={`composerThread ${historyOpen ? 'isHistoryOpen' : 'isHistoryCollapsed'}`} ref={ref} aria-label={t('composer.aiThread', 'AI 对话记录')}>
      <button
        type="button"
        className="composerHistoryToggle"
        onClick={() => setHistoryOpen((open) => !open)}
        aria-expanded={historyOpen}
        aria-controls="composer-thread-messages"
      >
        <History size={14} />
        <span>{t('composer.historyMessages', '历史消息')}</span>
        <em>{recentMessages.length}</em>
        {historyOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
      </button>
      {historyOpen ? (
        <div className="composerThreadMessages" id="composer-thread-messages">
          {recentMessages.map((item) => (
            <article className={`composerMessage ${item.role} ${item.pending ? 'pending' : ''} ${item.failed ? 'failed' : ''}`} key={item.id}>
              <header className="composerMessageMeta">
                <span className="composerMessageRole">
                  {item.role === 'assistant' ? <Sparkles size={12} aria-hidden="true" /> : <User size={12} aria-hidden="true" />}
                  <em>{item.role === 'assistant' ? t('composer.roleAssistant', 'AI 助手') : t('composer.roleUser', '我')}</em>
                </span>
              </header>
              <div className="composerMessageBubble">
                {item.pending ? (
                  <div className="composerThinkingRow">
                    <span className="composerThinkingDots" aria-hidden="true"><i /><i /><i /></span>
                    <p>{item.content || t('composer.thinking', 'AI 正在整理提示词...')}</p>
                  </div>
                ) : (
                  <p>{item.content}</p>
                )}
                {item.finalPrompt ? (
                  <div className="composerMessageActions">
                    <button type="button" onClick={() => onUseFinalPrompt(item.finalPrompt)}>
                      <CornerDownLeft size={12} aria-hidden="true" />
                      <span>{t('composer.putIntoInput', '放入输入框')}</span>
                    </button>
                  </div>
                ) : null}
              </div>
            </article>
          ))}
        </div>
      ) : null}
    </div>
  );
});
