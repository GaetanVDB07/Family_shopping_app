import { and, asc, count, eq, inArray, isNull, sql } from 'drizzle-orm';
import { groceryItems } from '../../shared/schema.js';
import { bulkListRequestSchema, cleanupDuplicatesRequestSchema, reorderGroceryItemsRequestSchema } from '../../shared/api-validation.js';
import { listFilter, reopenedPrice, requestedList, updatePurchases } from './shopping.js';
import { authenticateUser } from './auth.js';
import type { Transaction } from './database.js';
import { withGroceryWrite } from './grocery-lock.js';
import { fetchGroceryItemsForFamily, resolveMemberDisplayName } from './grocery-read.js';
import { HttpError, isProduction, parseRequestBody, type ApiRequest, type ApiResponse } from './http.js';

function bulkList(req: ApiRequest) {
  return requestedList(req, parseRequestBody(bulkListRequestSchema, req.body).listId);
}

async function batchUpdateGrocerySortOrder(tx: Transaction, familyId: string, orderedIds: number[], listId: string | null) {
  await tx.execute(sql`
    UPDATE public.grocery_items AS gi
    SET sort_order = reorder.position - 1
    FROM unnest(${sql.param(orderedIds)}::int[]) WITH ORDINALITY AS reorder(id, position)
    WHERE gi.id = reorder.id
      AND gi.family_id = ${familyId}::uuid
      AND ${listId ? sql`gi.list_id = ${listId}` : sql`gi.list_id IS NULL`}
      AND gi.completed = false
      AND gi.archived_at IS NULL
      AND gi.sort_order IS DISTINCT FROM reorder.position - 1
  `);
}

export async function handleReorderGroceryItems(req: ApiRequest, res: ApiResponse) {
  const user = await authenticateUser(req);
  const { familyId, orderedIds, listId: bodyList } = parseRequestBody(
    reorderGroceryItemsRequestSchema,
    req.body,
  );
  const listId = requestedList(req, bodyList);
  const result = await withGroceryWrite(user.id, familyId, async (tx, userFamily) => {
    const pendingItems = await tx
      .select({ id: groceryItems.id })
      .from(groceryItems)
      .where(and(
        eq(groceryItems.familyId, userFamily.familyId),
        listFilter(listId),
        eq(groceryItems.completed, false),
        isNull(groceryItems.archivedAt),
      ));

    const pendingIds = new Set(pendingItems.map((item) => item.id));
    const orderedSet = new Set(orderedIds);

    if (orderedSet.size !== orderedIds.length) {
      throw new HttpError(400, 'Dubbele item-ID\'s zijn niet toegestaan');
    }

    if (orderedIds.length !== pendingIds.size) {
      throw new HttpError(400, 'Alle openstaande items moeten worden meegestuurd');
    }

    for (const id of orderedIds) {
      if (!pendingIds.has(id)) {
        throw new HttpError(400, 'Ongeldige item-ID\'s');
      }
    }

    await batchUpdateGrocerySortOrder(tx, userFamily.familyId, orderedIds, listId);

    const items = await fetchGroceryItemsForFamily(tx, userFamily.familyId);
    return { items };
  });
  return res.status(200).json(result);
}

export async function handleDeleteAllGroceryItems(req: ApiRequest, res: ApiResponse, familyId: string) {
  const user = await authenticateUser(req);
  const listId = bulkList(req);
  const result = await withGroceryWrite(user.id, familyId, async (tx, userFamily) => {
    const now = new Date();

    const deletedPending = await tx
      .delete(groceryItems)
      .where(and(
        listFilter(listId),
        eq(groceryItems.familyId, userFamily.familyId),
        eq(groceryItems.completed, false),
        isNull(groceryItems.archivedAt),
      ))
      .returning({ id: groceryItems.id });

    const archivedCompleted = await tx
      .update(groceryItems)
      .set({ archivedAt: now })
      .where(and(
        listFilter(listId),
        eq(groceryItems.familyId, userFamily.familyId),
        eq(groceryItems.completed, true),
        isNull(groceryItems.archivedAt),
      ))
      .returning({ id: groceryItems.id, priceCents: groceryItems.priceCents });

    await updatePurchases(tx, familyId, archivedCompleted.filter(row => row.priceCents != null).map(row => row.id), 'archive');

    return {
      message: 'List cleared successfully',
      deletedCount: deletedPending.length,
      archivedCount: archivedCompleted.length,
    };
  });
  return res.status(200).json(result);
}

export async function handleMarkAllItemsCompleted(req: ApiRequest, res: ApiResponse, familyId: string) {
  const user = await authenticateUser(req);
  const listId = bulkList(req);
  const result = await withGroceryWrite(user.id, familyId, async (tx, userFamily) => {
    // Mark all items as completed for this family
    const now = new Date();
    const updatedItems = await tx
      .update(groceryItems)
      .set({ completed: true, completedAt: now })
      .where(and(
        listFilter(listId),
        eq(groceryItems.familyId, userFamily.familyId),
        eq(groceryItems.completed, false),
        isNull(groceryItems.archivedAt),
      ))
      .returning();

    await updatePurchases(tx, familyId, updatedItems.filter(row => row.priceCents != null).map(row => row.id), 'record');
    return {
      message: 'All items marked as completed',
      updatedCount: updatedItems.length,
      items: updatedItems
    };
  });
  return res.status(200).json(result);
}

export async function handleMarkAllItemsPending(req: ApiRequest, res: ApiResponse, familyId: string) {
  const user = await authenticateUser(req);
  const listId = bulkList(req);
  const result = await withGroceryWrite(user.id, familyId, async (tx, userFamily) => {
    const addedByName = resolveMemberDisplayName(userFamily, user);

    // Mark completed items as pending and record who put them back on the list
    const now = new Date();
    const updatedItems = await tx
      .update(groceryItems)
      .set({
        completed: false,
        completedAt: null,
        priceCents: reopenedPrice,
        addedAt: now,
        addedBy: user.id,
        addedByName,
      })
      .where(and(
        listFilter(listId),
        eq(groceryItems.familyId, userFamily.familyId),
        eq(groceryItems.completed, true),
        isNull(groceryItems.archivedAt),
      ))
      .returning();

    await updatePurchases(tx, familyId, updatedItems.map(row => row.id), 'undo');
    return {
      message: 'All items marked as pending',
      updatedCount: updatedItems.length,
      items: updatedItems
    };
  });
  return res.status(200).json(result);
}

// Cleanup duplicate items handler
export async function handleCleanupDuplicates(req: ApiRequest, res: ApiResponse) {
  if (isProduction()) throw new HttpError(404, 'API route not found');
  const user = await authenticateUser(req);
  const { familyId, listId: bodyList } = parseRequestBody(cleanupDuplicatesRequestSchema, req.body);
  const listId = requestedList(req, bodyList);

  const result = await withGroceryWrite(user.id, familyId, async (tx, membership) => {
    if (membership.role !== 'admin') throw new HttpError(403, 'Only administrators can clean up duplicates');
    // Keep the oldest pending copy. Never touch history, completed items,
    // or similarly named items with different quantities, units or notes.
    const items = await tx.select().from(groceryItems).where(and(
      listFilter(listId),
      eq(groceryItems.familyId, familyId),
      eq(groceryItems.completed, false),
      isNull(groceryItems.archivedAt),
    )).orderBy(asc(groceryItems.createdAt), asc(groceryItems.id));
    const seen = new Set<string>();
    const duplicateIds = [];
    for (const item of items) {
      const key = JSON.stringify([item.name.toLowerCase(), item.quantity, item.unit, item.notes, item.priceCents, item.barcode]);
      if (seen.has(key)) duplicateIds.push(item.id);
      else seen.add(key);
    }
    const deleted = duplicateIds.length ? await tx.delete(groceryItems).where(and(
      listFilter(listId),
      eq(groceryItems.familyId, familyId),
      eq(groceryItems.completed, false),
      isNull(groceryItems.archivedAt),
      inArray(groceryItems.id, duplicateIds),
    )).returning({ id: groceryItems.id }) : [];
    const [remaining] = await tx.select({ count: count() }).from(groceryItems)
      .where(and(eq(groceryItems.familyId, familyId), listFilter(listId)));
    return {
      success: true,
      message: 'Cleanup complete',
      duplicatesFound: duplicateIds.length,
      duplicatesRemoved: deleted.length,
      totalItemsAfter: Number(remaining.count),
    };
  });
  return res.status(200).json(result);
}
