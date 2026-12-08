import { Check, RefreshCw, Server } from 'lucide-react';
import { platformModelSupports, platformPriceLabel } from '../providers/platformCatalog.js';

export function PlatformProviderPicker({ catalog, status, error, selectedId, onSelect, onRefresh, t = (key, fallback) => fallback || key }) {
  const hasProviders = Array.isArray(catalog?.providers) && catalog.providers.length > 0;
  if (status !== 'loading' && !error && !catalog?.creditsEnabled && !hasProviders) {
    return null;
  }
  const opLabels = {
    image: t('platform.opImage', '生图'),
    edit: t('platform.opEdit', '编辑'),
    video: t('platform.opVideo', '视频')
  };
  return <section className="providerLibrary" aria-label={t('platform.providerLabel', '平台供应商')}>
    <div className="providerLibraryHead"><strong>{t('platform.providerLabel', '平台供应商')}</strong><button type="button" className="iconButton" title={t('platform.refreshModels', '刷新平台模型')} aria-label={t('platform.refreshModels', '刷新平台模型')} disabled={status === 'loading'} onClick={onRefresh}><RefreshCw size={15} /></button></div>
    {error ? <p role="alert">{t('platform.loadFailed', '平台模型加载失败。')}<button type="button" onClick={onRefresh}>{t('platform.retry', '重试')}</button></p> : null}
    {status === 'loading' ? <p role="status">{t('platform.loading', '正在读取平台模型...')}</p> : null}
    {status === 'ready' && !catalog.creditsEnabled ? <p>{t('platform.creditsDisabled', '平台积分调用尚未开放。')}</p> : null}
    {status === 'ready' && catalog.creditsEnabled && !catalog.providers.length ? <p>{t('platform.noPublishedModels', '暂无已发布模型。')}</p> : null}
    <div className="providerLibraryList">{catalog.providers.map((provider) => <article className={`providerLibraryItem ${selectedId === provider.id ? 'isActive' : ''}`} key={provider.id}>
      <button type="button" className="providerLibraryItemMain" onClick={() => onSelect(provider)}>
        <span className="providerLibraryItemIcon"><Server size={15} /></span>
        <span className="providerLibraryItemText"><strong>{provider.name}</strong>{provider.models.slice(0, 3).map((model) => <small key={model.id}>{model.name || model.id} · {['image', 'edit', 'video'].filter((operation) => platformModelSupports(model, operation)).map((operation) => `${opLabels[operation]} ${platformPriceLabel(model, operation, 1, t)}`).join(' / ')}</small>)}{provider.models.length > 3 ? <small>{t('platform.moreModels', '另有 {count} 个模型', { count: provider.models.length - 3 })}</small> : null}</span>
        {selectedId === provider.id ? <span className="providerLibraryActive"><Check size={13} />{t('platform.inUse', '使用中')}</span> : null}
      </button>
    </article>)}</div>
  </section>;
}
