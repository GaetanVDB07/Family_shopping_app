// Only recognise a single explicit package size at the end of a label.
// The count printed next to a purchase is separate from packs such as 6 x 33 cl.
const suffix = /(?:^|\s)(?:(\d{1,3})\s*[x×]\s*)?(\d{1,5}(?:[.,]\d{1,3})?)\s*(kg|g|gr|ml|cl|dl|l|liter|stuks?|st\.?)\s*$/iu;
const units = {
  kg: ["kg", 1], g: ["kg", 0.001], gr: ["kg", 0.001],
  l: ["l", 1], liter: ["l", 1], ml: ["l", 0.001], cl: ["l", 0.01], dl: ["l", 0.1],
  stuk: ["stuk", 1], stuks: ["stuk", 1], st: ["stuk", 1],
} as const;

export function packSize(name: string) {
  const found = suffix.exec(name.trim());
  if (!found) return;
  const label = name.trim().slice(0, found.index).trim();
  if (!label || !/\p{L}/u.test(label) || /(?:\d|[-–])$/.test(label) ||
      /^[1-9]\d*[.,]\d{3}$/.test(found[2]) ||
      /[+×/€]|\d\s*x\s*$|\d\s*(?:kg|g|gr|ml|cl|dl|l|liter|stuks?|st)\b|\b(?:per|los|ca\.?|ongeveer|netto gewicht ca)\s*$/iu.test(label)) return;
  const count = Number(found[1] ?? 1);
  const value = Number(found[2].replace(",", "."));
  const [unit, scale] = units[found[3].toLowerCase().replace(".", "") as keyof typeof units];
  if (!count || !value || (unit === "stuk" && !Number.isInteger(value))) return;
  const amount = Math.round(count * value * scale * 1e6) / 1e6;
  return { label, unit, amount, count };
}

export function unitPrice(name: string, cents: number) {
  const pack = packSize(name);
  if (!pack || !Number.isSafeInteger(cents) || cents < 1) return;
  const perUnit = Math.round(cents / pack.amount);
  if (!perUnit) return;
  return { ...pack, perUnit };
}
