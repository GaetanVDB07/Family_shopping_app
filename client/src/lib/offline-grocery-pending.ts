import { groceryCreateRef } from "@shared/grocery-create-ref";
import type { GroceryItem } from "@shared/schema";
import { inspectGroceryQueue, resolveItemId } from "@/lib/offline-grocery-queue";

export type GroceryItemsResult = GroceryItem[] & { isOfflineData?: boolean };

export function withOfflineFlag(items: GroceryItem[], isOfflineData: boolean): GroceryItemsResult {
  return Object.assign([...items], { isOfflineData });
}

export function applyQueuedGroceryMutations(
  familyId: string,
  items: GroceryItem[],
  userId: string,
): GroceryItem[] {
  // An echo can also land just after replay removed the queue entry but
  // before the refetch replaced the temporary row in the query cache.
  const rows = items.some(item => item.id < 0)
    ? items.filter(item => {
        if (item.id > 0) return true;
        const remoteId = resolveItemId(familyId, userId, item.id);
        return remoteId === item.id || !items.some(row => row.id === remoteId);
      })
    : items;
  return inspectGroceryQueue(familyId, userId).ready.reduce<GroceryItem[]>(
    (currentItems, mutation) => {
      if (mutation.type === "add") {
        const { tempId } = mutation.payload;
        const ref = groceryCreateRef(userId, familyId, mutation.clientMutationId);
        const saved = currentItems.find(item => item.id > 0 && item.familyId === familyId && item.createRef === ref);
        if (saved) {
          // Keep the ID used by pending edits and Undo until the POST is
          // acknowledged. A refresh or Realtime can deliver the saved row first.
          return currentItems.filter(item => item.id !== tempId)
            .map(item => item === saved ? { ...saved, id: tempId } : item);
        }
        if (currentItems.some((item) => item.id === tempId)) {
          return currentItems;
        }

        const now = new Date(mutation.createdAt);
        return [
          ...currentItems,
          {
            id: mutation.payload.tempId,
            listId: mutation.payload.listId,
            priceCents: mutation.payload.priceCents,
            barcode: mutation.payload.barcode,
            name: mutation.payload.name,
            quantity: mutation.payload.quantity ?? null,
            unit: mutation.payload.unit ?? null,
            notes: mutation.payload.notes ?? null,
            completed: mutation.payload.completed,
            addedBy: mutation.payload.addedByName ?? mutation.payload.addedBy ?? "Offline",
            addedByName: mutation.payload.addedByName ?? null,
            familyId,
            addedAt: now,
            sortOrder: currentItems.length,
            completedAt: null,
            archivedAt: null,
            createdAt: now,
          },
        ];
      }

      // The POST may have finished while the user was editing a temporary row.
      // Both a stale in-memory row and a refreshed server snapshot are valid.
      const { id } = mutation.payload;
      const remoteId = resolveItemId(familyId, userId, id);
      const matches = (item: GroceryItem) => item.id === id || item.id === remoteId;
      if (mutation.type === "toggle") {
        return currentItems.map((item) =>
          matches(item)
            ? { ...item, completed: mutation.payload.completed }
            : item,
        );
      }

      if (mutation.type === "edit") {
        return currentItems.map((item) =>
          matches(item)
            ? { ...item, ...mutation.payload.updates }
            : item,
        );
      }

      return currentItems.filter((item) => !matches(item));
    },
    rows,
  );
}
