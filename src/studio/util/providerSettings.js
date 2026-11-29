// Provider/key display helpers shared between studio.jsx and the extracted
// settings UI. Pure functions — no React, no DOM.

import { getConfiguredBaseUrls } from '../../aiGatewayClient.js';
import { getImageProvider } from '../providers/index.js';

export function maskApiKey(value) {
  const key = String(value || '').trim();
  if (!key) return '';
  if (/[*•]/.test(key) || key.includes('...')) return key;
  if (key.length <= 8) return `${key.slice(0, 2)}...${key.slice(-2)}`;
  return `${key.slice(0, 6)}...${key.slice(-4)}`;
}

export function apiKeyDisplay(apiKey) {
  const display = apiKey?.displayKey || apiKey?.key || apiKey?.plain || apiKey?.mask;
  return display ? maskApiKey(display) : apiKey?.name || '';
}

export function apiKeyMeta(apiKey) {
  const scope = apiKey?.scope || 'Default';
  const status = apiKey?.status === 1 || String(apiKey?.status || '').toLowerCase() === 'active' ? 'Active' : apiKey?.status || 'Active';
  return `${status} · ${scope}`;
}

export function usesGatewayAccount(settings) {
  return settings?.apiKeySource === 'gateway';
}

export function defaultProviderGatewayBaseUrl(settings) {
  if (settings?.providerId === 'official-openai') return 'https://api.openai.com/v1';
  return getConfiguredBaseUrls().gatewayBaseUrl;
}

export function providerLabel(settings, apiKey, t = (key, fallback) => fallback || key) {
  if (settings.apiKeySource === 'platform') return settings.providerName || t('platform.providerLabel', '平台供应商');
  const provider = getImageProvider(settings.providerId, settings.apiKeySource);
  const localizedProvider = provider ? t(`providers.${provider.id}`, provider.label) : '';
  if (settings.apiKeySource === 'manual') return localizedProvider || (settings.manualGatewayBaseUrl ? t('rail.customProvider', 'Custom API') : 'Manual provider');
  if (settings.apiKeySource === 'linked') return settings.providerName || t('settings.boundProvider', '绑定供应商');
  return apiKey?.name || localizedProvider || 'Gateway Account';
}
