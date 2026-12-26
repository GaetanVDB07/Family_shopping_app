import { barcodePattern, sameBarcode } from "./product.js";
import { packSize } from "./pack-size.js";
import type { ShoppingData } from "./shopping.js";

type Product = { name: string; barcode?: string | null };
type ListProduct = Product & { quantity?: string | null; unit?: string | null };

export function receiptItemSnapshot(item: ListProduct) {
  return { name: item.name, barcode: item.barcode ?? null, quantity: item.quantity ?? null, unit: item.unit ?? null };
}

export function sameReceiptItem(a: ListProduct, b: ListProduct) {
  return a.name === b.name && (a.barcode ?? null) === (b.barcode ?? null) &&
    (a.quantity ?? null) === (b.quantity ?? null) && (a.unit ?? null) === (b.unit ?? null);
}

export function productKey(name: string) {
  const clean = name.trim().replace(/\s+/g, " ");
  // Dutch lowercasing of ASCII needs no locale lookup.
  return /\P{ASCII}/u.test(clean) ? clean.toLocaleLowerCase("nl-BE") : clean.toLowerCase();
}

// Equivalent printed measures can share history. Keep the pack count, so
// 2 x 500 ml is never equivalent to one 1 l bottle. Leave unclear sizes alone.
export function priceKey(name: string) {
  const pack = packSize(name);
  return pack ? JSON.stringify([productKey(pack.label), pack.count, pack.amount, pack.unit]) : productKey(name);
}

export function receiptLookup(aliases: ShoppingData["aliases"], keyFor = priceKey) {
  type Alias = NonNullable<ShoppingData["aliases"]>[number];
  const index = new Map<string, Alias | null>();
  const key = (store: string, label: string) => store + "\n" + keyFor(label);
  for (const alias of aliases ?? []) {
    const id = key(alias.store, alias.label);
    const previous = index.get(id);
    if (previous === null || (previous && (productKey(previous.product) !== productKey(alias.product) ||
        (previous.barcode && alias.barcode && !sameBarcode(previous.barcode, alias.barcode))))) {
      index.set(id, null);
    } else index.set(id, previous?.barcode ? previous : alias);
  }
  return (line: Product, store: string) => {
    const match = index.get(key(store, line.name));
    if (!match || (match.barcode && line.barcode && !sameBarcode(match.barcode, line.barcode))) return line;
    const printed = packSize(line.name);
    const product = packSize(match.product);
    if (printed && product && (printed.unit !== product.unit || printed.amount !== product.amount ||
        printed.count !== product.count)) return line;
    return { name: match.product, barcode: line.barcode || match.barcode };
  };
}

const words = (value: string) => productKey(value).normalize("NFD").replace(/\p{M}/gu, "")
  .replace(/[.,'’()-]/g, " ").trim().split(/\s+/).sort().join(" ");

function groupBy<T>(values: T[], key: (value: T) => string) {
  const groups = new Map<string, T[]>();
  for (const value of values) {
    const id = key(value);
    const group = groups.get(id);
    if (group) group.push(value);
    else groups.set(id, [value]);
  }
  return groups;
}

// Normalising names is slow, so read the candidates once and reuse the result for every line.
export function productMatcher<T extends Product>(candidates: T[]) {
  const names = groupBy(candidates, c => productKey(c.name));
  const barcodes = groupBy(candidates.filter(c => c.barcode && barcodePattern.test(c.barcode)), c => c.barcode!.padStart(14, "0"));
  let similar: Map<string, { item: T; pack: ReturnType<typeof packSize> }[]> | undefined;
  return {
    // Never let a similar description override a different barcode. A tie needs review.
    unique(line: Product) {
      const matches = (line.barcode && barcodes.get(line.barcode.padStart(14, "0"))) ||
        (names.get(productKey(line.name)) ?? []).filter(c => !(line.barcode && c.barcode));
      return matches.length === 1 ? matches[0] : undefined;
    },
    // Weaker matches are suggestions only. A shopper must explicitly confirm one
    // before it can check off a product or teach the store-specific alias.
    suggest(line: Product) {
      const pack = packSize(line.name);
      const key = words(pack?.label ?? line.name);
      if (key.length < 3 || !/\p{L}/u.test(key)) return;
      similar ??= groupBy(candidates.map(item => ({ item, pack: packSize(item.name) })), c => words(c.pack?.label ?? c.item.name));
      const matches = (similar.get(key) ?? []).filter(({ item, pack: other }) =>
        !(item.barcode && line.barcode && !sameBarcode(item.barcode, line.barcode)) &&
        !(pack && other && (pack.unit !== other.unit || pack.amount !== other.amount || pack.count !== other.count)));
      return matches.length === 1 ? matches[0].item : undefined;
    },
  };
}

export function uniqueProduct<T extends Product>(line: Product, candidates: T[]) {
  return productMatcher(candidates).unique(line);
}

export function suggestedProduct<T extends Product>(line: Product, candidates: T[]) {
  return productMatcher(candidates).suggest(line);
}

export function packageCount(item: { quantity?: string | null; unit?: string | null }) {
  if (item.unit && !/^(?:stuks?|st\.?|pak(?:ken)?|verpakking(?:en)?)$/i.test(item.unit.trim())) return;
  if (!item.quantity) return 1;
  if (/^[1-9]\d{0,2}$/.test(item.quantity.trim())) return Number(item.quantity);
}
