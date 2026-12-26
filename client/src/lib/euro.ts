const currency = new Intl.NumberFormat("nl-BE", { style: "currency", currency: "EUR" });

export function formatEuro(cents: number): string {
  return currency.format(cents / 100);
}

// "2026-03-31" becomes "31/03/2026".
export function formatDay(day: string): string {
  return day.split("-").reverse().join("/");
}

export function priceInputValue(cents?: number | null): string {
  return cents == null ? "" : (cents / 100).toFixed(2).replace(".", ",");
}

// Blank clears a saved price. Invalid input must never silently erase it.
export function parsePriceCents(value: string, maximum = 999_999): number | null | undefined {
  const clean = value.trim();
  if (!clean) return null;
  const parts = /^(\d+)(?:[,.](\d{1,2}))?$/.exec(clean);
  if (!parts) return undefined;
  const cents = Number(parts[1]) * 100 + Number((parts[2] ?? "").padEnd(2, "0"));
  return cents <= maximum ? cents : undefined;
}
