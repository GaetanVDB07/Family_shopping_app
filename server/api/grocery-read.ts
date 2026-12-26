import { and, asc, desc, eq, inArray, isNotNull, isNull, or } from 'drizzle-orm';
import { familyMembers, groceryItems, type GroceryItem, type FamilyMember } from '../../shared/schema.js';
import { authenticateUser, type Shopper } from './auth.js';
import { getDatabase, type Database } from './database.js';
import { getUserFamilyMembership } from './grocery-lock.js';
import { logApiStage, sendSnapshot, type ApiRequest, type ApiResponse } from './http.js';

type GroceryRow = Omit<GroceryItem, 'addedBy'> & { addedByUserId: string };

async function resolveAddedByDisplayName(database: Database, familyId: string, userId: string) {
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

function looksLikeAuthUserId(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

export function resolveDenormalizedAddedByName(existingName: string | null, displayName: string) {
  if (existingName) {
    return existingName;
  }

  return looksLikeAuthUserId(displayName) ? null : displayName;
}

export function resolveMemberDisplayName(member: FamilyMember, user: Shopper) {
  return member?.userName
    || user?.name
    || user?.email?.split('@')[0]
    || 'Onbekend';
}

function mapGroceryItemResponse(row: GroceryRow, nameByUserId: Map<string, string>) {
  const displayName = row.addedByName
    ?? nameByUserId.get(row.addedByUserId)
    ?? row.addedByUserId;

  return {
    id: row.id,
    createRef: row.createRef,
    name: row.name,
    quantity: row.quantity,
    unit: row.unit,
    notes: row.notes,
    listId: row.listId,
    priceCents: row.priceCents,
    barcode: row.barcode,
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

export async function formatGroceryItemAddedBy(database: Database, familyId: string, item: GroceryItem, userFamily: FamilyMember, user: Shopper) {
  if (item.addedByName) {
    return item.addedByName;
  }

  if (item.addedBy === user.id) {
    return resolveMemberDisplayName(userFamily, user);
  }

  const addedBy = await resolveAddedByDisplayName(database, familyId, item.addedBy);
  return addedBy;
}

async function resolveGroceryRows(database: Database, familyId: string, rows: GroceryRow[]) {
  const userIds = [...new Set(rows.filter((row) => row.addedByName == null).map((row) => row.addedByUserId))];
  if (!userIds.length) {
    const noFallbacks = new Map<string, string>();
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

const groceryColumns = {
  id: groceryItems.id,
  createRef: groceryItems.createRef,
  name: groceryItems.name,
  quantity: groceryItems.quantity,
  unit: groceryItems.unit,
  notes: groceryItems.notes,
  listId: groceryItems.listId,
  priceCents: groceryItems.priceCents,
  barcode: groceryItems.barcode,
  completed: groceryItems.completed,
  addedByUserId: groceryItems.addedBy,
  addedByName: groceryItems.addedByName,
  familyId: groceryItems.familyId,
  addedAt: groceryItems.addedAt,
  sortOrder: groceryItems.sortOrder,
  completedAt: groceryItems.completedAt,
  archivedAt: groceryItems.archivedAt,
  createdAt: groceryItems.createdAt,
};

export async function fetchGroceryItemsForFamily(database: Database, familyId: string) {
  const rows = await database
    .select(groceryColumns)
    .from(groceryItems)
    .where(and(
      eq(groceryItems.familyId, familyId),
      isNull(groceryItems.archivedAt),
    ))
    .orderBy(asc(groceryItems.sortOrder), asc(groceryItems.addedAt));

  return resolveGroceryRows(database, familyId, rows);
}

async function fetchGroceryHistoryForFamily(database: Database, familyId: string, limit = 100) {
  const rows = await database
    .select(groceryColumns)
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

export async function handleGetGroceryItems(req: ApiRequest, res: ApiResponse) {
  const user = await authenticateUser(req);
  const database = await getDatabase();
  const requestUrl = new URL(req.url, 'http://localhost');
  const familyId = requestUrl.searchParams.get('familyId');

  const userFamily = await getUserFamilyMembership(database, user.id, familyId);

  if (!userFamily) {
    return res.status(404).json({ message: 'No family found' });
  }

  const items = await fetchGroceryItemsForFamily(database, userFamily.familyId);

  return res.status(200).json(items);
}

export async function handleGetGroceryItemsByFamily(req: ApiRequest, res: ApiResponse, familyId: string) {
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

  return sendSnapshot(req, res, user.id, items);
}

export async function handleGetGroceryHistoryByFamily(req: ApiRequest, res: ApiResponse, familyId: string) {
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
