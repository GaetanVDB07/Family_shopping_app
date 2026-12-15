import { brusselsDate, sameBarcode, type ProductLookup } from "./product.js";
import { favoriteStores, type Retailer } from "./retailers.js";

export const storePattern = /^spar-[a-z0-9-]{1,90}$/;
export function sparName(store: string) {
  return "SPAR " + store.slice(5).split("-").map(s => s.charAt(0).toUpperCase() + s.slice(1)).join(" ");
}

export function familyStores(shopping: { favoriteStores: Retailer[]; sparStore?: string | null }) {
  return favoriteStores(shopping.favoriteStores).map(chain => {
    const branch = chain === "SPAR" ? shopping.sparStore : null;
    return {
      chain, id: branch || chain, name: branch ? sparName(branch) : chain,
      folder: chain === "SPAR" ? "/api/spar/promotions" : chain === "ALDI" ? "/api/aldi/promotions" : null,
    };
  });
}

export type StoreOffer = ProductLookup["promotions"][number] & { name: string; brand: string; size: string };
export const pricePageSize = 30;
export interface PriceCursor { day: string; createdAt: string; id: string }
export interface PricePage { prices: StorePrice[]; next: PriceCursor | null }
export interface StorePrice {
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

// Paid prices remain useful until the family buys that product again.
export function usablePrice(price: StorePrice, today: string) {
  if (price.source !== "receipt" || price.discounted) return recentPrice(price.day, today);
  const date = Date.parse(price.day);
  return Number.isFinite(date) && new Date(date).toISOString().slice(0, 10) === price.day && price.day <= today;
}

// Equal dates within a source preserve the server's newest-entry-first order.
export function compareStorePrices(a: StorePrice, b: StorePrice) {
  return Number(b.source === "receipt") - Number(a.source === "receipt") || b.day.localeCompare(a.day);
}

export function storeReference(prices: StorePrice[], store: string, barcode: string, today = brusselsDate()) {
  return prices.filter(p => p.store === store && sameBarcode(p.barcode, barcode) &&
    !p.discounted && usablePrice(p, today)).sort(compareStorePrices)[0];
}
