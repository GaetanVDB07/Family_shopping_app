import delhaize from "./data/delhaize.json" with { type: "json" };
import otherStores from "./data/stores.json" with { type: "json" };
import type { Retailer } from "./retailers.js";

export type DirectoryStore = {
  id: string;
  chain: Retailer;
  format: string;
  city: string;
  postcode: string;
  street: string;
  lat?: number;
  lon?: number;
};

export const directoryStores = [...delhaize, ...otherStores] as readonly DirectoryStore[];
const stores = new Map(directoryStores.map(store => [store.id, store]));
export const directoryStore = (id: string) => stores.get(id);

export function normalizeStoreQuery(text: string) {
  return text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "")
    .replace(/[^a-z0-9]+/g, " ").trim();
}

const label = (store: DirectoryStore) => store.format + " " + store.city;
const labels = new Map<string, number>();
for (const store of directoryStores) labels.set(label(store), (labels.get(label(store)) ?? 0) + 1);
export function directoryLabel(id: string) {
  const store = stores.get(id);
  if (!store) return;
  const name = label(store);
  return labels.get(name) === 1 ? name : name + " · " + (store.street || store.postcode);
}

const index = directoryStores.map(store => ({
  store,
  city: normalizeStoreQuery(store.city),
  keywords: normalizeStoreQuery([store.format, store.chain, store.city, store.postcode, store.street].join(" ")).split(" "),
}));

export function searchStores(input: string, limit = 12): DirectoryStore[] {
  const query = normalizeStoreQuery(input);
  if (!query || limit <= 0) return [];
  const terms = query.split(" ");
  const results: Array<{ store: DirectoryStore; rank: number }> = [];
  const centres: DirectoryStore[] = [];
  for (const { store, city, keywords } of index) {
    const exact = city === query || store.postcode === query;
    if (exact && store.lat && store.lon) centres.push(store);
    if (exact || terms.every(term => keywords.some(word => word.startsWith(term)))) {
      results.push({ store, rank: exact ? 0 : city.startsWith(query) ? 1 : 2 });
    }
  }
  // Only expand an unambiguous place search. Town coordinates are approximate.
  const centre = centres[0];
  if (centre && results.length < limit && centres.every(s => s.postcode === centre.postcode)) {
    const found = new Set(results.map(r => r.store));
    for (const store of directoryStores) {
      if (!store.lat || !store.lon || found.has(store)) continue;
      const km = Math.hypot((store.lat - centre.lat!) * 111, (store.lon - centre.lon!) * 70);
      if (km <= 10) results.push({ store, rank: 3 + km });
    }
  }
  return results.sort((a, b) => a.rank - b.rank || label(a.store).localeCompare(label(b.store), "nl"))
    .slice(0, limit).map(result => result.store);
}
