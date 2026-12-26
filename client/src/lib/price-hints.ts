import { createContext } from "react";
import type { ShoppingData } from "@shared/shopping";
import { compareStorePrices, familyStores, recentPrice, usablePrice, type StorePrice } from "@shared/store-prices";
import { brusselsDate } from "@shared/product";
import { receiptLookup, packageCount, priceKey, productKey } from "@shared/receipt-matching";
import { packSize } from "@shared/pack-size";
import { formatEuro } from "./euro";
import { purchaseEstimates } from "./shopping-insights";

type Item = { name: string; barcode?: string | null; quantity?: string | null; unit?: string | null; listId?: string | null };

// "printed" keeps the name as it was entered, before a remembered receipt name replaced it.
type Price = StorePrice & { printed: string };

const gtin = (barcode: string) => barcode.padStart(14, "0");

// Search is only for explicit renames. Never use these terms to calculate a price.
function searchText(value: string) {
  return productKey(value).normalize("NFD").replace(/\p{M}/gu, "")
    .replace(/[^\p{L}\d]+/gu, " ").trim();
}

export function buildPriceHints(data: ShoppingData, today = brusselsDate()) {
  const stores = familyStores(data);
  const previous = purchaseEstimates(data.purchases, today);
  // Receipt aliases and both indexes use the same pack-aware keys for this snapshot.
  const keys = new Map<string, string>();
  function keyFor(name: string) {
    let key = keys.get(name);
    if (key === undefined) {
      key = priceKey(name);
      keys.set(name, key);
    }
    return key;
  }
  const knownProduct = receiptLookup(data.aliases, keyFor);
  const names = new Map<string, Price[]>();
  const codes = new Map<string, Price[]>();
  const known = new Map<string, Set<string>>();
  function add(map: Map<string, Price[]>, key: string, value: Price) {
    const values = map.get(key) ?? [];
    values.push(value);
    map.set(key, values);
  }
  const storeIds = new Set(stores.map(store => store.id));
  const regular: Price[] = [];
  function observe(rows: StorePrice[] | undefined, includePrices: boolean) {
    for (const row of rows ?? []) {
      if (!storeIds.has(row.store) || !usablePrice(row, today)) continue;
      // Only receipt names can be replaced by a learned alias.
      const { name, barcode } = row.source === "receipt" ? knownProduct(row, row.store) : row;
      if (barcode) {
        const key = keyFor(name);
        known.set(key, (known.get(key) ?? new Set()).add(gtin(barcode)));
      }
      if (includePrices && !row.discounted) {
        regular.push({ ...row, name, barcode: barcode ?? null, printed: productKey(row.name) });
      }
    }
  }
  observe(data.priceHints, true);
  // Even when the server supplies regular prices, recent promotions can reveal
  // a second barcode and make a name ambiguous.
  observe(data.storePrices, data.priceHints == null);
  for (const price of regular.sort(compareStorePrices)) {
    add(names, keyFor(price.name), price);
    if (price.barcode) add(codes, gtin(price.barcode), price);
  }
  // A barcode match is never mixed with prices that merely share the name.
  function candidates(item: Item) {
    const key = priceKey(item.name);
    const byName = names.get(key) ?? [];
    const barcodes = [...(known.get(key) ?? [])];
    if (item.barcode) {
      const code = gtin(item.barcode);
      return codes.get(code) ?? (barcodes.some(other => other !== code) ? [] : byName);
    }
    if (barcodes.length > 1) return [];
    // The same product may have been saved under another name since.
    return [...(codes.get(barcodes[0]) ?? []), ...byName.filter(p => !p.barcode)];
  }
  const lookup = (item: Item) => {
    const rows = candidates(item);
    return stores.flatMap(store => {
      const [match, ...rest] = rows.filter(p => p.store === store.id).sort(compareStorePrices);
      // Two receipt names for one product can be different sizes. Without a
      // barcode on both, nothing tells which of their prices applies.
      if (!match || rest.some(p => !compareStorePrices(match, p) && p.cents !== match.cents &&
        p.printed !== match.printed && !(p.barcode && match.barcode))) return [];
      return [{ ...match, storeName: store.name }];
    }).sort(compareStorePrices);
  };
  const describe = (rows: ReturnType<typeof lookup>) =>
    rows.map(row => row.storeName + " " + formatEuro(row.cents) +
        (row.source === "shelf" ? " (rekprijs)" : recentPrice(row.day, today) ? "" :
          " (kasticket " + row.day.split("-").reverse().join("/") + ")")).join(" · ");
  const suggest = [...names].filter(([key]) => (known.get(key)?.size ?? 0) <= 1).map(([, rows]) => rows[0]);
  const prepareProducts = () => suggest.map(({ name }) => ({ name, text: searchText(name), pack: packSize(name) }));
  let products: ReturnType<typeof prepareProducts> | undefined;
  function resolve(item: Item) {
    const rows = lookup(item);
    const count = packageCount(item);
    if (count && rows.length) return { cents: count * rows[0].cents, rows };
    const cents = previous({ ...item, quantity: item.quantity ?? null, unit: item.unit ?? null });
    return { cents, rows: cents == null ? rows : [] };
  }
  return {
    suggest,
    line(item: Item) {
      const { cents, rows } = resolve(item);
      if (rows.length) return { cents, label: "Per stuk · " + describe(rows) };
      return cents != null ? { cents, label: "Eerdere aankoop" } : undefined;
    },
    estimate: (item: Item) => resolve(item).cents,
    label: (item: Item) => describe(lookup(item)),
    alternatives(item: Item, firstOnly = false) {
      if (item.barcode) return [];
      const pack = packSize(item.name);
      const query = searchText(pack?.label ?? item.name);
      if (query.length < 2 || !/\p{L}/u.test(query)) return [];
      const words = query.split(" ");
      const matches = [];
      const key = priceKey(item.name);
      products ??= prepareProducts();
      for (const product of products) {
        if (pack && product.pack && (pack.count !== product.pack.count ||
          pack.amount !== product.pack.amount || pack.unit !== product.pack.unit)) continue;
        if (!words.every(word => product.text.includes(word))) continue;
        if (key === priceKey(product.name)) continue;
        // Preview the exact lookup that will run after saving just the new name.
        const [price] = lookup({ name: product.name });
        if (!price) continue;
        const rank = product.text === query ? 0 : product.text.startsWith(query) ? 1 :
          product.text.includes(" " + query) ? 2 : 3;
        matches.push({ name: product.name, price, rank });
        if (firstOnly) break;
      }
      return matches.sort((a, b) => a.rank - b.rank || compareStorePrices(a.price, b.price));
    },
  };
}

export const PriceHints = createContext<ReturnType<typeof buildPriceHints> | null>(null);
