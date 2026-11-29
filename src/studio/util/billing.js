// Billing & usage display formatters — pure functions that translate the
// assorted backend billing/usage payload shapes (points, tokens, cost,
// quota, free-form billing objects) into localized display strings.
// No React, no DOM; safe to unit-test and reuse from any UI surface that
// needs to show what a generation cost or what a model charges.

import { normalizeCount } from './imageOptions.js';
import { platformPriceLabel } from '../providers/platformCatalog.js';

function activeNumberLocale(language = '') {
  const resolved = String(language || (typeof document !== 'undefined' ? document.documentElement?.lang : '') || 'zh-CN');
  return resolved.toLowerCase().startsWith('en') ? 'en-US' : 'zh-CN';
}

export function formatUsageValue(value, t = null, language = '') {
  if (value === undefined || value === null || value === '') {
    return typeof t === 'function' ? t('statusMessages.usageUnavailable', '后台未返回') : '后台未返回';
  }
  if (typeof value === 'number' && Number.isFinite(value)) return value.toLocaleString(activeNumberLocale(language));
  return String(value);
}

export function pointValue(value, language = '') {
  const number = Number(value);
  if (!Number.isFinite(number)) return '';
  return (number / 100).toLocaleString(activeNumberLocale(language), { maximumFractionDigits: 2 });
}

export function modelBillingLabel(model, count = 1, t = (key, fallback) => fallback || key) {
  if (model?.platformProviderId) return platformPriceLabel(model, model.billingOperation || 'image', count, t);
  const raw = model?.raw || model || {};
  const unitPoints = raw.unit_points ?? raw.unitPoints;
  const inputPoints = raw.input_unit_points ?? raw.inputUnitPoints;
  const outputPoints = raw.output_unit_points ?? raw.outputUnitPoints;
  if (unitPoints !== undefined && unitPoints !== null) {
    const unit = pointValue(unitPoints);
    const total = pointValue(Number(unitPoints) * normalizeCount(count));
    return Number(unitPoints) > 0
      ? t('params.billingPointsPerImage', '{unit} 点/张，预估 {total} 点', { unit, total })
      : t('params.billingBackendModel', '后台按模型结算');
  }
  if (inputPoints !== undefined || outputPoints !== undefined) {
    return t('params.billingInputOutput', '输入 {input} 点/1K，输出 {output} 点/1K', {
      input: pointValue(inputPoints || 0),
      output: pointValue(outputPoints || 0)
    });
  }
  const value = raw.price || raw.pricing || raw.unit_price || raw.input_price || raw.output_price || raw.quota || raw.cost || raw.billing || raw.billing_mode;
  if (!value) return t('params.billingActual', '以后台实际扣费为准');
  if (typeof value === 'object') return Object.entries(value).map(([key, item]) => `${key}: ${item}`).join(' / ');
  return String(value);
}

export function modelBillingUnitLabel(model, unitLabel = '张', count = 1, t = (key, fallback) => fallback || key) {
  const label = modelBillingLabel(model, count, t);
  return unitLabel === '张' ? label : label.replaceAll('/张', `/${unitLabel}`).replaceAll('/image', `/${unitLabel}`);
}

export function payloadUsageSummary(payload, t = null) {
  const usage = payload?.usage || payload?.response?.usage || payload?.billing || payload?.cost || payload?.metadata?.usage;
  if (!usage) return '';
  if (typeof usage === 'string') return usage;
  if (typeof usage === 'number') {
    const val = pointValue(usage);
    return typeof t === 'function' ? t('statusMessages.usageConsumed', '本次消费 {value} 点', { value: val }) : `本次消费 ${val} 点`;
  }
  const parts = [];
  const pointsTotal = usage.total_points ?? usage.points ?? usage.totalPoint;
  const costPoints = usage.total_cost ?? usage.cost_points ?? usage.costPoints;
  const total = pointsTotal ?? (costPoints !== undefined ? pointValue(costPoints) : undefined) ?? usage.total ?? usage.total_tokens ?? usage.amount ?? usage.cost ?? usage.credits;
  const input = usage.input_tokens || usage.prompt_tokens || usage.input;
  const output = usage.output_tokens || usage.completion_tokens || usage.output;
  if (total !== undefined) {
    const formattedTotal = `${formatUsageValue(total, t)}${(pointsTotal !== undefined || costPoints !== undefined) ? (typeof t === 'function' ? t('statusMessages.usagePointsSuffix', ' 点') : ' 点') : ''}`;
    parts.push(typeof t === 'function' ? t('statusMessages.usageTotal', '合计 {value}', { value: formattedTotal }) : `合计 ${formattedTotal}`);
  }
  if (input !== undefined) {
    const formattedInput = formatUsageValue(input, t);
    parts.push(typeof t === 'function' ? t('statusMessages.usageInput', '输入 {value}', { value: formattedInput }) : `输入 ${formattedInput}`);
  }
  if (output !== undefined) {
    const formattedOutput = formatUsageValue(output, t);
    parts.push(typeof t === 'function' ? t('statusMessages.usageOutput', '输出 {value}', { value: formattedOutput }) : `输出 ${formattedOutput}`);
  }
  const joiner = (typeof document !== 'undefined' && String(document.documentElement?.lang || '').toLowerCase().startsWith('en')) ? ', ' : '，';
  return parts.join(joiner);
}
