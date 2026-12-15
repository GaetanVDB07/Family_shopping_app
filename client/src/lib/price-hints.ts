import { createContext } from "react";
import type { ShoppingData } from "@shared/shopping";
import { familyStores, recentPrice, type StorePrice } from "@shared/store-prices";
import { brusselsDate, sameBarcode } from "@shared/product";
import { knownProduct, packageCount, productKey } from "@shared/receipt-matching";
import { formatEuro } from "./euro";

type Item = { name: string; barcode?: string | null; quantity?: string | null; unit?: string | null };

export function buildPriceHints(data: ShoppingData, today = brusselsDate()) {
  const stores = familyStores(data);
  const names = new Map<string, StorePrice[]>();
  const codes = new Map<string, StorePrice[]>();
  function add(map: Map<string, StorePrice[]>, key: string, value: StorePrice) {
    const values = map.get(key) ?? [];
    values.push(value);
    map.set(key, values);
  }
  for (const row of data.priceHints ?? data.storePrices ?? []) {
    if (row.discounted || !recentPrice(row.day, today) || !stores.some(s => s.id === row.store)) continue;
    const product = knownProduct(row, row.store, data.aliases);
    const price = { ...row, ...product };
    add(names, productKey(product.name), price);
    if (price.barcode) add(codes, price.barcode.padStart(14, "0"), price);
  }
  const lookup = (item: Item) => {
    const byName = names.get(productKey(item.name)) ?? [];
    const barcodes = new Set(byName.flatMap(p => p.barcode ? [p.barcode.padStart(14, "0")] : []));
    if (!item.barcode && barcodes.size > 1) return [];
    const rows = item.barcode ? [...(codes.get(item.barcode.padStart(14, "0")) ?? []),
      ...byName.filter(p => !p.barcode && !barcodes.size)] : byName;
    return stores.flatMap(store => {
      const match = rows.filter(p => p.store === store.id && (!p.barcode || !item.barcode || sameBarcode(p.barcode, item.barcode)))
        .sort((a,b) => b.day.localeCompare(a.day) || Number(b.source === "receipt") - Number(a.source === "receipt"))[0];
      return match ? [{ ...match, storeName: store.name }] : [];
    }).sort((a,b) => b.day.localeCompare(a.day) || Number(b.source === "receipt") - Number(a.source === "receipt"));
  };
  return {
    suggest: [...names.values()].filter(rows =>
      new Set(rows.flatMap(row => row.barcode ? [row.barcode.padStart(14, "0")] : [])).size <= 1
    ).map(rows => rows[0]),
    estimate(item: Item) {
      const count = packageCount(item);
      const price = lookup(item)[0];
      return count && price ? count * price.cents : undefined;
    },
    label(item: Item) {
      return lookup(item).map(row => row.storeName + " " + formatEuro(row.cents)).join(" · ");
    },
  };
}

export const PriceHints = createContext<ReturnType<typeof buildPriceHints> | null>(null);
