import { and, asc, count, eq, inArray } from 'drizzle-orm';
import { familyMembers, families, type FamilyMember } from '../../shared/schema.js';
import { authenticateUser } from './auth.js';
import { getDatabase, type Database } from './database.js';
import { fetchGroceryItemsForFamily } from './grocery-read.js';
import { logApiStage, requireFamilyId, type ApiRequest, type ApiResponse } from './http.js';

async function selectPrimaryFamilyMembership(database: Database, userId: string) {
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

function invitationForRole(role: string, code: string, codeExpiresAt: Date) {
  return role === 'admin' ? { code, codeExpiresAt } : { code: '' };
}

export async function handleGetUserFamily(req: ApiRequest, res: ApiResponse) {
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

export async function handleGetUserFamilies(req: ApiRequest, res: ApiResponse) {
  const user = await authenticateUser(req);
  const databaseStartedAt = Date.now();
  const database = await getDatabase();
  logApiStage(req, 'database_ready', databaseStartedAt);

  const userFamilies = await fetchUserFamilies(database, user.id, req);

  return res.status(200).json(userFamilies);
}

async function selectUserFamilyRows(database: Database, userId: string, req: ApiRequest) {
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

async function fetchFamilyMemberCounts(database: Database, familyIds: string[], req: ApiRequest) {
  const memberCountByFamilyId = new Map<string, number>();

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

function mapUserFamilies(rows: Awaited<ReturnType<typeof selectUserFamilyRows>>, memberCountByFamilyId: Map<string, number>) {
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

async function fetchUserFamilies(database: Database, userId: string, req: ApiRequest) {
  const rows = await selectUserFamilyRows(database, userId, req);
  const memberCountByFamilyId = await fetchFamilyMemberCounts(
    database,
    rows.map((row) => row.familyId),
    req,
  );
  return mapUserFamilies(rows, memberCountByFamilyId);
}

export async function handleBootstrap(req: ApiRequest, res: ApiResponse) {
  const user = await authenticateUser(req);
  const databaseStartedAt = Date.now();
  const database = await getDatabase();
  logApiStage(req, 'database_ready', databaseStartedAt);

  const familyRows = await selectUserFamilyRows(database, user.id, req);
  const requestedFamilyId = new URL(req.url, 'http://localhost').searchParams.get('familyId');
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

function familyMemberDetails(members: FamilyMember[], role: string) {
  if (role === 'admin') return members;
  return members.map(({ userEmail, ...member }) => ({
    ...member,
    userName: member.userName?.trim() || userEmail?.split('@')[0] || 'Onbekend',
  }));
}

export async function handleGetFamilyDetails(req: ApiRequest, res: ApiResponse) {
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

export async function handleGetFamilyMemberNames(req: ApiRequest, res: ApiResponse, familyId: string) {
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

export async function handleGetFamilyDetailsByID(req: ApiRequest, res: ApiResponse, familyId: string) {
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
