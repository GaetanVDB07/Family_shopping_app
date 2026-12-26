import { groceryCreateRef } from "../../shared/grocery-create-ref.js";
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { z } from 'zod';
import { groceryItems, type GroceryItem, type FamilyMember } from '../../shared/schema.js';
import {
  createGroceryItemRequestSchema, updateGroceryItemRequestSchema, deleteGroceryItemRequestSchema,
  type expectedGroceryItemSchema,
} from '../../shared/api-validation.js';
import { authenticateUser, type Shopper } from './auth.js';
import type { Database, Transaction } from './database.js';
import { withGroceryWrite } from './grocery-lock.js';
import { assertShoppingList, listFilter, reopenedPrice, updatePurchases } from './shopping.js';
import {
  formatGroceryItemAddedBy, resolveMemberDisplayName, resolveDenormalizedAddedByName,
} from './grocery-read.js';
import { HttpError, parseRequestBody, type ApiRequest, type ApiResponse } from './http.js';

type CreateItem = z.output<typeof createGroceryItemRequestSchema>;
type CreatedItem = GroceryItem | { id: number; deleted: true };
type ExpectedItem = z.output<typeof expectedGroceryItemSchema>;

// Called only inside withGroceryWrite. Lock the row as well so a concurrent
// maintenance job cannot change it between comparison and write.
async function checkExpectedItem(
  tx: Transaction, familyId: string, itemId: number, expected: ExpectedItem,
  desired: Partial<GroceryItem> = {}, deleting = false,
) {
  const [item] = await tx.select().from(groceryItems).where(and(
    eq(groceryItems.id, itemId), eq(groceryItems.familyId, familyId),
  )).limit(1).for('update');
  // A repeated delete must not look like a conflict: the item is already gone.
  if (!item || (deleting && item.archivedAt)) throw new HttpError(404, 'Item not found');
  for (const key of Object.keys(expected) as (keyof ExpectedItem)[]) {
    if (item[key] !== expected[key] && item[key] !== desired[key]) {
      throw new HttpError(409, 'Item changed on another device');
    }
  }
  return item;
}

async function insertGroceryItem(database: Database, input: CreateItem, user: Shopper, membership: FamilyMember) {
  const { name, quantity, unit, notes, listId, priceCents, barcode, completed = false } = input;
  const { familyId } = membership;
  await assertShoppingList(database, familyId, listId);
  const sortOrder = sql<number>`(
    SELECT COALESCE(MAX(${groceryItems.sortOrder}), -1) + 1
    FROM ${groceryItems}
    WHERE ${and(eq(groceryItems.familyId, familyId), listFilter(listId), isNull(groceryItems.archivedAt))}
  )`;

  const addedByName = resolveMemberDisplayName(membership, user);
  const [item] = await database.insert(groceryItems).values({
    name, quantity, unit, notes, completed, listId, priceCents, barcode,
    completedAt: completed ? new Date() : null,
    // The same mutation ID from two family members identifies two independent adds.
    createRef: input.clientMutationId ? groceryCreateRef(user.id, familyId, input.clientMutationId) : null,
    addedBy: user.id,
    addedByName,
    familyId,
    sortOrder,
  }).returning();
  if (completed && priceCents != null) await updatePurchases(database, familyId, [item.id], 'record');
  return { ...item, addedBy: addedByName };
}

async function createOnce(tx: Transaction, input: CreateItem, user: Shopper, membership: FamilyMember): Promise<CreatedItem> {
  const { clientMutationId } = input;
  const { familyId } = membership;
  // A concurrent retry waits for the winner to commit or roll back. The
  // receipt and grocery item always commit together in this transaction.
  const claim = await tx.execute(sql`
    INSERT INTO shopping_private.create_receipts (user_id, family_id, mutation_id)
    VALUES (${user.id}, ${familyId}, ${clientMutationId})
    ON CONFLICT DO NOTHING
    RETURNING mutation_id
  `);
  const scope = sql`user_id = ${user.id} AND family_id = ${familyId} AND mutation_id = ${clientMutationId}`;
  if (!claim.rowCount) {
    const { rows: [receipt] } = await tx.execute<{ item_id: number }>(sql`
      SELECT item_id FROM shopping_private.create_receipts WHERE ${scope}
    `);
    const [existing] = await tx.select().from(groceryItems).where(and(
      eq(groceryItems.id, receipt.item_id), eq(groceryItems.familyId, familyId),
    )).limit(1);
    if (!existing) return { id: receipt.item_id, deleted: true };
    const addedBy = await formatGroceryItemAddedBy(tx, familyId, existing, membership, user);
    return { ...existing, addedBy };
  }

  const item = await insertGroceryItem(tx, input, user, membership);
  await tx.execute(sql`
    UPDATE shopping_private.create_receipts SET item_id = ${item.id} WHERE ${scope}
  `);
  return item;
}

export async function handleCreateGroceryItem(req: ApiRequest, res: ApiResponse) {
  const user = await authenticateUser(req);
  const input = parseRequestBody(createGroceryItemRequestSchema, req.body);
  const item = await withGroceryWrite<CreatedItem>(user.id, input.familyId, (tx, membership) =>
    input.clientMutationId
      ? createOnce(tx, input, user, membership)
      : insertGroceryItem(tx, input, user, membership),
  );
  return res.status('deleted' in item ? 200 : 201).json(item);
}

export async function handleUpdateGroceryItem(req: ApiRequest, res: ApiResponse, itemId: number) {
  const user = await authenticateUser(req);
  const { name, completed, quantity, unit, notes, familyId, expected, priceCents, barcode } = parseRequestBody(
    updateGroceryItemRequestSchema,
    req.body,
  );
  const result = await withGroceryWrite(user.id, familyId, async (tx, userFamily) => {
    const updates: Partial<GroceryItem> = {};
    if (priceCents !== undefined) updates.priceCents = priceCents;
    if (barcode !== undefined) updates.barcode = barcode;
    if (name !== undefined) {
      updates.name = name;
    }
    if (completed !== undefined) {
      updates.completed = completed;
      if (completed === true) {
        updates.completedAt = new Date();
      } else if (completed === false) {
        updates.completedAt = null;
      }
    }
    if (notes !== undefined) {
      updates.notes = notes;
    }
    if (quantity !== undefined) {
      updates.quantity = quantity;
    }
    if (unit !== undefined) {
      updates.unit = unit;
    }

    const checked = expected
      ? await checkExpectedItem(tx, userFamily.familyId, itemId, expected, updates)
      : undefined;
    // Lost responses can cause identical writes to replay. Preserve purchase
    // timestamps and attribution when the intended state is already present.
    if (checked && checked.completed === completed) {
      delete updates.completed;
      delete updates.completedAt;
    }
    if (checked && !Object.keys(updates).length) {
      const addedBy = await formatGroceryItemAddedBy(tx, userFamily.familyId, checked, userFamily, user);
      return { ...checked, addedBy };
    }
    if (updates.completed === false) {
      const [existingItem] = checked ? [checked] : await tx
        .select({
          completed: groceryItems.completed,
          archivedAt: groceryItems.archivedAt,
        })
        .from(groceryItems)
        .where(and(
          eq(groceryItems.id, itemId),
          eq(groceryItems.familyId, userFamily.familyId),
        ))
        .limit(1);

      if (existingItem?.completed || existingItem?.archivedAt) {
        updates.addedAt = new Date();
        updates.addedBy = user.id;
        updates.addedByName = resolveMemberDisplayName(userFamily, user);
        updates.archivedAt = null;
      }
    }

    const [item] = await tx
      .update(groceryItems)
      .set(updates.completed === false && updates.priceCents === undefined
        ? { ...updates, priceCents: reopenedPrice } : updates)
      .where(and(
        eq(groceryItems.id, itemId),
        eq(groceryItems.familyId, userFamily.familyId)
      ))
      .returning();

    if (!item) {
      throw new HttpError(404, 'Item not found');
    }

    if (updates.completed === false || updates.priceCents === null) {
      await updatePurchases(tx, userFamily.familyId, [item.id], 'undo');
    } else if (item.completed && item.priceCents != null && !item.archivedAt) {
      await updatePurchases(tx, userFamily.familyId, [item.id], 'record');
    }

    const addedBy = await formatGroceryItemAddedBy(
      tx,
      userFamily.familyId,
      item,
      userFamily,
      user,
    );

    return {
      ...item,
      addedBy,
      addedByName: resolveDenormalizedAddedByName(item.addedByName, addedBy),
    };
  });
  return res.status(200).json(result);
}

export async function handleDeleteGroceryItem(req: ApiRequest, res: ApiResponse, itemId: number) {
  const user = await authenticateUser(req);
  const requestUrl = new URL(req.url, 'http://localhost');
  const body = parseRequestBody(deleteGroceryItemRequestSchema, req.body);
  const familyId = requestUrl.searchParams.get('familyId') ?? body.familyId;
  const result = await withGroceryWrite(user.id, familyId, async (tx, userFamily) => {
    const [existingItem] = body.expected
      ? [await checkExpectedItem(tx, userFamily.familyId, itemId, body.expected, {}, true)]
      : await tx
      .select({
        id: groceryItems.id,
        completed: groceryItems.completed,
      })
      .from(groceryItems)
      .where(and(
        eq(groceryItems.id, itemId),
        eq(groceryItems.familyId, userFamily.familyId),
        isNull(groceryItems.archivedAt),
      ))
      .limit(1);

    if (!existingItem) {
      throw new HttpError(404, 'Item not found');
    }

    if (existingItem.completed) {
      const [archivedItem] = await tx
        .update(groceryItems)
        .set({ archivedAt: new Date() })
        .where(and(
          eq(groceryItems.id, itemId),
          eq(groceryItems.familyId, userFamily.familyId),
        ))
        .returning();

      if (archivedItem.priceCents != null) {
        await updatePurchases(tx, userFamily.familyId, [itemId], 'archive');
      }
      return {
        message: 'Item archived successfully',
        archived: true,
        item: archivedItem,
      };
    }

    const deletedItems = await tx
      .delete(groceryItems)
      .where(and(
        eq(groceryItems.id, itemId),
        eq(groceryItems.familyId, userFamily.familyId),
      ))
      .returning();

    if (deletedItems.length === 0) {
      throw new HttpError(404, 'Item not found');
    }

    return { message: 'Item deleted successfully', archived: false };
  });
  return res.status(200).json(result);
}
