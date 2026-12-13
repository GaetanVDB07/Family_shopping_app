import { z } from "zod";
import { brusselsDate } from "../../shared/product.js";
import { storePattern, type SparOffer } from "../../shared/spar.js";
import { authenticateUser } from "./auth.js";
import { HttpError, type ApiRequest, type ApiResponse } from "./http.js";
import { dealSchema, formatDeal, read } from "./product-lookup.js";

export function storeList(xml: string) {
  const stores = new Set<string>();
  for (const match of xml.matchAll(/<loc>\s*https:\/\/www\.mijnspar\.be\/winkels\/([^/<\s]+)\/?\s*<\/loc>/g)) {
    if (storePattern.test(match[1])) stores.add(match[1]);
  }
  if (!stores.size) throw new Error("Missing SPAR directory");
  return [...stores].sort();
}

async function directory() {
  const response = await fetch("https://www.mijnspar.be/sitemap.xml", {
    redirect: "error", signal: AbortSignal.timeout(6000),
    headers: { "User-Agent": "Shopy/1.16 (https://github.com/GaetanVDB07/Family_shopping_app)" },
  });
  if (!response.ok) throw new Error("SPAR directory unavailable");
  return storeList(await response.text());
}

const pageSchema = z.object({ total: z.int().nonnegative(), products: z.array(z.unknown()) });
const field = z.string().trim().max(120);
const rowSchema = dealSchema.omit({ ean: true }).extend({
  retailer: z.literal("spar_be"),
  product_url: z.union([z.literal("https://issuu.com/colruytgroup"), z.string().startsWith("https://www.mijnspar.be/")]),
  name: field.min(1), brand: field.nullish(), quantity: field.nullish(),
});

export function folderOffers(rows: unknown[], today: string) {
  const offers = new Map<string, SparOffer>();
  for (const row of rows) {
    const d = rowSchema.safeParse(row).data;
    if (!d || d.valid_from > today || d.valid_until < today) continue;
    const offer = { ...formatDeal(d), name: d.name, brand: d.brand ?? "", size: d.quantity ?? "" };
    offers.set(JSON.stringify(offer), offer);
  }
  return [...offers.values()];
}

async function promotions(day: string) {
  const load = async (page: number) => pageSchema.parse(await read(
    "https://www.prijsprofeet.be/api/v1/products?retailer=spar_be&page_size=100&page=" + page));
  const first = await load(1);
  const extra = Math.max(0, Math.min(5, Math.ceil(first.total / 100)) - 1);
  const pages = await Promise.all(Array.from({ length: extra }, (_, i) => load(i + 2)));
  return folderOffers([first, ...pages].flatMap(page => page.products), day);
}

// Share only public data across households. A failed request gets a short cooldown.
function cached<T>(load: (day: string) => Promise<T>, hours: number) {
  let entry: { day: string; until: number; result: Promise<T> } | undefined;
  return () => {
    const day = brusselsDate();
    if (!entry || entry.day !== day || entry.until <= Date.now()) {
      const current = { day, until: Date.now() + hours * 3600000, result: load(day) };
      current.result.catch(() => { current.until = Date.now() + 30000; });
      entry = current;
    }
    return entry.result;
  };
}

const stores = cached(directory, 12);
const offers = cached(promotions, 4);
export async function handleSpar(req: ApiRequest, res: ApiResponse, resource: string) {
  await authenticateUser(req);
  try {
    return res.status(200).json(resource === "stores" ? await stores() : await offers());
  } catch {
    throw new HttpError(503, "De SPAR-gegevens zijn tijdelijk niet beschikbaar.");
  }
}
