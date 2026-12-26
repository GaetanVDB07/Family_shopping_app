import type { ShoppingData } from "@shared/shopping";

export function emptyShopping(lists: ShoppingData["lists"] = []): ShoppingData {
  return {
    color: "teal", icon: "home", budgetCents: null, favoriteStores: [], lists, purchases: [], recurring: [],
  };
}

export const defaultShopping = emptyShopping();

export function listCacheKey(userId: string, familyId: string) {
  return "shopping-lists:" + encodeURIComponent(userId) + ":" + encodeURIComponent(familyId);
}

export function readLists(userId: string, familyId: string): { lists: ShoppingData["lists"]; selected: string | null } {
  try {
    const saved = JSON.parse(localStorage.getItem(listCacheKey(userId, familyId)) ?? "{}");
    const lists: ShoppingData["lists"] = Array.isArray(saved.lists) ? saved.lists.filter((v: unknown) =>
      v && typeof v === "object" && "id" in v && typeof v.id === "string" &&
      "name" in v && typeof v.name === "string") : [];
    return { lists, selected: lists.some(list => list.id === saved.selected) ? saved.selected : null };
  } catch {
    return { lists: [], selected: null };
  }
}

export function readSelectedList(userId: string, familyId: string) {
  return readLists(userId, familyId).selected;
}
