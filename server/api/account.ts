import { eq, sql } from 'drizzle-orm';
import type { SupabaseClient } from '@supabase/supabase-js';
import { familyMembers, families } from '../../shared/schema.js';
import { authenticateUser, getSupabaseServiceClient } from './auth.js';
import { getDatabase, pingDatabase, type Database, type Transaction } from './database.js';
import { countFamilyAdmins, countFamilyMembers, rotateInvitation } from './family-lock.js';
import { assertCronAuthorized, HttpError, isProduction, type ApiRequest, type ApiResponse } from './http.js';

// Verify the database and process outstanding account deletions.
export async function handleKeepalive(req: ApiRequest, res: ApiResponse) {
  assertCronAuthorized(req);

  // Ensure DB client is initialized and touch Postgres
  const database = await pingDatabase();

  // Only an authenticated cron call may retry deletion, even in development.
  if (process.env.CRON_SECRET) {
    await database.execute(sql`DELETE FROM shopping_private.join_attempts WHERE resets_at < now()`);
    const service = getSupabaseServiceClient();
    if (service) await retryPendingAccountDeletions(database, service);
    else if (isProduction()) throw new HttpError(503, 'Deletion retries not configured');
    // Housekeeping for optional reports must never block account deletion retries.
    await database.execute(sql`DELETE FROM shopping_private.usage_totals
      WHERE day < (CURRENT_TIMESTAMP AT TIME ZONE 'Europe/Brussels')::date - 59`);
  }

  return res.status(200).json({ ok: true, message: 'keepalive ok' });
}

// Account deletion, joining, and creating families share a per-user lock.
// Once deletion commits, an old access token cannot establish new memberships.
async function lockAccount(tx: Transaction, userId: string) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${userId}, 0))`);
}

export async function lockActiveAccount(tx: Transaction, userId: string) {
  await lockAccount(tx, userId);
  const { rows } = await tx.execute(sql`
    SELECT 1 FROM shopping_private.account_deletions WHERE user_id = ${userId}
  `);
  if (rows.length) throw new HttpError(403, 'Account deletion has already been requested');
}

async function finishAccountDeletion(database: Database, client: SupabaseClient, userId: string) {
  const { error } = await client.auth.admin.deleteUser(userId);
  // A prior attempt may have succeeded before it could record completion.
  if (error && error.code !== 'user_not_found') throw error;
  await database.execute(sql`
    UPDATE shopping_private.account_deletions SET completed_at = now() WHERE user_id = ${userId}
  `);
}

async function retryPendingAccountDeletions(database: Database, client: SupabaseClient) {
  // Retain a short tombstone beyond the access-token lifetime, then drop it.
  await database.execute(sql`
    DELETE FROM shopping_private.account_deletions WHERE completed_at < now() - interval '7 days'
  `);
  const { rows } = await database.execute<{ user_id: string }>(sql`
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

export async function handleDeleteAccount(req: ApiRequest, res: ApiResponse) {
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
