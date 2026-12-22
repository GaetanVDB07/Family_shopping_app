import type { User } from '@supabase/supabase-js';
import { isValidJoinCode, normalizeJoinCodeInput } from '@/lib/family-code';

export const PENDING_JOIN_CODE_KEY = 'pendingFamilyJoinCode';

export function parseJoinCodeFromSearch(search: string): string | null {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const raw = params.get('code');
  if (!raw) {
    return null;
  }

  const normalized = normalizeJoinCodeInput(raw);
  return isValidJoinCode(normalized) ? normalized : null;
}

export function storePendingJoinCode(code: string): void {
  sessionStorage.setItem(PENDING_JOIN_CODE_KEY, normalizeJoinCodeInput(code));
}

export function readPendingJoinCode(): string | null {
  const stored = sessionStorage.getItem(PENDING_JOIN_CODE_KEY);
  if (!stored) {
    return null;
  }

  const normalized = normalizeJoinCodeInput(stored);
  return isValidJoinCode(normalized) ? normalized : null;
}

export function clearPendingJoinCode(): void {
  sessionStorage.removeItem(PENDING_JOIN_CODE_KEY);
}

type InvitedUser = Pick<User, 'created_at' | 'user_metadata'> | null;

// The confirmation mail opens a new tab, or even another device. The account
// carries the code there. Older accounts ignore it: invitations last 30 days.
function readAccountJoinCode(user?: InvitedUser): string | null {
  const code = user?.user_metadata?.invite_code;
  const age = Date.now() - Date.parse(user?.created_at ?? '');
  return typeof code === 'string' && isValidJoinCode(code) && age < 30 * 86_400_000 ? code : null;
}

/** Prefer URL ?code=, then sessionStorage (survives login redirect), then the new account. */
export function resolveInitialJoinCode(search = window.location.search, user?: InvitedUser): string | null {
  return parseJoinCodeFromSearch(search) ?? readPendingJoinCode() ?? readAccountJoinCode(user);
}

export function buildFamilyInviteUrl(code: string, origin = window.location.origin): string {
  const normalized = normalizeJoinCodeInput(code);
  return `${origin}/family-setup?code=${normalized}`;
}

export function captureInviteCodeFromUrl(): string | null {
  const code = parseJoinCodeFromSearch(window.location.search);
  if (!code) {
    return null;
  }

  storePendingJoinCode(code);

  const url = new URL(window.location.href);
  url.searchParams.delete('code');
  const next = `${url.pathname}${url.search}${url.hash}`;
  window.history.replaceState({}, '', next);

  return code;
}
