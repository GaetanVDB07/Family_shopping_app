import type { GroceryItem } from "@shared/schema";
import { clearFamilySnapshot } from "./family-snapshot";
import { purgeQueuedGroceryMutations } from "./offline-grocery-queue";
import { listCacheKey } from "./shopping-lists";
import { purgeReceiptDrafts } from "./receipt-draft-key";

function cachePrefix(userId: string) {
  return `grocery-items-cache:v2:${encodeURIComponent(userId)}:`;
}

function cacheKey(familyId: string, userId: string) {
  return cachePrefix(userId) + encodeURIComponent(familyId);
}

function removeSnapshot(key: string) {
  try {
    localStorage.removeItem(key);
  } catch {
    // A browser storage restriction must not prevent sign-out.
  }
}

export function purgeGrocerySnapshots(userId: string) {
  purgeReceiptDrafts(userId);
  const prefix = cachePrefix(userId);
  const lists = listCacheKey(userId, "");
  try {
    // Storage.key() order can change as soon as the number of keys changes.
    // Collect first so removing a grocery snapshot never skips a list name.
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(prefix) || key?.startsWith("grocery-items-cache:v1:") || key?.startsWith(lists)) {
        keys.push(key);
      }
    }
    keys.forEach(removeSnapshot);
  } catch {
    // The browser may have disabled persistent storage.
  }
}

export function purgeOfflineGroceryFamily(familyId: string, userId: string) {
  purgeReceiptDrafts(userId, familyId);
  removeSnapshot(listCacheKey(userId, familyId));
  removeSnapshot(cacheKey(familyId, userId));
  purgeQueuedGroceryMutations(familyId, userId);
}

export function purgeAllOfflineData(userId: string) {
  clearFamilySnapshot(userId);
  purgeGrocerySnapshots(userId);
  purgeQueuedGroceryMutations(null, userId);
}

function parseDate(value: unknown): Date | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value;
  }
  if (typeof value !== "string") {
    return null;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function parseCachedItem(value: unknown): GroceryItem | null {
  if (!value || typeof value !== "object") {
    return null;
  }

  const item = value as Record<string, unknown>;
  const addedAt = parseDate(item.addedAt);
  const createdAt = parseDate(item.createdAt);

  if (
    typeof item.id !== "number" ||
    typeof item.name !== "string" ||
    typeof item.completed !== "boolean" ||
    typeof item.addedBy !== "string" ||
    typeof item.familyId !== "string" ||
    !addedAt ||
    !createdAt
  ) {
    return null;
  }

  return {
    id: item.id,
    ...(typeof item.createRef === "string" && { createRef: item.createRef }),
    ...(typeof item.listId === "string" && { listId: item.listId }),
    ...(item.priceCents === null || typeof item.priceCents === "number" ? { priceCents: item.priceCents } : {}),
    ...(typeof item.barcode === "string" && { barcode: item.barcode }),
    name: item.name,
    quantity: typeof item.quantity === "string" ? item.quantity : null,
    unit: typeof item.unit === "string" ? item.unit : null,
    notes: typeof item.notes === "string" ? item.notes : null,
    completed: item.completed,
    addedBy: item.addedBy,
    addedByName: typeof item.addedByName === "string" ? item.addedByName : null,
    familyId: item.familyId,
    addedAt,
    sortOrder: typeof item.sortOrder === "number" ? item.sortOrder : 0,
    completedAt: parseDate(item.completedAt),
    archivedAt: parseDate(item.archivedAt),
    createdAt,
  };
}

export function getCachedGroceryItems(familyId: string, userId: string): GroceryItem[] | null {
  if (!familyId || !userId) return null;
  try {
    const raw = localStorage.getItem(cacheKey(familyId, userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      return null;
    }

    const items = parsed.map(parseCachedItem);
    if (items.some((item) => item?.familyId !== familyId)) {
      return null;
    }

    return items as GroceryItem[];
  } catch {
    return null;
  }
}

export function setCachedGroceryItems(
  familyId: string,
  items: GroceryItem[],
  userId: string,
): void {
  if (!familyId || !userId || items.some((item) => item.familyId !== familyId || item.id < 0)) return;
  try {
    localStorage.setItem(cacheKey(familyId, userId), JSON.stringify(items));
  } catch {
    // A full cache must not turn a successful network read into a failed fetch.
    removeSnapshot(cacheKey(familyId, userId));
  }
}
