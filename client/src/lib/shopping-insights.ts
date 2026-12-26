import type { GroceryItem } from "@shared/schema";
import type { ShoppingData } from "@shared/shopping";
import { brusselsDate, sameBarcode } from "@shared/product";
import { recentPrice, recentPriceDays } from "@shared/store-prices";
import { productKey } from "@shared/receipt-matching";

type Purchases = ShoppingData["purchases"];

export const itemKey = productKey;

const departments: [string, RegExp][] = [
  ["Huishouden", /\b(?:wasmiddel|waspoeder|afwas\w*|vaatwas\w*|schoonmaak\w*|vuilniszak\w*|wc[- ]?papier|toiletpapier|keukenrol\w*|batterij\w*|vuilzak\w*|poets\w*)\b/],
  ["Verzorging", /\b(?:shampoo|zeep|douchegel|tandpasta|deo(?:dorant)?|luiers?|maandverband|tandenborstel\w*)\b/],
  ["Diepvries", /\b(?:diepvries\w*|ijs(?:jes?|creme)?|roomijs|pizza\w*|friet(?:jes|en)?)\b/],
  ["Dranken", /\b(?:\w*sap|water|spuitwater|mineraalwater|cola|limonade|frisdrank\w*|bier\w*|wijn|koffie\w*|thee|ijsthee)\b/],
  ["Voorraadkast", /\b(?:pasta|spaghetti|penne|macaroni|rijst|pindakaas|tomaten(?:puree|saus)|bouillon|soep|noedels?|noodles?|zout|peper|suiker|azijn|bloem|meel|olie|olijfolie|mayonaise|mayo|ketchup|mosterd|jam|confituur|muesli|havermout|ontbijtgranen|granola|wraps?)\b/],
  ["Snoep en snacks", /\b(?:chips|chocolade\w*|koek\w*|snoep\w*|noten|pinda.s|popcorn|crackers?)\b/],
  ["Brood en gebak", /\b(?:\w*brood(?:jes?|en)?|pistolets?|croissants?|stokbroden|sandwich\w*|baguette|bagels?|taart\w*|toast)\b/],
  ["Zuivel en eieren", /\b(?:\w*melk|\w*kaas|eieren|ei|boter|margarine|yogh?urt|plattekaas|kwark|skyr|vla|room|slagroom|kookroom|feta|mozzarella|brie)\b/],
  ["Vlees, vis en vega", /\b(?:kip\w*|gehakt|rund\w*|varkens\w*|biefstuk|steak|vlees\w*|worst\w*|ham|spek\w*|salami|vis\w*|zalm|tonijn|garnalen|scampi\w*|tofu|tempeh|vega\w*|burgers?)\b/],
  ["Groente en fruit", /\b(?:aardappel\w*|patat\w*|wortel\w*|tomaat\w*|\w*tomaten|komkommer\w*|sla|veldsla|ijsbergsla|spinazie|broccoli|bloemkool|courgette\w*|paprika\w*|avocado\w*|ui|uien|ajuin\w*|prei|knoflook|look|champignon\w*|bonen|boontjes|witloof|witlof|selder\w*|pompoen\w*|groente\w*|fruit|appel\w*|peer|peren|banaan|bananen|kiwi\w*|aardbei\w*|bessen|blauwe bessen|frambo\w*|citroen\w*|druif|druiven|mandarijn\w*|sinaasappel\w*|mango\w*|ananas|meloen)\b/],
];

export function categoryFor(name: string) {
  const clean = itemKey(name).normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  return departments.find(([, match]) => match.test(clean))?.[0] ?? "Overig";
}

function localDay(value: Date) {
  return Date.UTC(value.getFullYear(), value.getMonth(), value.getDate()) / 86_400_000;
}

export function isDue(lastAddedAt: string | null, now = new Date()) {
  return !lastAddedAt || localDay(now) - localDay(new Date(lastAddedAt)) >= 7;
}

export function suggestions(items: GroceryItem[], history: GroceryItem[], purchases: Purchases, listId: string | null) {
  const pending = new Set(items.filter(item => !item.completed).map(item => itemKey(item.name)));
  const byName = new Map<string, { item: GroceryItem; frequency: number; time: number }>();
  const purchaseCounts = new Map<string, number>();
  for (const purchase of purchases) {
    if (purchase.listId !== listId) continue;
    const key = itemKey(purchase.name);
    purchaseCounts.set(key, (purchaseCounts.get(key) ?? 0) + 1);
  }
  for (const item of history) {
    if ((item.listId ?? null) !== listId) continue;
    const key = itemKey(item.name);
    if (pending.has(key)) continue;
    const time = new Date(item.completedAt ?? item.archivedAt ?? item.addedAt).getTime();
    const previous = byName.get(key);
    byName.set(key, {
      item: previous && previous.time > time ? previous.item : item,
      frequency: (previous?.frequency ?? 0) + 1,
      time: Math.max(previous?.time ?? 0, time),
    });
  }
  // An item can appear in both datasets. Use the higher count rather than
  // counting the same purchase twice.
  for (const [key, entry] of byName) {
    entry.frequency = Math.max(entry.frequency, purchaseCounts.get(key) ?? 0);
  }
  return Array.from(byName.values()).sort((a, b) => b.frequency - a.frequency || b.time - a.time);
}

// No amount, "1" and "1 stuk" are one piece. Packs stay separate from pieces.
function amountKey({ quantity, unit }: { quantity?: string | null; unit?: string | null }) {
  const measure = itemKey(unit ?? "").replace(/^(?:stuks?|st\.?)$/, "");
  return [itemKey(quantity ?? "").replace(",", ".") || (measure ? "" : "1"), measure];
}

// Prices describe the whole line. A different amount, list or barcode is a
// different comparison even when two products share the same display name.
function priceKey(item: Pick<Purchases[number], "name" | "barcode" | "quantity" | "unit"> & { listId?: string | null }) {
  return JSON.stringify([item.listId ?? null,
    item.barcode ? "code/" + item.barcode.padStart(14, "0") : "name/" + itemKey(item.name),
    ...amountKey(item)]);
}

export function familyPrices(purchases: Purchases, barcode: string) {
  const grouped = new Map<string, Purchases>();
  for (const purchase of purchases.filter(row => sameBarcode(row.barcode, barcode))
    .sort((a, b) => Date.parse(b.purchasedAt) - Date.parse(a.purchasedAt))) {
    const key = priceKey(purchase);
    const group = grouped.get(key) ?? [];
    if (group.length < 2) group.push(purchase);
    grouped.set(key, group);
  }
  return [...grouped.values()].map(([latest, previous]) => ({
    latest, difference: previous ? latest.priceCents - previous.priceCents : null,
  }));
}

// Keep the fallback on a list row identical to the one in its budget.
export function purchaseEstimates(purchases: Purchases, today: string) {
  const prices = new Map<string, { cents: number; at: number }>();
  // Skip old purchases before formatting their Brussels day. Keep one extra UTC
  // day so local midnight and daylight saving boundaries still use recentPrice.
  const cutoff = Date.parse(today) - (recentPriceDays + 1) * 86_400_000;
  for (const purchase of purchases) {
    const date = new Date(purchase.purchasedAt);
    if (date.getTime() < cutoff || !recentPrice(brusselsDate(date), today)) continue;
    const key = priceKey(purchase);
    if ((prices.get(key)?.at ?? 0) < date.getTime()) {
      prices.set(key, { cents: purchase.priceCents, at: date.getTime() });
    }
  }
  return (item: Parameters<typeof priceKey>[0]) => prices.get(priceKey(item))?.cents;
}

export function budgetSummary(items: GroceryItem[], purchases: Purchases, now = new Date(),
  receipts: ShoppingData["receipts"] = [], estimate?: (item: GroceryItem) => number | undefined) {
  const today = brusselsDate(now);
  const [year, monthNumber] = today.split("-").map(Number);
  const months = [-2, -1, 0].map(offset => ({
    date: new Date(year, monthNumber - 1 + offset, 1),
    cents: 0,
  }));
  const addSpending = (day: string, cents: number) => {
    const month = months.find(m => m.date.getMonth() + 1 === Number(day.slice(5, 7)) && m.date.getFullYear() === Number(day.slice(0, 4)));
    if (month) month.cents += cents;
  };
  for (const receipt of receipts) addSpending(receipt.day, receipt.totalCents);
  const previous = purchaseEstimates(purchases, today);
  for (const purchase of purchases) {
    addSpending(brusselsDate(new Date(purchase.purchasedAt)), purchase.priceCents);
  }
  return { ...listEstimate(items, item => estimate?.(item) ?? previous(item)), months };
}

export function listEstimate(items: GroceryItem[], estimate: (item: GroceryItem) => number | undefined) {
  let total = 0;
  let estimated = 0;
  let unknown = 0;
  let remaining = 0;
  for (const item of items) {
    const cents = item.priceCents ?? estimate(item);
    if (cents == null) {
      unknown++;
      continue;
    }
    if (item.priceCents == null) estimated++;
    total += cents;
    if (!item.completed) remaining += cents;
  }
  return { total, remaining, estimated, unknown };
}
