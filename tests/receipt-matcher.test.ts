import { expect, it, vi } from "vitest";
import { packSize } from "@shared/pack-size";
import { sameBarcode } from "@shared/product";
import { productKey, productMatcher } from "@shared/receipt-matching";

type Product = { name: string; barcode?: string | null };

// The rules as one comparison per receipt line and list item, without an index.
function pairwiseUnique<T extends Product>(line: Product, candidates: T[]) {
  const codes = line.barcode ? candidates.filter(c => sameBarcode(c.barcode, line.barcode!)) : [];
  const matches = codes.length ? codes : candidates.filter(c =>
    !(line.barcode && c.barcode) && productKey(c.name) === productKey(line.name));
  return matches.length === 1 ? matches[0] : undefined;
}

function pairwiseSuggestion<T extends Product>(line: Product, candidates: T[]) {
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

let seed = 20261225;
const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
const pick = <T,>(values: T[]) => values[random(values.length)];
const vocabulary = ["melk", "crème", "cre\u0300me", "fraîche", "İstanbul", "istanbul", "ısırgan", "ISIRGAN", "Straße", "STRASSE",
  "ΟΔΟΣ", "οδος", "ﬁlet", "Ĳsthee", "ijsthee", "l'eau", "l’eau", "jus-d", "(bio)", "№5", "7", "🍎", "constructor", "__proto__"];
const sizes = ["", "", "", "1L", "100 cl", "1000 ml", "2x500 ml", "500 g", "0,5 kg", "6 x 33 cl", "4 stuks", "1.000 g"];
const barcodes = [undefined, null, null, "", "12345670", "00000012345670", "98765432", "5400000000001", "05400000000001", "123", "00000000000123", "abc", "123456789012345"];
const spaces = [" ", "  ", "\u00a0", "\t", "."];
const recase = [(s: string) => s, (s: string) => s.toUpperCase(), (s: string) => s.toLowerCase(),
  (s: string) => s.toLocaleUpperCase("tr"), (s: string) => s.normalize("NFD"), (s: string) => " " + s + " "];

function product(): Product {
  const words = Array.from({ length: random(4) }, () => pick(vocabulary));
  return { name: pick(recase)([...words, pick(sizes)].join(pick(spaces))), barcode: pick(barcodes) };
}

it("picks exactly the same product as comparing every line with every candidate", () => {
  const found = { match: 0, suggestion: 0, tie: 0 };
  for (let round = 0; round < 200; round++) {
    const candidates = Array.from({ length: random(15) }, product);
    // Repeated names, and occasionally the very same row, must stay ambiguous.
    if (candidates.length && random(2)) candidates.push({ ...pick(candidates), barcode: pick(barcodes) });
    if (candidates.length && !random(5)) candidates.push(pick(candidates));
    const matcher = productMatcher(candidates);
    for (let i = 0; i < 10; i++) {
      const base = candidates.length && random(3) ? pick(candidates) : product();
      const line = random(3) ? { name: pick(recase)(base.name).split(" ").reverse().join(" "), barcode: pick(barcodes) }
        : { ...base };
      const match = pairwiseUnique(line, candidates);
      const suggestion = pairwiseSuggestion(line, candidates);
      const seen = JSON.stringify([line, candidates]);
      expect(matcher.unique(line), seen).toBe(match);
      expect(matcher.suggest(line), seen).toBe(suggestion);
      if (match) found.match++;
      if (suggestion) found.suggestion++;
      if (!match && candidates.filter(c => productKey(c.name) === productKey(line.name)).length > 1) found.tie++;
    }
  }
  expect(Math.min(found.match, found.suggestion, found.tie)).toBeGreaterThan(50);
});

it("finds nothing in an empty list", () => {
  const matcher = productMatcher([]);
  expect(matcher.unique({ name: "Melk", barcode: "12345670" })).toBeUndefined();
  expect(matcher.suggest({ name: "Melk" })).toBeUndefined();
});

it("reads each candidate name once, however many lines the receipt has", () => {
  const read = vi.fn();
  const candidates = Array.from({ length: 50 }, (_, i) => ({ get name() { read(); return "Product " + i; } }));
  const matcher = productMatcher(candidates);
  matcher.unique({ name: "product 1" });
  matcher.suggest({ name: "product 1" });
  const once = read.mock.calls.length;
  for (let i = 0; i < 100; i++) {
    matcher.unique({ name: "product " + i });
    matcher.suggest({ name: "product " + i });
  }
  expect(read).toHaveBeenCalledTimes(once);
});
