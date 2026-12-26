import type { IncomingHttpHeaders } from 'node:http';
import type { z } from 'zod';
import { familyIdRequestSchema, formatValidationError } from '../../shared/api-validation.js';
import { snapshotETag } from '../../shared/snapshot-etag.js';

export interface ApiRequest {
  headers: IncomingHttpHeaders;
  method: string;
  url: string;
  body?: unknown;
  apiRequestId?: string;
  apiTimings?: { stage: string; durationMs: number }[];
  apiTimingHeadersApplied?: boolean;
}

export interface ApiResponse {
  statusCode: number;
  setHeader(name: string, value: string): unknown;
  status(code: number): ApiResponse;
  json(body: unknown): unknown;
  end(): unknown;
  once?(event: 'finish', listener: () => void): unknown;
}

// Called only after the authenticated family read, including on serverless
// runtimes where Express doesn't supply conditional responses.
export async function sendSnapshot(req: ApiRequest, res: ApiResponse, userId: string, data: unknown) {
  const tag = await snapshotETag(userId, req.url, JSON.stringify(data));
  res.setHeader('ETag', tag);
  if (req.headers['if-none-match'] === tag) return res.status(304).end();
  return res.status(200).json(data);
}

export function bodyFamilyId(body: unknown) {
  return body && typeof body === 'object' && 'familyId' in body ? body.familyId : undefined;
}

// Driver errors may contain SQL parameters. Log only known diagnostic codes.
export function safeErrorCode(error: unknown) {
  const cause = error instanceof Error ? error.cause : undefined;
  const diagnostic = cause && typeof cause === 'object' && 'code' in cause ? cause : error;
  const code = diagnostic && typeof diagnostic === 'object' && 'code' in diagnostic ? diagnostic.code : undefined;
  return typeof code === 'string' && /^(?:[0-9A-Z]{5}|ECONNRESET|ECONNREFUSED|ETIMEDOUT)$/.test(code)
    ? code : undefined;
}

export class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = 'HttpError';
  }
}

export function parseRequestBody<S extends z.ZodTypeAny>(schema: S, body: unknown): z.output<S> {
  const result = schema.safeParse(body ?? {});
  if (!result.success) {
    throw new HttpError(400, formatValidationError(result.error));
  }
  return result.data;
}

export function requireFamilyId(familyId: unknown) {
  return parseRequestBody(familyIdRequestSchema, { familyId }).familyId;
}

export function requireItemId(value: string) {
  if (!/^[1-9]\d{0,9}$/.test(value) || Number(value) > 2147483647) {
    throw new HttpError(400, 'Invalid grocery item ID');
  }
  return Number(value);
}

export function isProduction() {
  return process.env.NODE_ENV === 'production';
}

export function assertCronAuthorized(req: ApiRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    if (isProduction()) {
      throw new HttpError(503, 'Keepalive not configured');
    }
    return;
  }

  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.substring(7) : '';
  if (token !== secret) {
    throw new HttpError(401, 'Unauthorized');
  }
}

const LOCAL_ORIGIN_PREFIXES = ['http://localhost:', 'http://127.0.0.1:'];

function getAllowedOrigins() {
  const configured = (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);

  if (process.env.VERCEL_URL) {
    configured.push(`https://${process.env.VERCEL_URL}`);
  }

  return [...new Set(configured)];
}

export function applyCorsHeaders(req: ApiRequest, res: ApiResponse) {
  const origin = req.headers.origin;
  const isDev = process.env.NODE_ENV !== 'production';
  const isLocalOrigin = origin && LOCAL_ORIGIN_PREFIXES.some((prefix) => origin.startsWith(prefix));
  const isConfiguredOrigin = origin && getAllowedOrigins().includes(origin);

  if (origin && (isLocalOrigin && isDev || isConfiguredOrigin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }

  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, PATCH, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Expose-Headers', 'Server-Timing, X-API-Timing, X-Request-Id');
}

export function getRequestId(req: ApiRequest) {
  if (!req.apiRequestId) {
    const header = req.headers['x-vercel-id'] || req.headers['x-request-id'];
    req.apiRequestId = (typeof header === 'string' && /^[a-zA-Z0-9._:-]{1,128}$/.test(header) && header)
      || `local-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }

  return req.apiRequestId;
}

function getRequestRoute(req: ApiRequest) {
  return new URL(req.url, 'http://localhost').pathname;
}

export function logApiStage(req: ApiRequest, stage: string, startedAt: number, details: Record<string, unknown> = {}) {
  const durationMs = Date.now() - startedAt;
  req.apiTimings ??= [];
  req.apiTimings.push({ stage, durationMs });

  console.log(JSON.stringify({
    level: 'info',
    message: 'api_stage_completed',
    requestId: getRequestId(req),
    route: getRequestRoute(req),
    stage,
    duration_ms: durationMs,
    region: process.env.VERCEL_REGION || null,
    ...details,
  }));
}

function applyApiTimingHeaders(req: ApiRequest, res: ApiResponse, totalStartedAt: number) {
  if (req.apiTimingHeadersApplied) {
    return;
  }
  req.apiTimingHeadersApplied = true;

  const timings = [...(req.apiTimings ?? [])];
  timings.push({ stage: 'total', durationMs: Date.now() - totalStartedAt });

  res.setHeader('X-Request-Id', getRequestId(req));
  const timingHeader = timings
    .map(({ stage, durationMs }) => `${stage.replace(/[^a-zA-Z0-9_-]/g, '_')};dur=${durationMs}`)
    .join(', ');
  res.setHeader('Server-Timing', timingHeader);
  // Vercel may consume Server-Timing at its proxy. Keep a namespaced mirror
  // so browser diagnostics can still correlate API stages in production.
  res.setHeader('X-API-Timing', timingHeader);
}

export function instrumentApiResponse(req: ApiRequest, res: ApiResponse, requestStartedAt: number) {
  const originalJson = res.json.bind(res);
  const originalEnd = res.end.bind(res);

  res.json = (body) => {
    applyApiTimingHeaders(req, res, requestStartedAt);
    return originalJson(body);
  };
  res.end = (...args) => {
    applyApiTimingHeaders(req, res, requestStartedAt);
    return originalEnd(...args);
  };
}
