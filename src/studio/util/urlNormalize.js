const ENDPOINT_SUFFIX_PATTERNS = [
  /\/v1\/images\/generations$/i,
  /\/v1\/images\/edits$/i,
  /\/v1\/images\/variations$/i,
  /\/v1\/chat\/completions$/i,
  /\/v1\/responses$/i,
  /\/v1\/models$/i,
  /\/v1\/videos$/i,
  /\/images\/generations$/i,
  /\/images\/edits$/i,
  /\/chat\/completions$/i,
  /\/models$/i,
  /\/v1beta\/models(?:\/[^/?#]+(?::[A-Za-z0-9_]+)?)?$/i,
  /\/v1beta$/i
];

function isLoopbackOrLocalHost(hostname) {
  const host = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return false;
  if (host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0' || host === '::1') return true;
  if (host.endsWith('.local') || host.endsWith('.localhost')) return true;
  if (/^10\./.test(host) || /^192\.168\./.test(host) || /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)) return true;
  return false;
}

/**
 * Normalizes a user-pasted provider URL: trims quotes/whitespace, infers http(s),
 * strips full endpoint tails (like /v1/images/generations), and strips query/hash.
 */
export function normalizeProviderEndpoint(raw, providerId = '') {
  const original = String(raw || '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/\u3000/g, ' ')
    .trim();
  if (!original) return { url: '', corrected: false, reason: '' };

  let candidate = original.replace(/^["'`]+|["'`]+$/g, '').trim();
  const reasons = [];

  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(candidate)) {
    const firstSeg = candidate.split(/[/?#]/)[0].split(':')[0];
    if (/^[a-zA-Z0-9.-]+$/.test(firstSeg) && (firstSeg.includes('.') || firstSeg === 'localhost')) {
      const scheme = isLoopbackOrLocalHost(firstSeg) ? 'http://' : 'https://';
      candidate = scheme + candidate;
      reasons.push('added_scheme');
    } else {
      return { url: candidate, corrected: false, reason: '' };
    }
  }

  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    return { url: candidate, corrected: false, reason: '' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { url: candidate, corrected: false, reason: '' };
  }

  if (parsed.search || parsed.hash) {
    parsed.search = '';
    parsed.hash = '';
    reasons.push('stripped_query');
  }

  let path = parsed.pathname.replace(/\/+$/, '');
  const beforePath = path;

  if (providerId === 'gemini-compatible') {
    path = path.replace(/\/v1beta(?:\/models(?:\/.*)?)?$/i, '').replace(/\/v1$/i, '');
  } else {
    for (const pattern of ENDPOINT_SUFFIX_PATTERNS) {
      if (pattern.test(path)) {
        const stripped = path.replace(pattern, '');
        const keepV1 = /^\/v1\//i.test(path.slice(stripped.length));
        path = keepV1 ? `${stripped}/v1` : stripped;
        break;
      }
    }
  }

  if (path !== beforePath) {
    reasons.push('trimmed_endpoint_path');
  }

  const normalized = `${parsed.protocol}//${parsed.host}${path}`;
  return {
    url: normalized,
    corrected: normalized !== original,
    reason: reasons[0] || ''
  };
}
