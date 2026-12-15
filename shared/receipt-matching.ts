import { sameBarcode } from "./product.js";
import type { ShoppingData } from "./shopping.js";

type Product = { name: string; barcode?: string | null };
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

export function packageCount(item: { quantity?: string | null; unit?: string | null }) {
  if (item.unit && !/^(?:stuks?|st\.?|pak(?:ken)?|verpakking(?:en)?)$/i.test(item.unit.trim())) return;
  if (!item.quantity) return 1;
  if (/^[1-9]\d{0,2}$/.test(item.quantity.trim())) return Number(item.quantity);
}
