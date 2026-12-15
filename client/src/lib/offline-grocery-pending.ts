import type { GroceryItem } from "@shared/schema";
import { inspectGroceryQueue, resolveItemId } from "@/lib/offline-grocery-queue";

export function applyQueuedGroceryMutations(
  familyId: string,
  items: GroceryItem[],
  userId: string,
): GroceryItem[] {
  return inspectGroceryQueue(familyId, userId).ready.reduce<GroceryItem[]>(
    (currentItems, mutation) => {
      if (mutation.type === "add") {
        if (currentItems.some((item) => item.id === mutation.payload.tempId)) {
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
            addedBy: mutation.payload.addedBy ?? "Offline",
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
    items,
  );
}
