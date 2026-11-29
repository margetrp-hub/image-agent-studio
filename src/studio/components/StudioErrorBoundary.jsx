import React from 'react';

function sanitizeErrorDisplay(raw) {
  return String(raw || '')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, 'sk-[REDACTED]')
    .replace(/\bAIza[0-9A-Za-z_-]{12,}\b/g, 'AIza[REDACTED]')
    .replace(/([?&](?:key|token|access_token|api_key)=)[^&\s]+/gi, '$1[REDACTED]')
    .slice(0, 320);
}

function detectIsEnglish() {
  try {
    const lang = (typeof document !== 'undefined' && document.documentElement?.lang)
      || (typeof localStorage !== 'undefined' && localStorage.getItem('image-sub2api-studio-language'))
      || 'zh-CN';
    return String(lang).toLowerCase().startsWith('en');
  } catch {
    return false;
  }
}

function fallbackTranslate(t, key, zhText, enText) {
  if (typeof t === 'function') {
    const translated = t(key, zhText);
    if (translated && translated !== key) return translated;
  }
  return detectIsEnglish() ? enText : zhText;
}

export class StudioErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error: error || new Error('Unexpected UI error') };
  }

  componentDidCatch(error, info) {
    if (typeof this.props.onError === 'function') {
      this.props.onError(error, info);
    }
  }

  handleRetry = () => {
    this.setState({ error: null });
    this.props.onRetry?.();
  };

  handleRecoverCacheAndReload = () => {
    try {
      this.props.onClearCache?.();
    } catch {
      // Ignore storage cleanup errors when attempting self-recovery.
    }
    this.setState({ error: null });
    if (typeof window !== 'undefined' && window.location?.reload) {
      window.location.reload();
    }
  };

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;

    const { scope = 'panel', t } = this.props;
    const isRoot = scope === 'root';
    const isModal = scope === 'modal';

    const title = isRoot
      ? fallbackTranslate(t, 'errorBoundary.rootTitle', '工作台界面遇到异常', 'Workstation encountered an unexpected error')
      : isModal
        ? fallbackTranslate(t, 'errorBoundary.modalTitle', '弹窗模块加载失败', 'Dialog module failed to load')
        : fallbackTranslate(t, 'errorBoundary.panelTitle', '当前工作区渲染异常', 'Workspace panel encountered a render error');

    const hint = isRoot
      ? fallbackTranslate(
        t,
        'errorBoundary.rootHint',
        '可能是本地缓存快照损坏或版本更新后分包资源变化。你可以保留 API Key 并重置当前画布缓存，或直接刷新页面恢复。',
        'A cached snapshot may be corrupted or an updated asset chunk failed to load. You can reset the current session cache (keeping your API keys) or reload the page.'
      )
      : fallbackTranslate(
        t,
        'errorBoundary.panelHint',
        '你可以点击重试加载此区域，或刷新页面恢复最新版本。',
        'Click Retry to reload this view, or refresh the page if an update was just deployed.'
      );

    return (
      <div
        role="alert"
        style={{
          padding: isRoot ? '48px 24px' : '24px 20px',
          margin: isRoot ? '40px auto' : '12px auto',
          maxWidth: '520px',
          borderRadius: '14px',
          border: '1px solid var(--studio-border, rgba(148, 163, 184, 0.28))',
          background: 'var(--studio-surface-strong, #1b1e24)',
          color: 'var(--studio-text, #e6edf3)',
          boxShadow: '0 16px 40px rgba(0, 0, 0, 0.24)',
          fontFamily: 'system-ui, -apple-system, sans-serif',
          zIndex: isModal ? 1200 : undefined
        }}
      >
        <h2 style={{ margin: '0 0 8px', fontSize: '16px', fontWeight: 650, color: 'var(--studio-text-strong, #ffffff)' }}>
          {title}
        </h2>
        <p style={{ margin: '0 0 12px', fontSize: '13px', lineHeight: 1.55, color: 'var(--studio-muted, #9aa4b2)' }}>
          {hint}
        </p>
        {error?.message ? (
          <pre
            style={{
              margin: '0 0 16px',
              padding: '10px 12px',
              borderRadius: '8px',
              background: 'rgba(0, 0, 0, 0.22)',
              fontSize: '12px',
              lineHeight: 1.45,
              whiteSpace: 'pre-wrap',
              overflowWrap: 'anywhere',
              maxHeight: '120px',
              overflow: 'auto'
            }}
          >
            {sanitizeErrorDisplay(error.message)}
          </pre>
        ) : null}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px' }}>
          <button
            type="button"
            onClick={this.handleRetry}
            style={{
              padding: '8px 14px',
              borderRadius: '8px',
              border: 'none',
              background: 'var(--studio-primary, #1f8a7d)',
              color: 'var(--studio-on-primary, #ffffff)',
              fontWeight: 600,
              cursor: 'pointer'
            }}
          >
            {fallbackTranslate(t, 'errorBoundary.retry', '重新加载', 'Retry')}
          </button>
          {isRoot && typeof this.props.onClearCache === 'function' ? (
            <button
              type="button"
              onClick={this.handleRecoverCacheAndReload}
              style={{
                padding: '8px 14px',
                borderRadius: '8px',
                border: '1px solid var(--studio-border, rgba(148, 163, 184, 0.35))',
                background: 'transparent',
                color: 'var(--studio-text, #e6edf3)',
                fontWeight: 600,
                cursor: 'pointer'
              }}
            >
              {fallbackTranslate(t, 'errorBoundary.resetCache', '保留密钥并重置会话缓存', 'Reset session cache & reload')}
            </button>
          ) : null}
          {!isModal ? (
            <button
              type="button"
              onClick={() => typeof window !== 'undefined' && window.location?.reload?.()}
              style={{
                padding: '8px 14px',
                borderRadius: '8px',
                border: '1px solid var(--studio-border, rgba(148, 163, 184, 0.35))',
                background: 'transparent',
                color: 'var(--studio-text, #e6edf3)',
                fontWeight: 600,
                cursor: 'pointer'
              }}
            >
              {fallbackTranslate(t, 'errorBoundary.reloadPage', '刷新页面', 'Reload page')}
            </button>
          ) : null}
        </div>
      </div>
    );
  }
}
