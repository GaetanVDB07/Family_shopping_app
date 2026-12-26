import { and, eq } from 'drizzle-orm';
import { families, familyMembers, type FamilyMember } from '../../shared/schema.js';
import { getDatabase, type Database, type Transaction } from './database.js';
import { HttpError, requireFamilyId } from './http.js';

export async function getUserFamilyMembership(database: Database, userId: string, familyId: string, lockMembership = false) {
  const query = database
    .select()
    .from(familyMembers)
    .where(and(eq(familyMembers.userId, userId), eq(familyMembers.familyId, familyId)))
    .limit(1);
  const [membership] = await (lockMembership ? query.for('share') : query);

  if (!membership) {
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
    const id = requireFamilyId(familyId);
    await tx.select({ id: families.id }).from(families)
      .where(eq(families.id, id)).for('update');
    const membership = await getUserFamilyMembership(tx, userId, id, true);
    return operation(tx, membership);
  });
}
