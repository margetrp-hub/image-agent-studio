export function sanitizeErrorDisplay(raw, maxLength = 320) {
  return String(raw || '')
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, '$1 [REDACTED]')
    .replace(/\b(sk|rk|pk)-[A-Za-z0-9_-]{8,}\b/g, '$1-[REDACTED]')
    .replace(/\bAIza[0-9A-Za-z_-]{12,}\b/g, '[REDACTED_API_KEY]')
    .replace(/(x-goog-api-key[:=\s]+['"]?)[^\s,;"']+/gi, '$1[REDACTED]')
    .replace(/([?&]key=)([^&\s#" '<>]+)/gi, '$1[REDACTED]')
    .replace(/((?:api[_-]?key|apikey|access[_-]?token|refresh[_-]?token|client[_-]?secret|secret|password|token)=)([^&\s#" '<>]+)/gi, '$1[REDACTED]')
    .slice(0, maxLength);
}
