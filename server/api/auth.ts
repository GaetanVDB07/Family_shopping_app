import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { HttpError, logApiStage, type ApiRequest } from './http.js';

export interface Shopper {
  id: string;
  email: string | null;
  name?: string;
}

// Supabase setup
let supabase: SupabaseClient | undefined;
let supabaseService: SupabaseClient | undefined;

function getSupabaseClient() {
  if (!supabase) {
    if (!process.env.SUPABASE_URL || !process.env.SUPABASE_ANON_KEY) {
      throw new Error('Missing Supabase environment variables');
    }
    supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY);
  }
  return supabase;
}

export function getSupabaseServiceClient() {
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
const authUserCache = new Map<string, { user: Shopper; cachedAt: number }>();

function isJwtStillValid(token: string) {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) {
      return false;
    }

    const payload: unknown = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    return typeof payload === 'object' && payload !== null && 'exp' in payload &&
      typeof payload.exp === 'number' && payload.exp * 1000 > Date.now();
  } catch {
    return false;
  }
}

function getCachedAuthUser(token: string) {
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

function setCachedAuthUser(token: string, user: Shopper) {
  if (authUserCache.size >= AUTH_CACHE_MAX_SIZE) {
    const oldestToken = authUserCache.keys().next().value;
    if (oldestToken) {
      authUserCache.delete(oldestToken);
    }
  }

  authUserCache.set(token, { user, cachedAt: Date.now() });
}

// Authentication helper
export async function authenticateUser(req: ApiRequest) {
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

  const authenticatedUser: Shopper = {
    id: claims.sub,
    email,
    name: [metadata.name, metadata.user_name, metadata.full_name]
      .find((value): value is string => typeof value === 'string' && value.trim().length > 0)
      || email?.split('@')[0],
  };

  setCachedAuthUser(token, authenticatedUser);
  logApiStage(req, 'auth', authStartedAt, {
    cache: 'miss',
    algorithm: data?.header?.alg || null,
  });
  return authenticatedUser;
}
