const SENSITIVE_HEADER_KEYS = new Set([
  'authorization',
  'cookie',
  'x-api-key',
  'x-cron-secret',
]);

const SENSITIVE_BODY_KEYS = new Set([
  'password',
  'token',
  'access_token',
  'refresh_token',
  'secret',
  'authorization',
  'code',
  'familycode',
  'useremail',
  'email',
]);

export function sanitizeHeadersForLog(headers: Record<string, unknown> = {}) {
  const sanitized: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(headers)) {
    if (SENSITIVE_HEADER_KEYS.has(key.toLowerCase())) {
      sanitized[key] = '[REDACTED]';
      continue;
    }

    sanitized[key] = value;
  }

  return sanitized;
}

export const DEV_API_SLOW_REQUEST_MS = 500;

export function shouldLogDevApiResponseBody(statusCode: number, durationMs: number) {
  return statusCode >= 400 || durationMs >= DEV_API_SLOW_REQUEST_MS;
}

export function formatDevApiResponseLogSuffix(statusCode: number, durationMs: number, responseBody: unknown) {
  if (!shouldLogDevApiResponseBody(statusCode, durationMs) || responseBody === undefined) {
    return '';
  }

  return ` :: ${JSON.stringify(sanitizeBodyForLog(responseBody))}`;
}

export function sanitizeBodyForLog(body: unknown): unknown {
  if (body === undefined || body === null) {
    return body;
  }

  if (typeof body !== 'object') {
    return '[REDACTED]';
  }

  if (Array.isArray(body)) {
    return body.map((entry) => sanitizeBodyForLog(entry));
  }

  const sanitized: Record<string, unknown> = { ...body };

  for (const key of Object.keys(sanitized)) {
    if (SENSITIVE_BODY_KEYS.has(key.toLowerCase())) {
      sanitized[key] = '[REDACTED]';
      continue;
    }

    if (typeof sanitized[key] === 'object' && sanitized[key] !== null) {
      sanitized[key] = sanitizeBodyForLog(sanitized[key]);
    }
  }

  return sanitized;
}
