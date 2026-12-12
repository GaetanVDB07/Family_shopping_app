import { and, asc, count, eq } from 'drizzle-orm';
import { families, familyMembers, type FamilyMember } from '../../shared/schema.js';
import { getDatabase, type Database, type Transaction } from './database.js';
import { HttpError, requireFamilyId } from './http.js';

async function countUserFamilyMemberships(database: Database, userId: string) {
  const [result] = await database
    .select({ count: count(familyMembers.id) })
    .from(familyMembers)
    .where(eq(familyMembers.userId, userId));

  return Number(result?.count ?? 0);
}

export async function getUserFamilyMembership(database: Database, userId: string, familyId: string | null = null, lockMembership = false) {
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

// Serialize writes within a family so a reorder sees a stable list and
// concurrent inserts cannot pick the same sort position. Just like admin
// actions, lock the family before checking membership. Respond after commit.
export async function withGroceryWrite<T>(userId: string, familyId: unknown, operation: (tx: Transaction, membership: FamilyMember) => Promise<T>) {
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
