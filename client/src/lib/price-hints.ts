import { createContext } from "react";
import type { ShoppingData } from "@shared/shopping";
import { compareStorePrices, familyStores, recentPrice, usablePrice, type StorePrice } from "@shared/store-prices";
import { brusselsDate } from "@shared/product";
import { receiptLookup, packageCount, priceKey, productKey } from "@shared/receipt-matching";
import { formatEuro } from "./euro";

type Item = { name: string; barcode?: string | null; quantity?: string | null; unit?: string | null };

// "printed" keeps the name as it was entered, before a remembered receipt name replaced it.
type Price = StorePrice & { printed: string };

const gtin = (barcode: string) => barcode.padStart(14, "0");

export function buildPriceHints(data: ShoppingData, today = brusselsDate()) {
  const stores = familyStores(data);
  const knownProduct = receiptLookup(data.aliases);
  const names = new Map<string, Price[]>();
  const codes = new Map<string, Price[]>();
  const known = new Map<string, Set<string>>();
  function add(map: Map<string, Price[]>, key: string, value: Price) {
    const values = map.get(key) ?? [];
    values.push(value);
    map.set(key, values);
  }
  // Aliases are learned from receipts. A shelf price was named by the family itself.
  const observed = (rows: StorePrice[] = []): Price[] => rows
    .filter(row => usablePrice(row, today) && stores.some(s => s.id === row.store))
    .map(row => ({ ...row, ...(row.source === "receipt" && knownProduct(row, row.store)),
      printed: productKey(row.name) }));
  // The server leaves promotions out of priceHints. They are no regular price, but
  // a second barcode seen there still makes a name ambiguous.
  for (const { name, barcode } of observed([...(data.priceHints ?? []), ...(data.storePrices ?? [])])) {
    if (!barcode) continue;
    const key = priceKey(name);
    known.set(key, (known.get(key) ?? new Set()).add(gtin(barcode)));
  }
  for (const price of observed(data.priceHints ?? data.storePrices).sort(compareStorePrices)) {
    if (price.discounted) continue;
    add(names, priceKey(price.name), price);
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
  return {
    suggest: [...names].filter(([key]) => (known.get(key)?.size ?? 0) <= 1).map(([, rows]) => rows[0]),
    estimate(item: Item) {
      const count = packageCount(item);
      const price = lookup(item)[0];
      return count && price ? count * price.cents : undefined;
    },
    label(item: Item) {
      return lookup(item).map(row => row.storeName + " " + formatEuro(row.cents) +
        (row.source === "shelf" ? " (rekprijs)" : recentPrice(row.day, today) ? "" :
          " (kasticket " + row.day.split("-").reverse().join("/") + ")")).join(" · ");
    },
  };
}

export const PriceHints = createContext<ReturnType<typeof buildPriceHints> | null>(null);
