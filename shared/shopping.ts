import type { Retailer } from "./retailers.js";
import type { StorePrice } from "./store-prices.js";

export const colors = ["teal", "blue", "violet", "rose", "amber"] as const;
export const icons = ["home", "basket", "heart", "leaf", "star"] as const;
export type FamilyColor = typeof colors[number];
export type FamilyIcon = typeof icons[number];
export interface ShoppingPreferences {
  color: FamilyColor;
  icon: FamilyIcon;
  budgetCents: number | null;
}
export interface ReceiptSummary {
  id?: string;
  revision?: number;
  store: string;
  day: string;
  totalCents: number;
}
export type SavedLine = { name: string; quantity: number; cents: number; discounted: boolean; variableWeight?: boolean };
export type ReceiptDetail = Required<ReceiptSummary> & { lines: SavedLine[] };
export interface ShoppingData extends ShoppingPreferences {
  receipts?: ReceiptSummary[];
  aliases?: { store: string; label: string; product: string; barcode: string | null }[];
  priceHints?: StorePrice[];
  duplicateReceipt?: boolean;
  receiptConflict?: { count: number; exact: boolean };
  linkedItems?: number[];
  aiReceipts?: boolean;
  favoriteStores: Retailer[];
  sparStore?: string | null;
  storeKeys?: string[] | null;
  storePrices?: StorePrice[];
  lists: { id: string; name: string }[];
  recurring: { id: string; name: string; listId: string | null; quantity: string | null;
    unit: string | null; barcode?: string | null; priceCents: number | null; lastAddedAt: string | null }[];
  purchases: { name: string; listId: string | null; priceCents: number; purchasedAt: string;
    barcode?: string | null; quantity?: string | null; unit?: string | null }[];
}
export type ShoppingAction =
  | { action: "correctReceipt"; id: string; revision: number; totalCents: number;
      lines: Pick<SavedLine, "quantity" | "cents" | "discounted">[] }
  | { action: "favoriteStores"; stores: Retailer[]; sparStore?: string | null; branches?: string[]; expectedStoreKeys?: string[] }
  | ({ action: "recordStorePrice" } & Omit<StorePrice, "id">)
  | { action: "recordReceipt"; store: string; day: string; totalCents?: number; listId?: string | null;
      confirmedReceiptCount?: number;
      lines: (Pick<StorePrice, "name" | "barcode" | "cents" | "discounted"> & {
        quantity?: number; variableWeight?: boolean; matchId?: number | null;
        expectedItem?: { name: string; quantity: string | null; unit: string | null; barcode: string | null };
        skipMatch?: boolean;
      })[] }
  | { action: "removeStorePrice"; id: string }
  | { action: "createList"; name: string }
  | ({ action: "preferences" } & ShoppingPreferences)
  | { action: "subscribe"; itemId: number }
  | { action: "unsubscribe" | "added"; id: string };
