import { sameBarcode } from "./product.js";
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

export function knownProduct(line: Product, store: string, aliases: ShoppingData["aliases"]) {
  return receiptLookup(aliases)(line, store);
}

// Never let a similar description override a different barcode. A tie needs review.
export function uniqueProduct<T extends Product>(line: Product, candidates: T[]) {
  const codes = line.barcode ? candidates.filter(c => sameBarcode(c.barcode, line.barcode!)) : [];
  const matches = codes.length ? codes : candidates.filter(c =>
    !(line.barcode && c.barcode) && productKey(c.name) === productKey(line.name));
  return matches.length === 1 ? matches[0] : undefined;
}

// Weaker matches are suggestions only. A shopper must explicitly confirm one
// before it can check off a product or teach the store-specific alias.
export function suggestedProduct<T extends Product>(line: Product, candidates: T[]) {
  const words = (value: string) => productKey(value).normalize("NFD").replace(/\p{M}/gu, "")
    .replace(/[.,'’()-]/g, " ").trim().split(/\s+/).sort().join(" ");
  const pack = packSize(line.name);
  const key = words(pack?.label ?? line.name);
  if (key.length < 3 || !/\p{L}/u.test(key)) return;
  const matches = candidates.filter(item => {
    if (item.barcode && line.barcode && !sameBarcode(item.barcode, line.barcode)) return false;
    const other = packSize(item.name);
    if (pack && other && (pack.unit !== other.unit || pack.amount !== other.amount || pack.count !== other.count)) return false;
    return key === words(other?.label ?? item.name);
  });
  return matches.length === 1 ? matches[0] : undefined;
}

export function packageCount(item: { quantity?: string | null; unit?: string | null }) {
  if (item.unit && !/^(?:stuks?|st\.?|pak(?:ken)?|verpakking(?:en)?)$/i.test(item.unit.trim())) return;
  if (!item.quantity) return 1;
  if (/^[1-9]\d{0,2}$/.test(item.quantity.trim())) return Number(item.quantity);
}
