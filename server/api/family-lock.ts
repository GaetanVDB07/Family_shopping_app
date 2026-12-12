import { and, eq, count, ne, sql } from 'drizzle-orm';
import { familyMembers, families, type FamilyMember } from '../../shared/schema.js';
import { generateFamilyCode } from '../../shared/join-security.js';
import { getDatabase, type Database, type Transaction } from './database.js';
import { HttpError, requireFamilyId } from './http.js';

export async function countFamilyAdmins(database: Database, familyId: string, options: { excludeUserId?: string } = {}) {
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

export async function countFamilyMembers(database: Database, familyId: string, options: { excludeUserId?: string } = {}) {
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

// Helper function to generate unique family codes
export async function generateUniqueFamilyCode(database: Database) {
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

// Lock the family before reading roles or counting admins. Every membership
// change, including joins, takes this same lock until commit.
export async function withFamilyLock<T>(familyId: unknown, userId: string, operation: (tx: Transaction, id: string, membership: FamilyMember) => Promise<T>, adminOnly = true) {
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

export async function getTargetMember(tx: Transaction, familyId: string, memberId: string) {
  const [target] = await tx.select().from(familyMembers)
    .where(and(eq(familyMembers.id, memberId), eq(familyMembers.familyId, familyId)))
    .limit(1);
  if (!target) throw new HttpError(404, 'Member not found');
  return target;
}

export async function rotateInvitation(tx: Transaction, familyId: string) {
  const code = await generateUniqueFamilyCode(tx);
  const [invite] = await tx.update(families)
    .set({ code, codeExpiresAt: sql`now() + interval '30 days'` })
    .where(eq(families.id, familyId))
    .returning({ code: families.code, codeExpiresAt: families.codeExpiresAt });
  if (!invite) throw new HttpError(409, 'Family changed during invitation renewal');
  return invite;
}
