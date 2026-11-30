import { isIP } from 'node:net';

export function normalizeIpAddress(raw = '') {
  const trimmed = String(raw || '').trim().toLowerCase();
  if (!trimmed) return '';
  if (trimmed.startsWith('[') && trimmed.includes(']')) {
    return trimmed.slice(1, trimmed.indexOf(']')).split('%')[0];
  }
  return trimmed.split('%')[0];
}

export function isLoopbackHostHeader(hostHeader = '') {
  const raw = String(hostHeader || '').trim().toLowerCase();
  if (!raw) return false;
  let hostOnly = '';
  if (raw.startsWith('[')) {
    const closeIdx = raw.indexOf(']');
    hostOnly = closeIdx > 0 ? raw.slice(1, closeIdx) : raw.slice(1);
  } else if (raw.indexOf(':') !== raw.lastIndexOf(':')) {
    hostOnly = raw;
  } else {
    hostOnly = raw.split(':')[0];
  }
  if (hostOnly === 'localhost' || hostOnly.endsWith('.localhost')) return true;
  const parsed = parseIpToBigInt(hostOnly);
  if (!parsed) return false;
  return parsed.family === 4
    ? (parsed.value >> 24n) === 127n
    : parsed.value === 1n;
}

export function hasNonLoopbackOrigin(origins = []) {
  for (const candidate of origins) {
    try {
      const parsed = new URL(String(candidate || '').trim());
      if (parsed.host && !isLoopbackHostHeader(parsed.host)) return true;
    } catch {
      // Ignore malformed origin entries.
    }
  }
  return false;
}

export function parseIpToBigInt(rawIp) {
  const ip = normalizeIpAddress(rawIp);
  const family = isIP(ip);
  if (family === 4) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
    const v4 = ((BigInt(parts[0]) << 24n) | (BigInt(parts[1]) << 16n) | (BigInt(parts[2]) << 8n) | BigInt(parts[3]));
    return { family: 4, value: v4 };
  }
  if (family === 6) {
    let addr = ip;
    const lastColon = addr.lastIndexOf(':');
    if (lastColon !== -1 && addr.slice(lastColon + 1).includes('.')) {
      const embedded = parseIpToBigInt(addr.slice(lastColon + 1));
      if (!embedded || embedded.family !== 4) return null;
      const hi = Number((embedded.value >> 16n) & 0xffffn).toString(16);
      const lo = Number(embedded.value & 0xffffn).toString(16);
      addr = `${addr.slice(0, lastColon)}:${hi}:${lo}`;
    }
    const halves = addr.split('::');
    if (halves.length > 2) return null;
    const left = halves[0] ? halves[0].split(':') : [];
    const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
    const missing = halves.length === 2 ? 8 - (left.length + right.length) : 0;
    if (missing < 0 || (halves.length === 1 && left.length !== 8)) return null;
    const hextets = [...left, ...Array(missing).fill('0'), ...right];
    if (hextets.length !== 8) return null;
    let v6 = 0n;
    for (const h of hextets) {
      if (!/^[0-9a-f]{1,4}$/i.test(h)) return null;
      v6 = (v6 << 16n) | BigInt(parseInt(h, 16));
    }
    // Unwrap IPv4-mapped IPv6 (::ffff:0:0/96, both dotted and hex forms) to IPv4 for Go parity.
    if ((v6 >> 32n) === 0xffffn) {
      return { family: 4, value: v6 & 0xffffffffn, mappedFromV6: true };
    }
    return { family: 6, value: v6 };
  }
  return null;
}

export function isIpInCidr(ip, cidr) {
  const [rawNet, rawPrefix] = String(cidr || '').split('/');
  const candParsed = parseIpToBigInt(ip);
  const netParsed = parseIpToBigInt(rawNet);
  if (!candParsed || !netParsed || candParsed.family !== netParsed.family) return false;
  let maxBits = netParsed.family === 4 ? 32 : 128;
  if (rawPrefix === undefined) return candParsed.value === netParsed.value;
  if (!/^\d+$/.test(rawPrefix.trim())) return false;
  let prefix = Number(rawPrefix);
  if (netParsed.mappedFromV6) {
    if (prefix < 96 || prefix > 128) return false;
    prefix -= 96;
  }
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > maxBits) return false;
  if (prefix === 0) return true;
  const shift = BigInt(maxBits - prefix);
  return (candParsed.value >> shift) === (netParsed.value >> shift);
}

export function isTrustedProxyIp(remoteAddress, trustedProxies = []) {
  const ip = normalizeIpAddress(remoteAddress);
  if (!ip || !trustedProxies.length) return false;
  return trustedProxies.some((entry) => isIpInCidr(ip, entry));
}

export function isLoopbackOrPrivateIp(remoteAddress) {
  const ip = normalizeIpAddress(remoteAddress);
  const parsed = parseIpToBigInt(ip);
  if (!parsed) return false;
  if (parsed.family === 4) {
    return isIpInCidr(ip, '127.0.0.0/8')
      || isIpInCidr(ip, '10.0.0.0/8')
      || isIpInCidr(ip, '172.16.0.0/12')
      || isIpInCidr(ip, '192.168.0.0/16');
  }
  return isIpInCidr(ip, '::1/128') || isIpInCidr(ip, 'fc00::/7') || isIpInCidr(ip, 'fe80::/10');
}

export function isLoopbackOrigin(origin) {
  try {
    const parsed = new URL(String(origin || '').trim());
    return Boolean(parsed.host && isLoopbackHostHeader(parsed.host));
  } catch {
    return false;
  }
}

export function clientIpFromRequest(req, trustedProxies = []) {
  const rawRemote = String(req?.socket?.remoteAddress || 'unknown').trim();
  const remoteIp = normalizeIpAddress(rawRemote);
  if (!parseIpToBigInt(remoteIp) || !isTrustedProxyIp(remoteIp, trustedProxies)) {
    return (remoteIp || rawRemote || 'unknown').slice(0, 120);
  }
  const xffRaw = String(req?.headers?.['x-forwarded-for'] || '').trim();
  if (xffRaw) {
    const chain = xffRaw.split(',').map((item) => normalizeIpAddress(item)).filter(Boolean);
    for (let i = chain.length - 1; i >= 0; i -= 1) {
      const cand = chain[i];
      if (!parseIpToBigInt(cand)) break;
      if (!isTrustedProxyIp(cand, trustedProxies)) return cand.slice(0, 120);
    }
  }
  const realIp = normalizeIpAddress(String(req?.headers?.['x-real-ip'] || ''));
  if (parseIpToBigInt(realIp)) return realIp.slice(0, 120);
  return remoteIp.slice(0, 120);
}

export function evaluateCors(req, { authMode, allowedOrigins = [], trustedProxies = [] } = {}) {
  const origin = String(req?.headers?.origin || '').trim().replace(/\/+$/, '');
  const trustedProxy = isTrustedProxyIp(req?.socket?.remoteAddress, trustedProxies);
  const forwardedProto = trustedProxy ? String(req?.headers?.['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase() : '';
  const host = String(req?.headers?.host || '').trim();
  const reqScheme = (trustedProxy && (forwardedProto === 'http' || forwardedProto === 'https'))
    ? forwardedProto
    : (req?.socket?.encrypted ? 'https' : 'http');

  const originLower = origin.toLowerCase();
  const expectedSameOrigin = host ? `${reqScheme}://${host}`.toLowerCase() : '';
  const explicitAllowed = Boolean(origin && allowedOrigins.some((candidate) => String(candidate || '').trim().replace(/\/+$/, '').toLowerCase() === originLower));
  const sameHostAllowed = Boolean(expectedSameOrigin && originLower === expectedSameOrigin)
    && (authMode !== 'local' || !allowedOrigins.length || isLoopbackOrigin(origin));
  const allowOrigin = !origin || explicitAllowed || sameHostAllowed ? origin : '';
  return {
    allowOrigin,
    allowed: Boolean(!origin || allowOrigin)
  };
}

export function isProtectedNodeJob(job, activeStatuses) {
  if (!job || typeof job !== 'object') return false;
  const status = String(job.status || '').trim().toLowerCase();
  if (activeStatuses?.has(status) || status === 'running' || status === 'reserving') return true;
  if (job.billing && typeof job.billing === 'object') {
    if (job.billing.refundPending === true) return true;
    if (String(job.billing.status || '').trim().toLowerCase() === 'reserving') return true;
  }
  return false;
}

export function truncateNodeJobsPreservingProtected(jobs, limit, activeStatuses) {
  if (!Array.isArray(jobs) || limit <= 0 || jobs.length <= limit) return jobs;
  let protectedCount = 0;
  for (const job of jobs) {
    if (isProtectedNodeJob(job, activeStatuses)) protectedCount += 1;
  }
  let remainingSlots = Math.max(0, limit - protectedCount);
  const kept = [];
  for (const job of jobs) {
    if (isProtectedNodeJob(job, activeStatuses)) {
      kept.push(job);
    } else if (remainingSlots > 0) {
      kept.push(job);
      remainingSlots -= 1;
    }
  }
  return kept;
}
