import { brusselsDate, sameBarcode, type ProductLookup } from "./product.js";
import { favoriteStores, retailers, type Retailer } from "./retailers.js";
import { directoryLabel } from "./store-directory.js";

export const storePattern = /^spar-[a-z0-9-]{1,90}$/;
export function sparName(store: string) {
  return "SPAR " + store.slice(5).split("-").map(s => s.charAt(0).toUpperCase() + s.slice(1)).join(" ");
}

export const maxBranches = 24;

// Directory identifiers remain stable. Other chains use a family-entered place
// or street, with a canonical spelling so re-adding a branch restores its history.
export function branchChain(key: string) {
  if (storePattern.test(key)) return "SPAR";
  const [chain, slug, extra] = key.split(":");
  if (extra !== undefined || !slug || slug.length > 60 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return;
  return retailers.find(value => value !== "SPAR" && value === chain);
}

export function storeName(key: string) {
  const name = directoryLabel(key);
  if (name) return name;
  if (storePattern.test(key)) return sparName(key);
  const [chain, slug] = key.split(":");
  return slug ? chain + " " + slug.split("-").map(s => s.charAt(0).toUpperCase() + s.slice(1)).join(" ") : chain;
}

type Preferences = { favoriteStores: Retailer[]; sparStore?: string | null; storeKeys?: string[] | null };

export function familyStores(shopping: Preferences) {
  const keys = shopping.storeKeys ?? (shopping.sparStore ? [shopping.sparStore] : []);
  return favoriteStores(shopping.favoriteStores).flatMap(chain => {
    const branches = keys.filter(key => branchChain(key) === chain);
    return (branches.length ? branches : [chain]).map(id => ({
      chain, id, name: storeName(id),
      folder: chain === "SPAR" ? "/api/spar/promotions" : chain === "ALDI" ? "/api/aldi/promotions" : null,
    }));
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

export const recentPriceDays = 30;

export function recentPrice(day: string, today = brusselsDate()) {
  const age = Date.parse(today) - Date.parse(day);
  return age >= 0 && age <= recentPriceDays * 86400000;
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
