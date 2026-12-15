import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { sql } from "drizzle-orm";
import { randomInt } from "node:crypto";

const FAMILY_CODE_PATTERN = /^\d{6}$/;
const JOIN_RATE_MAX_ATTEMPTS = 20;

export function generateFamilyCode() {
  return randomInt(100000, 1_000_000).toString();
}

export function isValidFamilyCode(code: unknown) {
  return typeof code === "string" && FAMILY_CODE_PATTERN.test(code.trim());
}

export function normalizeFamilyCode(code: unknown) {
  if (typeof code !== "string") {
    return null;
  }

  const trimmed = code.trim();
  return FAMILY_CODE_PATTERN.test(trimmed) ? trimmed : null;
}

// One atomic, autocommitted counter shared by all API instances. Failed joins
// still consume attempts because this write precedes the membership transaction.
export async function checkJoinRateLimit(database: Pick<NodePgDatabase, 'execute'>, userId: string) {
  const { rows: [entry] } = await database.execute<{ attempts: number; retry_ms: string }>(sql`
    INSERT INTO shopping_private.join_attempts AS prior (user_id, attempts, resets_at)
    VALUES (${userId}, 1, now() + interval '15 minutes')
    ON CONFLICT (user_id) DO UPDATE SET
      attempts = CASE WHEN prior.resets_at <= now() THEN 1 ELSE prior.attempts + 1 END,
      resets_at = CASE WHEN prior.resets_at <= now() THEN excluded.resets_at ELSE prior.resets_at END
    RETURNING attempts, ceil(extract(epoch FROM resets_at - now()) * 1000) AS retry_ms
  `);
  if (entry.attempts > JOIN_RATE_MAX_ATTEMPTS) {
    return { allowed: false, retryAfterMs: Number(entry.retry_ms) };
  }

  return { allowed: true };
}
