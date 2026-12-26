import type { GroceryItem } from "@shared/schema";

type GroceryItemsWithOfflineFlag = GroceryItem[] & { isOfflineData?: boolean };

const AUTH_USER_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function looksLikeAuthUserId(value: string): boolean {
  return AUTH_USER_ID_PATTERN.test(value);
}

export function resolveAddedByDisplayName(
  addedBy: string,
  nameByUserId: Map<string, string>,
): string {
  return nameByUserId.get(addedBy) ?? addedBy;
}

export function getGroceryItemAddedByDisplayName(
  item: Pick<GroceryItem, "addedBy" | "addedByName">,
  nameByUserId?: Map<string, string>,
): string {
  if (item.addedByName?.trim()) {
    return item.addedByName;
  }

  if (nameByUserId) {
    return resolveAddedByDisplayName(item.addedBy, nameByUserId);
  }

  return item.addedBy;
}

export function resolveGroceryItemAttribution<T extends Pick<GroceryItem, "addedBy" | "addedByName">>(
  item: T,
  nameByUserId?: Map<string, string>,
): T {
  const displayName = getGroceryItemAddedByDisplayName(item, nameByUserId);
  const addedByName = item.addedByName ?? (
    looksLikeAuthUserId(displayName) ? null : displayName
  );

  return {
    ...item,
    addedBy: displayName,
    addedByName,
  };
}

export function applyMemberNamesToGroceryItems(
  items: GroceryItemsWithOfflineFlag,
  nameByUserId: Map<string, string>,
): GroceryItemsWithOfflineFlag {
  if (nameByUserId.size === 0) {
    return items;
  }

  let changed = false;
  const next = items.map((item) => {
    const resolved = resolveGroceryItemAttribution(item, nameByUserId);
    if (resolved.addedBy === item.addedBy && resolved.addedByName === item.addedByName) {
      return item;
    }

    changed = true;
    return resolved;
  });

  return changed ? Object.assign(next, { isOfflineData: items.isOfflineData }) : items;
}
