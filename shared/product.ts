export const barcodePattern = /^(?:\d{8}|\d{12,14})$/;

export function sameBarcode(a: string | null | undefined, b: string) {
  return !!a && barcodePattern.test(a) && a.padStart(14, "0") === b.padStart(14, "0");
}

export interface ProductLookup {
  product: { name: string; brand: string; size: string; image: string | null } | null;
  promotions: { store: string; cents: number; until: string; conditions: string[] }[];
  observations: { store: string; cents: number; date: string; discounted: boolean }[];
  unavailable: string[];
}

const brusselsCalendar = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Brussels" });
export function brusselsDate(now = new Date()) {
  return brusselsCalendar.format(now);
}
