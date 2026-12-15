// Central API router that handles all API routes
import { createClient } from '@supabase/supabase-js';
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { sql, eq, and, count, inArray, asc, desc, max, isNull, or, isNotNull, ne } from "drizzle-orm";
import {
  generateFamilyCode,
  checkJoinRateLimit,
  normalizeFamilyCode,
} from "../shared/join-security.js";
import {
  createFamilyRequestSchema,
  joinFamilyRequestSchema,
  familyIdRequestSchema,
  createGroceryItemRequestSchema,
  updateGroceryItemRequestSchema,
  reorderGroceryItemsRequestSchema,
  cleanupDuplicatesRequestSchema,
  renameFamilyRequestSchema,
  transferAdminRequestSchema,
  formatValidationError,
} from "../shared/api-validation.js";

// Driver errors may contain SQL parameters. Log only known diagnostic codes.
function safeErrorCode(error) {
  const code = error?.cause?.code ?? error?.code;
  return typeof code === 'string' && /^(?:[0-9A-Z]{5}|ECONNRESET|ECONNREFUSED|ETIMEDOUT)$/.test(code)
    ? code : undefined;
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.isHttpError = true;
  }
}

function parseRequestBody(schema, body) {
  const result = schema.safeParse(body ?? {});
  if (!result.success) {
    throw new HttpError(400, formatValidationError(result.error));
  }
  return result.data;
}

function requireFamilyId(familyId) {
  return parseRequestBody(familyIdRequestSchema, { familyId }).familyId;
}

function requireItemId(value) {
  if (!/^[1-9]\d{0,9}$/.test(value) || Number(value) > 2147483647) {
    throw new HttpError(400, 'Invalid grocery item ID');
  }
  return Number(value);
}

function isProduction() {
  return process.env.NODE_ENV === 'production';
}

function assertCronAuthorized(req) {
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

// Import schema from shared directory
import { groceryItems, families, familyMembers } from "../shared/schema.js";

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

function applyCorsHeaders(req, res) {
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

function getRequestId(req) {
  if (!req.apiRequestId) {
    req.apiRequestId = req.headers['x-vercel-id']
      || req.headers['x-request-id']
      || `local-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }

  return req.apiRequestId;
}

function getRequestRoute(req) {
  return new URL(req.url, `http://${req.headers.host || 'localhost'}`).pathname;
}

function logApiStage(req, stage, startedAt, details = {}) {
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

function applyApiTimingHeaders(req, res, totalStartedAt) {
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

function instrumentApiResponse(req, res, requestStartedAt) {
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

/** @param {{ excludeUserId?: string }} [options] */
async function countFamilyAdmins(database, familyId, options = {}) {
  const { excludeUserId } = options;
  const conditions = [
    eq(familyMembers.familyId, familyId),
    eq(familyMembers.role, 'admin'),
  ];

  if (excludeUserId) {
    conditions.push(ne(familyMembers.userId, excludeUserId));
  }

  const [result] = await database
    .select({ value: count() })
    .from(familyMembers)
    .where(and(...conditions));

  return Number(result?.value ?? 0);
}

/** @param {{ excludeUserId?: string }} [options] */
async function countFamilyMembers(database, familyId, options = {}) {
  const { excludeUserId } = options;
  const conditions = [eq(familyMembers.familyId, familyId)];

  if (excludeUserId) {
    conditions.push(ne(familyMembers.userId, excludeUserId));
  }

  const [result] = await database
    .select({ value: count() })
    .from(familyMembers)
    .where(and(...conditions));

  return Number(result?.value ?? 0);
}

async function resolveAddedByDisplayName(database, familyId, userId) {
  const [member] = await database
    .select({ userName: familyMembers.userName, userEmail: familyMembers.userEmail })
    .from(familyMembers)
    .where(and(
      eq(familyMembers.familyId, familyId),
      eq(familyMembers.userId, userId),
    ))
    .limit(1);

  return member?.userName
    || member?.userEmail?.split('@')[0]
    || userId;
}

function looksLikeAuthUserId(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

function resolveDenormalizedAddedByName(existingName, displayName) {
  if (existingName) {
    return existingName;
  }

  return looksLikeAuthUserId(displayName) ? null : displayName;
}

function resolveMemberDisplayName(member, user) {
  return member?.userName
    || user?.name
    || user?.email?.split('@')[0]
    || 'Onbekend';
}

function mapGroceryItemResponse(row, nameByUserId) {
  const displayName = row.addedByName
    ?? nameByUserId.get(row.addedByUserId)
    ?? row.addedByUserId;

  return {
    id: row.id,
    name: row.name,
    quantity: row.quantity,
    unit: row.unit,
    notes: row.notes,
    completed: row.completed,
    addedBy: displayName,
    addedByName: row.addedByName ?? nameByUserId.get(row.addedByUserId) ?? null,
    familyId: row.familyId,
    addedAt: row.addedAt,
    sortOrder: row.sortOrder,
    completedAt: row.completedAt,
    archivedAt: row.archivedAt,
    createdAt: row.createdAt,
  };
}

async function formatGroceryItemAddedBy(database, familyId, item, userFamily, user) {
  if (item.addedByName) {
    return item.addedByName;
  }

  if (item.addedBy === user.id) {
    return resolveMemberDisplayName(userFamily, user);
  }

  const addedBy = await resolveAddedByDisplayName(database, familyId, item.addedBy);
  return addedBy;
}

async function resolveGroceryRows(database, familyId, rows) {
  const userIds = [...new Set(rows.filter((row) => row.addedByName == null).map((row) => row.addedByUserId))];
  if (!userIds.length) {
    const noFallbacks = new Map();
    return rows.map((row) => mapGroceryItemResponse(row, noFallbacks));
  }

  const members = await database
    .select({
      userId: familyMembers.userId,
      userName: familyMembers.userName,
      userEmail: familyMembers.userEmail,
    })
    .from(familyMembers)
    .where(and(
      eq(familyMembers.familyId, familyId),
      inArray(familyMembers.userId, userIds),
    ));

  const nameByUserId = new Map(
    members.map((member) => [
      member.userId,
      member.userName ?? member.userEmail?.split('@')[0] ?? member.userId,
    ]),
  );

  return rows.map((row) => mapGroceryItemResponse(row, nameByUserId));
}

async function fetchGroceryItemsForFamily(database, familyId) {
  const rows = await database
    .select({
      id: groceryItems.id,
      name: groceryItems.name,
      quantity: groceryItems.quantity,
      unit: groceryItems.unit,
      notes: groceryItems.notes,
      completed: groceryItems.completed,
      addedByUserId: groceryItems.addedBy,
      addedByName: groceryItems.addedByName,
      familyId: groceryItems.familyId,
      addedAt: groceryItems.addedAt,
      sortOrder: groceryItems.sortOrder,
      completedAt: groceryItems.completedAt,
      archivedAt: groceryItems.archivedAt,
      createdAt: groceryItems.createdAt,
    })
    .from(groceryItems)
    .where(and(
      eq(groceryItems.familyId, familyId),
      isNull(groceryItems.archivedAt),
    ))
    .orderBy(asc(groceryItems.sortOrder), asc(groceryItems.addedAt));

  return resolveGroceryRows(database, familyId, rows);
}

async function fetchGroceryHistoryForFamily(database, familyId, limit = 100) {
  const rows = await database
    .select({
      id: groceryItems.id,
      name: groceryItems.name,
      quantity: groceryItems.quantity,
      unit: groceryItems.unit,
      notes: groceryItems.notes,
      completed: groceryItems.completed,
      addedByUserId: groceryItems.addedBy,
      addedByName: groceryItems.addedByName,
      familyId: groceryItems.familyId,
      addedAt: groceryItems.addedAt,
      sortOrder: groceryItems.sortOrder,
      completedAt: groceryItems.completedAt,
      archivedAt: groceryItems.archivedAt,
      createdAt: groceryItems.createdAt,
    })
    .from(groceryItems)
    .where(and(
      eq(groceryItems.familyId, familyId),
      or(
        isNotNull(groceryItems.archivedAt),
        eq(groceryItems.completed, true),
      ),
    ))
    .orderBy(desc(groceryItems.completedAt), desc(groceryItems.archivedAt), desc(groceryItems.addedAt))
    .limit(limit);

  return resolveGroceryRows(database, familyId, rows);
}

// Database setup for serverless environment
let db = null;
let pool = null;

async function getDatabase() {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is required");
  }

  if (!db) {
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: 3,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 5_000,
      allowExitOnIdle: true,
    });
    pool.on('error', (error) => {
      console.error(JSON.stringify({
        level: 'error',
        message: 'database_pool_error',
        code: safeErrorCode(error),
        region: process.env.VERCEL_REGION || null,
      }));
    });
    db = drizzle(pool);
  }

  return db;
}

// Supabase setup
let supabase = null;
let supabaseService = null;

function getSupabaseClient() {
  if (!supabase) {
    if (!process.env.SUPABASE_URL || !process.env.SUPABASE_ANON_KEY) {
      throw new Error('Missing Supabase environment variables');
    }
    supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY);
  }
  return supabase;
}

function getSupabaseServiceClient() {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return null;
  }

  if (!supabaseService) {
    supabaseService = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false },
    });
  }

  return supabaseService;
}

const AUTH_CACHE_TTL_MS = 60_000;
const AUTH_CACHE_MAX_SIZE = 500;
const authUserCache = new Map();

function parseJwtPayload(token) {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) {
      return null;
    }

    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    return payload && typeof payload === 'object' ? payload : null;
  } catch {
    return null;
  }
}

function isJwtStillValid(token) {
  const payload = parseJwtPayload(token);
  if (!payload?.exp) {
    return false;
  }

  return payload.exp * 1000 > Date.now();
}

function getCachedAuthUser(token) {
  const cached = authUserCache.get(token);
  if (!cached) {
    return null;
  }

  if (Date.now() - cached.cachedAt > AUTH_CACHE_TTL_MS || !isJwtStillValid(token)) {
    authUserCache.delete(token);
    return null;
  }

  return cached.user;
}

function setCachedAuthUser(token, user) {
  if (authUserCache.size >= AUTH_CACHE_MAX_SIZE) {
    const oldestToken = authUserCache.keys().next().value;
    if (oldestToken) {
      authUserCache.delete(oldestToken);
    }
  }

  authUserCache.set(token, { user, cachedAt: Date.now() });
}

// Authentication helper
async function authenticateUser(req) {
  const authStartedAt = Date.now();
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new HttpError(401, 'No authorization token provided');
  }

  const token = authHeader.substring(7);
  const cachedUser = getCachedAuthUser(token);
  if (cachedUser) {
    logApiStage(req, 'auth', authStartedAt, { cache: 'hit' });
    return cachedUser;
  }

  const supabaseClient = getSupabaseClient();
  const { data, error } = await supabaseClient.auth.getClaims(token);
  const claims = data?.claims;

  if (error || !claims?.sub) {
    throw new HttpError(401, 'Invalid or expired token');
  }

  const email = typeof claims.email === 'string' ? claims.email : null;
  const metadata = claims.user_metadata && typeof claims.user_metadata === 'object'
    ? claims.user_metadata
    : {};

  const authenticatedUser = {
    id: claims.sub,
    email,
    name: metadata.name
      || metadata.user_name
      || metadata.full_name
      || email?.split('@')[0],
  };

  setCachedAuthUser(token, authenticatedUser);
  logApiStage(req, 'auth', authStartedAt, {
    cache: 'miss',
    algorithm: data.header?.alg || null,
  });
  return authenticatedUser;
}

// Helper function to generate unique family codes
async function generateUniqueFamilyCode(database) {
  let attempts = 0;
  const maxAttempts = 10;

  while (attempts < maxAttempts) {
    const code = generateFamilyCode();

    // Check if code already exists
    const [existingFamily] = await database
      .select()
      .from(families)
      .where(eq(families.code, code))
      .limit(1);

    if (!existingFamily) {
      return code; // Found unique code
    }

    attempts++;
  }

  // If we couldn't generate a unique code after max attempts
  throw new Error('Unable to generate unique family code');
}

// Main handler function
async function handler(req, res) {
  const requestStartedAt = Date.now();
  let isKeepalive = false;
  try {
    res.setHeader('Cache-Control', 'private, no-store');
    applyCorsHeaders(req, res);
    instrumentApiResponse(req, res, requestStartedAt);

    // Handle preflight requests
    if (req.method === 'OPTIONS') {
      return res.status(200).end();
    }

    const { url, method } = req;
    const pathname = new URL(url, `http://${req.headers.host}`).pathname;

    // Remove /api prefix if present
    const apiPath = pathname.replace(/^\/api(?=\/)/, '');
    isKeepalive = apiPath === '/cron/keepalive';

    console.log(JSON.stringify({
      level: 'info',
      message: 'api_request_started',
      requestId: getRequestId(req),
      method,
      route: apiPath,
      region: process.env.VERCEL_REGION || null,
    }));

    if (typeof res.once === 'function') {
      res.once('finish', () => {
        console.log(JSON.stringify({
          level: 'info',
          message: 'api_request_completed',
          requestId: getRequestId(req),
          method,
          route: apiPath,
          status: res.statusCode,
          duration_ms: Date.now() - requestStartedAt,
          region: process.env.VERCEL_REGION || null,
        }));
      });
    }

    const routes = [
      {
        match: (path, mthd) => (path === '/ping' ? {} : null),
        handler: async (_req, res) => res.status(200).json({ ok: true }),
      },
      {
        match: (path, mthd) => (path === '/cron/keepalive' && mthd === 'GET' ? {} : null),
        handler: handleKeepalive,
      },
      {
        match: (path, mthd) => (path === '/user/family' && mthd === 'GET' ? {} : null),
        handler: handleGetUserFamily,
      },
      {
        match: (path, mthd) => (path === '/user/families' && mthd === 'GET' ? {} : null),
        handler: handleGetUserFamilies,
      },
      {
        match: (path, mthd) => (path === '/bootstrap' && mthd === 'GET' ? {} : null),
        handler: handleBootstrap,
      },
      {
        match: (path, mthd) => (path === '/families' && mthd === 'POST' ? {} : null),
        handler: handleCreateFamily,
      },
      {
        match: (path, mthd) => (path === '/families/join' && mthd === 'POST' ? {} : null),
        handler: handleJoinFamily,
      },
      {
        match: (path, mthd) => {
          const match = path.match(/^\/family\/([^/]+)\/member-names$/);
          if (match && mthd === 'GET') {
            return { familyId: match[1] };
          }
          return null;
        },
        handler: (req, res, params) => handleGetFamilyMemberNames(req, res, params.familyId),
      },
      {
        match: (path, mthd) => (path === '/family/details' && mthd === 'GET' ? {} : null),
        handler: handleGetFamilyDetails,
      },
      {
        match: (path, mthd) => {
          if (/^\/family\/details\/[^/]+$/.test(path) && mthd === 'GET') {
            return { familyId: path.split('/')[3] };
          }
          return null;
        },
        handler: (req, res, params) => handleGetFamilyDetailsByID(req, res, params.familyId),
      },
      {
        match: (path, mthd) => (path === '/family/details' && mthd === 'DELETE' ? {} : null),
        handler: (req, res) => handleDeleteFamily(req, res, req.body?.familyId),
      },
      {
        match: (path, mthd) => {
          if (/^\/family\/details\/[^/]+$/.test(path) && mthd === 'DELETE') {
            return { familyId: path.split('/')[3] };
          }
          return null;
        },
        handler: (req, res, params) => handleDeleteFamily(req, res, params.familyId),
      },
      {
        match: (path, mthd) => (path === '/family/leave' && mthd === 'POST' ? {} : null),
        handler: handleLeaveFamily,
      },
      {
        match: (path, mthd) => {
          if (/^\/family\/members\/[^/]+$/.test(path) && mthd === 'DELETE') {
            return { memberId: path.split('/')[3] };
          }
          return null;
        },
        handler: (req, res, params) => handleRemoveFamilyMember(req, res, params.memberId),
      },
      {
        match: (path, mthd) => {
          if (/^\/family\/details\/[^/]+$/.test(path) && mthd === 'PATCH') {
            return { familyId: path.split('/')[3] };
          }
          return null;
        },
        handler: (req, res, params) => handleRenameFamily(req, res, params.familyId),
      },
      {
        match: (path, mthd) => (path === '/family/renew-invite' && mthd === 'POST' ? {} : null),
        handler: handleRenewInvite,
      },
      {
        match: (path, mthd) => (path === '/family/transfer-admin' && mthd === 'POST' ? {} : null),
        handler: handleTransferAdmin,
      },
      {
        match: (path, mthd) => (path === '/grocery-items' && mthd === 'GET' ? {} : null),
        handler: handleGetGroceryItems,
      },
      {
        match: (path, mthd) => {
          if (path.startsWith('/grocery-items/') && path.endsWith('/history') && mthd === 'GET') {
            const parts = path.split('/');
            if (parts.length === 4) {
              return { familyId: parts[2] };
            }
          }
          return null;
        },
        handler: (req, res, params) => handleGetGroceryHistoryByFamily(req, res, params.familyId),
      },
      {
        match: (path, mthd) => {
          if (path.startsWith('/grocery-items/') && mthd === 'GET' && path.split('/').length === 3) {
            return { familyId: path.split('/')[2] };
          }
          return null;
        },
        handler: (req, res, params) => handleGetGroceryItemsByFamily(req, res, params.familyId),
      },
      {
        match: (path, mthd) => (path === '/grocery-items' && mthd === 'POST' ? {} : null),
        handler: handleCreateGroceryItem,
      },
      {
        match: (path, mthd) => {
          if (/^\/grocery-items\/delete-all\/[^/]+$/.test(path) && mthd === 'DELETE') {
            return { familyId: path.split('/')[3] };
          }
          return null;
        },
        handler: (req, res, params) => handleDeleteAllGroceryItems(req, res, params.familyId),
      },
      {
        match: (path, mthd) => {
          if (/^\/grocery-items\/mark-all-completed\/[^/]+$/.test(path) && mthd === 'PATCH') {
            return { familyId: path.split('/')[3] };
          }
          return null;
        },
        handler: (req, res, params) => handleMarkAllItemsCompleted(req, res, params.familyId),
      },
      {
        match: (path, mthd) => {
          if (/^\/grocery-items\/mark-all-pending\/[^/]+$/.test(path) && mthd === 'PATCH') {
            return { familyId: path.split('/')[3] };
          }
          return null;
        },
        handler: (req, res, params) => handleMarkAllItemsPending(req, res, params.familyId),
      },
      {
        match: (path, mthd) => (path === '/grocery-items/reorder' && mthd === 'PATCH' ? {} : null),
        handler: handleReorderGroceryItems,
      },
      {
        match: (path, mthd) => {
          if (/^\/grocery-items\/[^/]+$/.test(path) && mthd === 'PATCH') {
            return { itemId: requireItemId(path.split('/')[2]) };
          }
          return null;
        },
        handler: (req, res, params) => handleUpdateGroceryItem(req, res, params.itemId),
      },
      {
        match: (path, mthd) => {
          if (/^\/grocery-items\/[^/]+$/.test(path) && mthd === 'DELETE') {
            return { itemId: requireItemId(path.split('/')[2]) };
          }
          return null;
        },
        handler: (req, res, params) => handleDeleteGroceryItem(req, res, params.itemId),
      },
      {
        match: (path, mthd) => (path === '/cleanup-duplicates' && mthd === 'POST' ? {} : null),
        handler: handleCleanupDuplicates,
      },
      {
        match: (path, mthd) => (path === '/user/account' && mthd === 'DELETE' ? {} : null),
        handler: handleDeleteAccount,
      },
    ];

    for (const route of routes) {
      const params = route.match(apiPath, method);
      if (params) {
        return await route.handler(req, res, params);
      }
    }

    return res.status(404).json({ message: 'API route not found' });
  } catch (error) {
    const code = safeErrorCode(error);
    const invalidId = code === '22P02' || code === '22003';
    const status = error instanceof HttpError ? error.status : invalidId ? 400 : 500;
    if (status >= 500) {
      console.error('API request failed', { requestId: getRequestId(req), method: req.method, code });
    }
    const message = error instanceof HttpError ? error.message
      : invalidId ? 'Invalid identifier' : 'Internal server error';
    return res.status(status).json(isKeepalive ? { ok: false, message } : { message });
  }
}

// Route handlers
async function selectPrimaryFamilyMembership(database, userId) {
  const [familyMembership] = await database
    .select({
      family: families,
      member: familyMembers,
    })
    .from(familyMembers)
    .innerJoin(families, eq(familyMembers.familyId, families.id))
    .where(eq(familyMembers.userId, userId))
    .orderBy(asc(families.name), asc(familyMembers.joinedAt))
    .limit(1);

  return familyMembership ?? null;
}

async function countUserFamilyMemberships(database, userId) {
  const [result] = await database
    .select({ count: count(familyMembers.id) })
    .from(familyMembers)
    .where(eq(familyMembers.userId, userId));

  return Number(result?.count ?? 0);
}

function invitationForRole(role, code, codeExpiresAt) {
  return role === 'admin' ? { code, codeExpiresAt } : { code: '' };
}

async function handleGetUserFamily(req, res) {
  const user = await authenticateUser(req);
  const database = await getDatabase();

  const familyMembership = await selectPrimaryFamilyMembership(database, user.id);

  if (!familyMembership) {
    return res.status(200).json({ family: null });
  }

  return res.status(200).json({
    family: {
      id: familyMembership.family.id,
      name: familyMembership.family.name,
      ...invitationForRole(familyMembership.member.role, familyMembership.family.code, familyMembership.family.codeExpiresAt),
      role: familyMembership.member.role,
      joinedAt: familyMembership.member.joinedAt,
    }
  });
}

// Verify the database and process outstanding account deletions.
async function handleKeepalive(req, res) {
  assertCronAuthorized(req);

  // Ensure DB client is initialized and touch Postgres
  const database = await getDatabase();
  if (pool) {
    await pool.query('select 1');
  }

  // Only an authenticated cron call may retry deletion, even in development.
  if (process.env.CRON_SECRET) {
    await database.execute(sql`DELETE FROM shopping_private.join_attempts WHERE resets_at < now()`);
    const service = getSupabaseServiceClient();
    if (service) await retryPendingAccountDeletions(database, service);
    else if (isProduction()) throw new HttpError(503, 'Deletion retries not configured');
  }

  return res.status(200).json({ ok: true, message: 'keepalive ok' });
}

async function handleGetUserFamilies(req, res) {
  const user = await authenticateUser(req);
  const databaseStartedAt = Date.now();
  const database = await getDatabase();
  logApiStage(req, 'database_ready', databaseStartedAt);

  const userFamilies = await fetchUserFamilies(database, user.id, req);

  return res.status(200).json(userFamilies);
}

async function selectUserFamilyRows(database, userId, req) {
  const familiesQueryStartedAt = Date.now();
  const rows = await database
      .select({
        familyId: families.id,
        familyName: families.name,
        familyCode: families.code,
        codeExpiresAt: families.codeExpiresAt,
        createdAt: families.createdAt,
        createdBy: families.createdBy,
        role: familyMembers.role,
        joinedAt: familyMembers.joinedAt,
      })
      .from(familyMembers)
      .innerJoin(families, eq(familyMembers.familyId, families.id))
      .where(eq(familyMembers.userId, userId))
      .orderBy(families.name);
  if (req) {
    logApiStage(req, 'families_query', familiesQueryStartedAt, {
      rowCount: rows.length,
    });
  }

  return rows;
}

async function fetchFamilyMemberCounts(database, familyIds, req) {
  const memberCountByFamilyId = new Map();

  if (familyIds.length === 0) {
    return memberCountByFamilyId;
  }

  const memberCountsStartedAt = Date.now();
  const memberCounts = await database
    .select({
      familyId: familyMembers.familyId,
      memberCount: count(familyMembers.id),
    })
    .from(familyMembers)
    .where(inArray(familyMembers.familyId, familyIds))
    .groupBy(familyMembers.familyId);

  for (const row of memberCounts) {
    memberCountByFamilyId.set(row.familyId, Number(row.memberCount));
  }
  if (req) {
      logApiStage(req, 'family_member_counts_query', memberCountsStartedAt, {
        rowCount: memberCounts.length,
      });
  }

  return memberCountByFamilyId;
}

function mapUserFamilies(rows, memberCountByFamilyId) {
  return rows.map((row) => ({
      familyId: row.familyId,
      familyName: row.familyName,
      familyCode: row.role === 'admin' ? row.familyCode : '',
      ...invitationForRole(row.role, row.familyCode, row.codeExpiresAt),
      role: row.role,
      joinedAt: row.joinedAt.toISOString(),
      id: row.familyId,
      name: row.familyName,
      createdAt: row.createdAt,
      createdBy: row.createdBy,
      memberCount: memberCountByFamilyId.get(row.familyId) ?? 0,
  }));
}

async function fetchUserFamilies(database, userId, req) {
  const rows = await selectUserFamilyRows(database, userId, req);
  const memberCountByFamilyId = await fetchFamilyMemberCounts(
    database,
    rows.map((row) => row.familyId),
    req,
  );
  return mapUserFamilies(rows, memberCountByFamilyId);
}

async function handleBootstrap(req, res) {
  const user = await authenticateUser(req);
  const databaseStartedAt = Date.now();
  const database = await getDatabase();
  logApiStage(req, 'database_ready', databaseStartedAt);

  const familyRows = await selectUserFamilyRows(database, user.id, req);
  const requestedFamilyId = new URL(req.url, `http://${req.headers.host}`).searchParams.get('familyId');
  const preferredFamilyId = requestedFamilyId ? requireFamilyId(requestedFamilyId) : null;
  const primaryFamilyId = familyRows.some((row) => row.familyId === preferredFamilyId)
    ? preferredFamilyId
    : familyRows[0]?.familyId ?? null;

  const [memberCountByFamilyId, primaryGroceryItems] = await Promise.all([
    fetchFamilyMemberCounts(database, familyRows.map((row) => row.familyId), req),
    primaryFamilyId
      ? (async () => {
          const groceryItemsStartedAt = Date.now();
          const items = await fetchGroceryItemsForFamily(database, primaryFamilyId);
          logApiStage(req, 'primary_grocery_items_query', groceryItemsStartedAt, {
            rowCount: items.length,
          });
          return items;
        })()
      : Promise.resolve([]),
  ]);

  return res.status(200).json({
    families: mapUserFamilies(familyRows, memberCountByFamilyId),
    primaryFamilyId,
    groceryItems: primaryGroceryItems,
  });
}

async function handleCreateFamily(req, res) {
  const user = await authenticateUser(req);
  const { name } = parseRequestBody(createFamilyRequestSchema, req.body);

  const database = await getDatabase();
  const family = await database.transaction(async (tx) => {
    await lockActiveAccount(tx, user.id);
    const code = await generateUniqueFamilyCode(tx);
    const [created] = await tx
      .insert(families)
      .values({
        name,
        code,
        createdBy: user.id,
      })
      .returning();

    await tx
      .insert(familyMembers)
      .values({
        familyId: created.id,
        userId: user.id,
        userEmail: user.email,
        userName: user.name,
        role: 'admin',
      });

    return created;
  });

  return res.status(201).json({ family });
}

async function handleJoinFamily(req, res) {
  const user = await authenticateUser(req);
  const { code } = parseRequestBody(joinFamilyRequestSchema, req.body);
  const normalizedCode = normalizeFamilyCode(code);
  if (!normalizedCode) throw new HttpError(400, 'Ongeldige familiecode');

  const database = await getDatabase();
  const rateLimit = await checkJoinRateLimit(database, user.id);
  if (!rateLimit.allowed) {
    return res.status(429).json({
      message: 'Too many join attempts. Please try again later.',
      retryAfterMs: rateLimit.retryAfterMs,
    });
  }

  const family = await database.transaction(async (tx) => {
    await lockActiveAccount(tx, user.id);
    // PostgreSQL rechecks the code after waiting for any concurrent rotation.
    const [current] = await tx.select().from(families)
      .where(eq(families.code, normalizedCode)).for('update');

    if (!current || !(current.codeExpiresAt > new Date())) {
      throw new HttpError(404, 'Family not found or invitation expired');
    }

    const [joined] = await tx.insert(familyMembers).values({
      familyId: current.id,
      userId: user.id,
      userEmail: user.email,
      userName: user.name,
      role: 'member',
    }).onConflictDoNothing().returning({ id: familyMembers.id });
    if (!joined) {
      throw new HttpError(400, 'Already a member of this family');
    }
    return { id: current.id, name: current.name, code: '' };
  });

  return res.status(200).json({ family });
}

function familyMemberDetails(members, role) {
  if (role === 'admin') return members;
  return members.map(({ userEmail, ...member }) => ({
    ...member,
    userName: member.userName?.trim() || userEmail?.split('@')[0] || 'Onbekend',
  }));
}

async function handleGetFamilyDetails(req, res) {
  const user = await authenticateUser(req);
  const database = await getDatabase();

  const userFamily = await selectPrimaryFamilyMembership(database, user.id);

  if (!userFamily) {
    return res.status(404).json({ message: 'No family found' });
  }

  const allMembers = await database
    .select()
    .from(familyMembers)
    .where(eq(familyMembers.familyId, userFamily.family.id));

  return res.status(200).json({
    id: userFamily.family.id,
    name: userFamily.family.name,
    ...invitationForRole(userFamily.member.role, userFamily.family.code, userFamily.family.codeExpiresAt),
    members: familyMemberDetails(allMembers, userFamily.member.role),
    userRole: userFamily.member.role,
  });
}

async function handleGetFamilyMemberNames(req, res, familyId) {
  const user = await authenticateUser(req);
  const database = await getDatabase();
  const validatedFamilyId = requireFamilyId(familyId);

  const [membership] = await database
    .select({ userId: familyMembers.userId })
    .from(familyMembers)
    .where(and(
      eq(familyMembers.userId, user.id),
      eq(familyMembers.familyId, validatedFamilyId),
    ))
    .limit(1);

  if (!membership) {
    return res.status(403).json({ message: 'Access denied: Not a member of this family' });
  }

  const members = await database
    .select({
      userId: familyMembers.userId,
      userName: familyMembers.userName,
      userEmail: familyMembers.userEmail,
    })
    .from(familyMembers)
    .where(eq(familyMembers.familyId, validatedFamilyId));

  return res.status(200).json({
    members: members.map(({ userId, userName, userEmail }) => ({
      userId,
      userName: userName?.trim() || userEmail?.split('@')[0] || 'Onbekend',
    })),
  });
}

async function handleGetFamilyDetailsByID(req, res, familyId) {
  const user = await authenticateUser(req);
  const database = await getDatabase();

  // Check if user is a member of the requested family
  const [userFamily] = await database
    .select({
      family: families,
      member: familyMembers,
    })
    .from(familyMembers)
    .innerJoin(families, eq(familyMembers.familyId, families.id))
    .where(and(
      eq(familyMembers.userId, user.id),
      eq(familyMembers.familyId, familyId)
    ))
    .limit(1);

  if (!userFamily) {
    return res.status(404).json({ message: 'Family not found or access denied' });
  }

  const allMembers = await database
    .select()
    .from(familyMembers)
    .where(eq(familyMembers.familyId, familyId));

  return res.status(200).json({
    id: userFamily.family.id,
    name: userFamily.family.name,
    ...invitationForRole(userFamily.member.role, userFamily.family.code, userFamily.family.codeExpiresAt),
    members: familyMemberDetails(allMembers, userFamily.member.role),
    userRole: userFamily.member.role,
  });
}

// Lock the family before reading roles or counting admins. Every membership
// change, including joins, takes this same lock until commit.
async function withFamilyLock(familyId, userId, operation, adminOnly = true) {
  const id = requireFamilyId(familyId);
  const database = await getDatabase();
  return database.transaction(async (tx) => {
    const [family] = await tx.select({ id: families.id }).from(families)
      .where(eq(families.id, id)).for('update');
    if (!family) throw new HttpError(404, 'Family not found');

    const [membership] = await tx.select().from(familyMembers).where(and(
      eq(familyMembers.familyId, id),
      eq(familyMembers.userId, userId),
      adminOnly ? eq(familyMembers.role, 'admin') : undefined,
    )).limit(1);
    if (!membership) throw new HttpError(404, 'Family not found or not authorized');

    return operation(tx, id, membership);
  });
}

async function getTargetMember(tx, familyId, memberId) {
  const [target] = await tx.select().from(familyMembers)
    .where(and(eq(familyMembers.id, memberId), eq(familyMembers.familyId, familyId)))
    .limit(1);
  if (!target) throw new HttpError(404, 'Member not found');
  return target;
}

async function rotateInvitation(tx, familyId) {
  const code = await generateUniqueFamilyCode(tx);
  const [invite] = await tx.update(families)
    .set({ code, codeExpiresAt: sql`now() + interval '30 days'` })
    .where(eq(families.id, familyId))
    .returning({ code: families.code, codeExpiresAt: families.codeExpiresAt });
  if (!invite) throw new HttpError(409, 'Family changed during invitation renewal');
  return invite;
}

async function handleRenewInvite(req, res) {
  const user = await authenticateUser(req);
  const { familyId } = parseRequestBody(familyIdRequestSchema, req.body);
  const invite = await withFamilyLock(familyId, user.id, rotateInvitation);
  return res.status(200).json(invite);
}

async function handleDeleteFamily(req, res, familyId) {
  const user = await authenticateUser(req);
  await withFamilyLock(familyId, user.id, async (tx, id) => {
    await tx.delete(families).where(eq(families.id, id));
  });
  return res.status(200).json({ message: 'Family deleted successfully' });
}

async function handleLeaveFamily(req, res) {
  const user = await authenticateUser(req);
  const { familyId } = parseRequestBody(familyIdRequestSchema, req.body);
  await withFamilyLock(familyId, user.id, async (tx, id, membership) => {
    if (membership.role === 'admin' && !await countFamilyAdmins(tx, id, { excludeUserId: user.id })) {
      throw new HttpError(403, 'Cannot leave family as the only admin. Transfer admin role or delete the family first.');
    }
    await tx.delete(familyMembers).where(and(
      eq(familyMembers.userId, user.id), eq(familyMembers.familyId, id),
    ));
    if (membership.role === 'admin') await rotateInvitation(tx, id);
  }, false);
  return res.status(200).json({ message: 'Left family successfully' });
}

async function handleRemoveFamilyMember(req, res, memberId) {
  const user = await authenticateUser(req);
  const requestUrl = new URL(req.url, `http://${req.headers.host}`);
  const familyId = requestUrl.searchParams.get('familyId') || req.body?.familyId;

  await withFamilyLock(familyId, user.id, async (tx, id) => {
    const target = await getTargetMember(tx, id, memberId);
    if (target.role === 'admin' && await countFamilyAdmins(tx, id) <= 1) {
      throw new HttpError(403, 'Cannot remove the last admin from the family.');
    }

    await tx.delete(familyMembers).where(and(
      eq(familyMembers.id, memberId), eq(familyMembers.familyId, id),
    ));
    await rotateInvitation(tx, id);
  });
  return res.status(200).json({ message: 'Member removed successfully' });
}

async function handleRenameFamily(req, res, familyId) {
  const user = await authenticateUser(req);
  const { name } = parseRequestBody(renameFamilyRequestSchema, req.body);
  const [family] = await withFamilyLock(familyId, user.id, (tx, id) =>
    tx.update(families).set({ name }).where(eq(families.id, id)).returning(),
  );
  return res.status(200).json({ family });
}

async function handleTransferAdmin(req, res) {
  const user = await authenticateUser(req);
  const { familyId, memberId } = parseRequestBody(transferAdminRequestSchema, req.body);
  await withFamilyLock(familyId, user.id, async (tx, id) => {
    const target = await getTargetMember(tx, id, memberId);
    if (target.userId === user.id) throw new HttpError(400, 'You are already the admin');

    const [promoted] = await tx.update(familyMembers).set({ role: 'admin' }).where(and(
      eq(familyMembers.id, memberId), eq(familyMembers.familyId, id),
    )).returning({ id: familyMembers.id });
    if (!promoted) throw new HttpError(409, 'The new administrator is no longer a member');

    const [demoted] = await tx.update(familyMembers).set({ role: 'member' }).where(and(
      eq(familyMembers.userId, user.id), eq(familyMembers.familyId, id), eq(familyMembers.role, 'admin'),
    )).returning({ id: familyMembers.id });
    if (!demoted) throw new HttpError(409, 'The current administrator changed');
    await rotateInvitation(tx, id);
  });
  return res.status(200).json({ message: 'Admin role transferred successfully' });
}

async function handleGetGroceryItems(req, res) {
  const user = await authenticateUser(req);
  const database = await getDatabase();
  const requestUrl = new URL(req.url, `http://${req.headers.host}`);
  const familyId = requestUrl.searchParams.get('familyId');

  const userFamily = await getUserFamilyMembership(database, user.id, familyId);

  if (!userFamily) {
    return res.status(404).json({ message: 'No family found' });
  }

  const items = await fetchGroceryItemsForFamily(database, userFamily.familyId);

  return res.status(200).json(items);
}

async function handleGetGroceryItemsByFamily(req, res, familyId) {
  const user = await authenticateUser(req);
  const databaseStartedAt = Date.now();
  const database = await getDatabase();
  logApiStage(req, 'database_ready', databaseStartedAt);

  // Verify user is a member of the requested family
  const membershipStartedAt = Date.now();
  const [userFamilyMembership] = await database
    .select()
    .from(familyMembers)
    .where(and(eq(familyMembers.userId, user.id), eq(familyMembers.familyId, familyId)));
  logApiStage(req, 'membership_query', membershipStartedAt, {
    found: Boolean(userFamilyMembership),
  });

  if (!userFamilyMembership) {
    return res.status(403).json({ message: 'Access denied: Not a member of this family' });
  }

  const groceryItemsStartedAt = Date.now();
  const items = await fetchGroceryItemsForFamily(database, familyId);
  logApiStage(req, 'grocery_items_query', groceryItemsStartedAt, {
    rowCount: items.length,
  });

  return res.status(200).json(items);
}

async function handleGetGroceryHistoryByFamily(req, res, familyId) {
  const user = await authenticateUser(req);
  const database = await getDatabase();

  const [userFamilyMembership] = await database
    .select()
    .from(familyMembers)
    .where(and(eq(familyMembers.userId, user.id), eq(familyMembers.familyId, familyId)));

  if (!userFamilyMembership) {
    return res.status(403).json({ message: 'Access denied: Not a member of this family' });
  }

  const items = await fetchGroceryHistoryForFamily(database, familyId);

  return res.status(200).json(items);
}

async function getUserFamilyMembership(database, userId, familyId, lockMembership = false) {
  if (!familyId) {
    const membershipCount = await countUserFamilyMemberships(database, userId);
    if (membershipCount > 1) {
      throw new HttpError(400, 'familyId is required when you belong to multiple families');
    }
  }

  const whereCondition = familyId
    ? and(eq(familyMembers.userId, userId), eq(familyMembers.familyId, familyId))
    : eq(familyMembers.userId, userId);

  const query = database
    .select()
    .from(familyMembers)
    .where(whereCondition)
    .orderBy(asc(familyMembers.joinedAt))
    .limit(1);
  const [membership] = await (lockMembership ? query.for('share') : query);

  if (!membership && familyId) {
    throw new HttpError(403, 'Access denied: Not a member of this family');
  }

  return membership;
}

async function insertGroceryItem(database, input, user, membership) {
  const { name, quantity, unit, notes, completed = false } = input;
  const { familyId } = membership;
  const [{ maxSortOrder }] = await database
    .select({ maxSortOrder: max(groceryItems.sortOrder) })
    .from(groceryItems)
    .where(and(eq(groceryItems.familyId, familyId), isNull(groceryItems.archivedAt)));

  const addedByName = resolveMemberDisplayName(membership, user);
  const [item] = await database.insert(groceryItems).values({
    name, quantity, unit, notes, completed,
    completedAt: completed ? new Date() : null,
    addedBy: user.id,
    addedByName,
    familyId,
    sortOrder: (maxSortOrder ?? -1) + 1,
  }).returning();
  return { ...item, addedBy: addedByName };
}

// Serialize writes within a family so a reorder sees a stable list and
// concurrent inserts cannot pick the same sort position. Just like admin
// actions, lock the family before checking membership. Respond after commit.
async function withGroceryWrite(userId, familyId, operation) {
  const database = await getDatabase();
  return database.transaction(async (tx) => {
    const id = familyId === undefined
      ? (await getUserFamilyMembership(tx, userId))?.familyId
      : requireFamilyId(familyId);
    if (!id) throw new HttpError(404, 'No family found');
    await tx.select({ id: families.id }).from(families)
      .where(eq(families.id, id)).for('update');
    const membership = await getUserFamilyMembership(tx, userId, id, true);
    return operation(tx, membership);
  });
}

async function createOnce(tx, input, user, membership) {
  const { clientMutationId } = input;
  const { familyId } = membership;
  // A concurrent retry waits for the winner to commit or roll back. The
  // receipt and grocery item always commit together in this transaction.
  const claim = await tx.execute(sql`
    INSERT INTO shopping_private.create_receipts (user_id, family_id, mutation_id)
    VALUES (${user.id}, ${familyId}, ${clientMutationId})
    ON CONFLICT DO NOTHING
    RETURNING mutation_id
  `);
  const scope = sql`user_id = ${user.id} AND family_id = ${familyId} AND mutation_id = ${clientMutationId}`;
  if (!claim.rowCount) {
    const { rows: [receipt] } = await tx.execute(sql`
      SELECT item_id FROM shopping_private.create_receipts WHERE ${scope}
    `);
    const [existing] = await tx.select().from(groceryItems).where(and(
      eq(groceryItems.id, receipt.item_id), eq(groceryItems.familyId, familyId),
    )).limit(1);
    if (!existing) return { id: receipt.item_id, deleted: true };
    const addedBy = await formatGroceryItemAddedBy(tx, familyId, existing, membership, user);
    return { ...existing, addedBy };
  }

  const item = await insertGroceryItem(tx, input, user, membership);
  await tx.execute(sql`
    UPDATE shopping_private.create_receipts SET item_id = ${item.id} WHERE ${scope}
  `);
  return item;
}

async function handleCreateGroceryItem(req, res) {
  const user = await authenticateUser(req);
  const input = parseRequestBody(createGroceryItemRequestSchema, req.body);
  const item = await withGroceryWrite(user.id, input.familyId, (tx, membership) =>
    input.clientMutationId
      ? createOnce(tx, input, user, membership)
      : insertGroceryItem(tx, input, user, membership),
  );
  return res.status(item.deleted ? 200 : 201).json(item);
}

async function handleUpdateGroceryItem(req, res, itemId) {
  const user = await authenticateUser(req);
  const { name, completed, quantity, unit, notes, familyId } = parseRequestBody(
    updateGroceryItemRequestSchema,
    req.body,
  );
  const result = await withGroceryWrite(user.id, familyId, async (tx, userFamily) => {
    const updates = {};
    if (name !== undefined) {
      updates.name = name;
    }
    if (completed !== undefined) {
      updates.completed = completed;
      if (completed === true) {
        updates.completedAt = new Date();
      } else if (completed === false) {
        updates.completedAt = null;
      }
    }
    if (notes !== undefined) {
      updates.notes = notes;
    }
    if (quantity !== undefined) {
      updates.quantity = quantity;
    }
    if (unit !== undefined) {
      updates.unit = unit;
    }

    if (completed === false) {
      const [existingItem] = await tx
        .select({
          completed: groceryItems.completed,
          archivedAt: groceryItems.archivedAt,
        })
        .from(groceryItems)
        .where(and(
          eq(groceryItems.id, itemId),
          eq(groceryItems.familyId, userFamily.familyId),
        ))
        .limit(1);

      if (existingItem?.completed || existingItem?.archivedAt) {
        updates.addedAt = new Date();
        updates.addedBy = user.id;
        updates.addedByName = resolveMemberDisplayName(userFamily, user);
        updates.archivedAt = null;
      }
    }

    const [item] = await tx
      .update(groceryItems)
      .set(updates)
      .where(and(
        eq(groceryItems.id, itemId),
        eq(groceryItems.familyId, userFamily.familyId)
      ))
      .returning();

    if (!item) {
      throw new HttpError(404, 'Item not found');
    }

    const addedBy = await formatGroceryItemAddedBy(
      tx,
      userFamily.familyId,
      item,
      userFamily,
      user,
    );

    return {
      ...item,
      addedBy,
      addedByName: resolveDenormalizedAddedByName(item.addedByName, addedBy),
    };
  });
  return res.status(200).json(result);
}

async function batchUpdateGrocerySortOrder(tx, familyId, orderedIds) {
  await tx.execute(sql`
    UPDATE public.grocery_items AS gi
    SET sort_order = reorder.position - 1
    FROM unnest(${sql.param(orderedIds)}::int[]) WITH ORDINALITY AS reorder(id, position)
    WHERE gi.id = reorder.id
      AND gi.family_id = ${familyId}::uuid
      AND gi.completed = false
      AND gi.archived_at IS NULL
      AND gi.sort_order IS DISTINCT FROM reorder.position - 1
  `);
}

async function handleReorderGroceryItems(req, res) {
  const user = await authenticateUser(req);
  const { familyId, orderedIds } = parseRequestBody(
    reorderGroceryItemsRequestSchema,
    req.body,
  );
  const result = await withGroceryWrite(user.id, familyId, async (tx, userFamily) => {
    const pendingItems = await tx
      .select({ id: groceryItems.id })
      .from(groceryItems)
      .where(and(
        eq(groceryItems.familyId, userFamily.familyId),
        eq(groceryItems.completed, false),
        isNull(groceryItems.archivedAt),
      ));

    const pendingIds = new Set(pendingItems.map((item) => item.id));
    const orderedSet = new Set(orderedIds);

    if (orderedSet.size !== orderedIds.length) {
      throw new HttpError(400, 'Dubbele item-ID\'s zijn niet toegestaan');
    }

    if (orderedIds.length !== pendingIds.size) {
      throw new HttpError(400, 'Alle openstaande items moeten worden meegestuurd');
    }

    for (const id of orderedIds) {
      if (!pendingIds.has(id)) {
        throw new HttpError(400, 'Ongeldige item-ID\'s');
      }
    }

    await batchUpdateGrocerySortOrder(tx, userFamily.familyId, orderedIds);

    const items = await fetchGroceryItemsForFamily(tx, userFamily.familyId);
    return { items };
  });
  return res.status(200).json(result);
}

async function handleDeleteGroceryItem(req, res, itemId) {
  const user = await authenticateUser(req);
  const requestUrl = new URL(req.url, 'http://localhost');
  const familyId = requestUrl.searchParams.get('familyId') ?? req.body?.familyId;
  const result = await withGroceryWrite(user.id, familyId, async (tx, userFamily) => {
    const [existingItem] = await tx
      .select({
        id: groceryItems.id,
        completed: groceryItems.completed,
      })
      .from(groceryItems)
      .where(and(
        eq(groceryItems.id, itemId),
        eq(groceryItems.familyId, userFamily.familyId),
        isNull(groceryItems.archivedAt),
      ))
      .limit(1);

    if (!existingItem) {
      throw new HttpError(404, 'Item not found');
    }

    if (existingItem.completed) {
      const [archivedItem] = await tx
        .update(groceryItems)
        .set({ archivedAt: new Date() })
        .where(and(
          eq(groceryItems.id, itemId),
          eq(groceryItems.familyId, userFamily.familyId),
        ))
        .returning();

      return {
        message: 'Item archived successfully',
        archived: true,
        item: archivedItem,
      };
    }

    const deletedItems = await tx
      .delete(groceryItems)
      .where(and(
        eq(groceryItems.id, itemId),
        eq(groceryItems.familyId, userFamily.familyId),
      ))
      .returning();

    if (deletedItems.length === 0) {
      throw new HttpError(404, 'Item not found');
    }

    return { message: 'Item deleted successfully', archived: false };
  });
  return res.status(200).json(result);
}

async function handleDeleteAllGroceryItems(req, res, familyId) {
  const user = await authenticateUser(req);
  const result = await withGroceryWrite(user.id, familyId, async (tx, userFamily) => {
    const now = new Date();

    const deletedPending = await tx
      .delete(groceryItems)
      .where(and(
        eq(groceryItems.familyId, userFamily.familyId),
        eq(groceryItems.completed, false),
        isNull(groceryItems.archivedAt),
      ))
      .returning({ id: groceryItems.id });

    const archivedCompleted = await tx
      .update(groceryItems)
      .set({ archivedAt: now })
      .where(and(
        eq(groceryItems.familyId, userFamily.familyId),
        eq(groceryItems.completed, true),
        isNull(groceryItems.archivedAt),
      ))
      .returning({ id: groceryItems.id });

    return {
      message: 'List cleared successfully',
      deletedCount: deletedPending.length,
      archivedCount: archivedCompleted.length,
    };
  });
  return res.status(200).json(result);
}

async function handleMarkAllItemsCompleted(req, res, familyId) {
  const user = await authenticateUser(req);
  const result = await withGroceryWrite(user.id, familyId, async (tx, userFamily) => {
    // Mark all items as completed for this family
    const now = new Date();
    const updatedItems = await tx
      .update(groceryItems)
      .set({ completed: true, completedAt: now })
      .where(and(
        eq(groceryItems.familyId, userFamily.familyId),
        eq(groceryItems.completed, false),
        isNull(groceryItems.archivedAt),
      ))
      .returning();

    return {
      message: 'All items marked as completed',
      updatedCount: updatedItems.length,
      items: updatedItems
    };
  });
  return res.status(200).json(result);
}

async function handleMarkAllItemsPending(req, res, familyId) {
  const user = await authenticateUser(req);
  const result = await withGroceryWrite(user.id, familyId, async (tx, userFamily) => {
    const addedByName = resolveMemberDisplayName(userFamily, user);

    // Mark completed items as pending and record who put them back on the list
    const now = new Date();
    const updatedItems = await tx
      .update(groceryItems)
      .set({
        completed: false,
        completedAt: null,
        addedAt: now,
        addedBy: user.id,
        addedByName,
      })
      .where(and(
        eq(groceryItems.familyId, userFamily.familyId),
        eq(groceryItems.completed, true),
        isNull(groceryItems.archivedAt),
      ))
      .returning();

    return {
      message: 'All items marked as pending',
      updatedCount: updatedItems.length,
      items: updatedItems
    };
  });
  return res.status(200).json(result);
}

// Express middleware adapter for development
function expressMiddleware(req, res, next) {
  // Adapt Express request to Vercel format
  const vercelReq = {
    ...req,
    url: req.originalUrl || req.url,
    method: req.method,
    headers: req.headers,
    body: req.body
  };

  // Adapt Express response to Vercel format
  const vercelRes = {
    setHeader: (name, value) => {
      res.setHeader(name, value);
      return vercelRes;
    },
    status: (code) => {
      res.status(code);
      return vercelRes;
    },
    json: (data) => {
      res.json(data);
      return vercelRes;
    },
    end: () => {
      res.end();
      return vercelRes;
    }
  };

  // Call the handler and handle any errors
  handler(vercelReq, vercelRes)
    .catch(next);
}

// Cleanup duplicate items handler
async function handleCleanupDuplicates(req, res) {
  if (isProduction()) throw new HttpError(404, 'API route not found');
  const user = await authenticateUser(req);
  const { familyId } = parseRequestBody(cleanupDuplicatesRequestSchema, req.body);

  const result = await withGroceryWrite(user.id, familyId, async (tx, membership) => {
    if (membership.role !== 'admin') throw new HttpError(403, 'Only administrators can clean up duplicates');
    // Keep the oldest pending copy. Never touch history, completed items,
    // or similarly named items with different quantities, units or notes.
    const items = await tx.select().from(groceryItems).where(and(
      eq(groceryItems.familyId, familyId),
      eq(groceryItems.completed, false),
      isNull(groceryItems.archivedAt),
    )).orderBy(asc(groceryItems.createdAt), asc(groceryItems.id));
    const seen = new Set();
    const duplicateIds = [];
    for (const item of items) {
      const key = JSON.stringify([item.name.toLowerCase(), item.quantity, item.unit, item.notes]);
      if (seen.has(key)) duplicateIds.push(item.id);
      else seen.add(key);
    }
    const deleted = duplicateIds.length ? await tx.delete(groceryItems).where(and(
      eq(groceryItems.familyId, familyId),
      eq(groceryItems.completed, false),
      isNull(groceryItems.archivedAt),
      inArray(groceryItems.id, duplicateIds),
    )).returning({ id: groceryItems.id }) : [];
    const [remaining] = await tx.select({ count: count() }).from(groceryItems)
      .where(eq(groceryItems.familyId, familyId));
    return {
      success: true,
      message: 'Cleanup complete',
      duplicatesFound: duplicateIds.length,
      duplicatesRemoved: deleted.length,
      totalItemsAfter: Number(remaining.count),
    };
  });
  return res.status(200).json(result);
}

// Account deletion, joining, and creating families share a per-user lock.
// Once deletion commits, an old access token cannot establish new memberships.
async function lockAccount(tx, userId) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${userId}, 0))`);
}

async function lockActiveAccount(tx, userId) {
  await lockAccount(tx, userId);
  const { rows } = await tx.execute(sql`
    SELECT 1 FROM shopping_private.account_deletions WHERE user_id = ${userId}
  `);
  if (rows.length) throw new HttpError(403, 'Account deletion has already been requested');
}

async function finishAccountDeletion(database, client, userId) {
  const { error } = await client.auth.admin.deleteUser(userId);
  // A prior attempt may have succeeded before it could record completion.
  if (error && error.code !== 'user_not_found') throw error;
  await database.execute(sql`
    UPDATE shopping_private.account_deletions SET completed_at = now() WHERE user_id = ${userId}
  `);
}

async function retryPendingAccountDeletions(database, client) {
  // Retain a short tombstone beyond the access-token lifetime, then drop it.
  await database.execute(sql`
    DELETE FROM shopping_private.account_deletions WHERE completed_at < now() - interval '7 days'
  `);
  const { rows } = await database.execute(sql`
    UPDATE shopping_private.account_deletions SET last_attempt_at = now()
    WHERE user_id IN (
      SELECT user_id FROM shopping_private.account_deletions
      WHERE completed_at IS NULL AND (last_attempt_at IS NULL OR last_attempt_at < now() - interval '5 minutes')
      ORDER BY last_attempt_at NULLS FIRST, requested_at LIMIT 10 FOR UPDATE SKIP LOCKED
    )
    RETURNING user_id
  `);
  const results = await Promise.allSettled(rows.map(({ user_id }) =>
    finishAccountDeletion(database, client, user_id),
  ));
  if (results.some(({ status }) => status === 'rejected')) {
    throw new HttpError(503, 'Account deletion retry incomplete, remaining requests retained');
  }
}

async function handleDeleteAccount(req, res) {
  const user = await authenticateUser(req);
  const service = getSupabaseServiceClient();
  if (isProduction() && !service) {
    throw new HttpError(503, 'Account deletion is not available. Please contact support.');
  }

  const database = await getDatabase();
  const result = await database.transaction(async (tx) => {
    await lockAccount(tx, user.id);
    // Acquire family locks in deterministic order, then re-read membership
    // roles in a new statement after concurrent departures/transfers commit.
    await tx.execute(sql`
      SELECT id FROM public.families WHERE id IN (
        SELECT family_id FROM public.family_members WHERE user_id = ${user.id}
      ) ORDER BY id FOR UPDATE
    `);
    const memberships = await tx.select({
      familyId: familyMembers.familyId,
      role: familyMembers.role,
    }).from(familyMembers).where(eq(familyMembers.userId, user.id));

    let familiesDeleted = 0;
    for (const { familyId, role } of memberships) {
      if (role !== 'admin') continue;
      if (!await countFamilyMembers(tx, familyId, { excludeUserId: user.id })) {
        await tx.delete(families).where(eq(families.id, familyId));
        familiesDeleted += 1;
      } else if (!await countFamilyAdmins(tx, familyId, { excludeUserId: user.id })) {
        throw new HttpError(409, 'Cannot delete account while you are the only admin of a family with other members. Transfer admin role or remove other members first.');
      } else {
        await rotateInvitation(tx, familyId);
      }
    }

    const removed = await tx.delete(familyMembers)
      .where(eq(familyMembers.userId, user.id))
      .returning({ familyId: familyMembers.familyId });

    if (service) {
      // Preserve shared shopping history without continuing to display the
      // account name. Keep the existing UUID columns for referential history.
      await tx.execute(sql`
        UPDATE public.grocery_items SET added_by_name = 'Verwijderde gebruiker'
        WHERE added_by = ${user.id}
      `);
      await tx.execute(sql`DELETE FROM shopping_private.create_receipts WHERE user_id = ${user.id}`);
      await tx.execute(sql`
        INSERT INTO shopping_private.account_deletions (user_id, last_attempt_at)
        VALUES (${user.id}, now()) ON CONFLICT DO NOTHING
      `);
    }
    return { familiesDeleted, membershipsRemoved: removed.length };
  });

  if (service) {
    try {
      await finishAccountDeletion(database, service, user.id);
    } catch {
      console.error('Supabase account deletion incomplete, queued for retry');
      return res.status(202).json({
        message: 'Your account data was removed. Sign-in deletion is pending and will be retried automatically.',
        ...result,
        supabaseUserDeleted: false,
        deletionPending: true,
      });
    }
  }

  return res.status(200).json({
    message: 'Account deleted successfully',
    ...result,
    supabaseUserDeleted: Boolean(service),
  });
}

// Export for Vercel serverless function (production)
export default handler;

// Export for Express middleware (development)
export { expressMiddleware };
