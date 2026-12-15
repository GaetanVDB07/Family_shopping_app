import { eq, and } from 'drizzle-orm';
import { familyMembers, families } from '../../shared/schema.js';
import { checkJoinRateLimit, normalizeFamilyCode } from '../../shared/join-security.js';
import {
  createFamilyRequestSchema, joinFamilyRequestSchema, familyIdRequestSchema,
  renameFamilyRequestSchema, transferAdminRequestSchema,
} from '../../shared/api-validation.js';
import { lockActiveAccount } from './account.js';
import { authenticateUser } from './auth.js';
import { getDatabase } from './database.js';
import {
  countFamilyAdmins, generateUniqueFamilyCode, getTargetMember, rotateInvitation, withFamilyLock,
} from './family-lock.js';
import { bodyFamilyId, HttpError, parseRequestBody, type ApiRequest, type ApiResponse } from './http.js';

export async function handleCreateFamily(req: ApiRequest, res: ApiResponse) {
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
        userEmail: user.email ?? '',
        userName: user.name,
        role: 'admin',
      });

    return created;
  });

  return res.status(201).json({ family });
}

export async function handleJoinFamily(req: ApiRequest, res: ApiResponse) {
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
      userEmail: user.email ?? '',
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

export async function handleRenewInvite(req: ApiRequest, res: ApiResponse) {
  const user = await authenticateUser(req);
  const { familyId } = parseRequestBody(familyIdRequestSchema, req.body);
  const invite = await withFamilyLock(familyId, user.id, rotateInvitation);
  return res.status(200).json(invite);
}

export async function handleDeleteFamily(req: ApiRequest, res: ApiResponse, familyId: unknown) {
  const user = await authenticateUser(req);
  await withFamilyLock(familyId, user.id, async (tx, id) => {
    await tx.delete(families).where(eq(families.id, id));
  });
  return res.status(200).json({ message: 'Family deleted successfully' });
}

export async function handleLeaveFamily(req: ApiRequest, res: ApiResponse) {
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

export async function handleRemoveFamilyMember(req: ApiRequest, res: ApiResponse, memberId: string) {
  const user = await authenticateUser(req);
  const requestUrl = new URL(req.url, 'http://localhost');
  const familyId = requestUrl.searchParams.get('familyId') || bodyFamilyId(req.body);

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

export async function handleRenameFamily(req: ApiRequest, res: ApiResponse, familyId: string) {
  const user = await authenticateUser(req);
  const { name } = parseRequestBody(renameFamilyRequestSchema, req.body);
  const [family] = await withFamilyLock(familyId, user.id, (tx, id) =>
    tx.update(families).set({ name }).where(eq(families.id, id)).returning(),
  );
  return res.status(200).json({ family });
}

export async function handleTransferAdmin(req: ApiRequest, res: ApiResponse) {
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
