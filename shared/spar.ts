import { brusselsDate, sameBarcode, type ProductLookup } from "./product.js";

export const storePattern = /^spar-[a-z0-9-]{1,90}$/;
export function sparName(store: string) {
  return "SPAR " + store.slice(5).split("-").map(s => s.charAt(0).toUpperCase() + s.slice(1)).join(" ");
}

export type SparOffer = ProductLookup["promotions"][number] & { name: string; brand: string; size: string };
export interface SparPrice {
  id: string;
  store: string;
  name: string;
  barcode: string | null;
  cents: number;
  day: string;
  source: "receipt" | "shelf";
  discounted: boolean;
}

export function recentPrice(day: string, today = brusselsDate()) {
  const age = Date.parse(today) - Date.parse(day);
  return age >= 0 && age <= 30 * 86400000;
}

// History is newest entry first. For the same observation day prefer a paid price.
export function sparReference(prices: SparPrice[], store: string, barcode: string, today = brusselsDate()) {
  return prices.filter(p => p.store === store && sameBarcode(p.barcode, barcode) &&
    !p.discounted && recentPrice(p.day, today))
    .sort((a, b) => b.day.localeCompare(a.day) || Number(b.source === "receipt") - Number(a.source === "receipt"))[0];
}
