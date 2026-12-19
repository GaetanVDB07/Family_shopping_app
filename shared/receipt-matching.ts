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

export const productKey = (name: string) => name.trim().replace(/\s+/g, " ").toLocaleLowerCase("nl-BE");

export function knownProduct(line: Product, store: string, aliases: ShoppingData["aliases"]) {
  const match = aliases?.find(a => a.store === store && a.label === productKey(line.name));
  if (!match || (match.barcode && line.barcode && !sameBarcode(match.barcode, line.barcode))) return line;
  return { name: match.product, barcode: line.barcode || match.barcode };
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
