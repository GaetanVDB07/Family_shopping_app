import { z } from "zod";
import { brusselsDate } from "../../shared/product.js";
import { storePattern, type StoreOffer } from "../../shared/store-prices.js";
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
    headers: { "User-Agent": "Shopy/1.17 (https://github.com/GaetanVDB07/Family_shopping_app)" },
  });
  if (!response.ok) throw new Error("SPAR directory unavailable");
  return storeList(await response.text());
}

const pageSchema = z.object({ total: z.int().nonnegative(), products: z.array(z.unknown()) });
const field = z.string().trim().max(120);
const rowSchema = dealSchema.omit({ ean: true }).extend({
  retailer: z.enum(["spar_be", "aldi_be"]),
  product_url: z.string(),
  name: field.min(1), brand: field.nullish(), quantity: field.nullish(),
});

type Folder = z.output<typeof rowSchema>["retailer"];
export function folderOffers(rows: unknown[], today: string, retailer: Folder) {
  const offers = new Map<string, StoreOffer>();
  for (const row of rows) {
    const d = rowSchema.safeParse(row).data;
    if (!d || d.retailer !== retailer || d.valid_from > today || d.valid_until < today) continue;
    if (retailer === "spar_be" && d.product_url !== "https://issuu.com/colruytgroup" &&
      !d.product_url.startsWith("https://www.mijnspar.be/")) continue;
    if (retailer === "aldi_be" && !d.product_url.startsWith("https://www.aldi.be/")) continue;
    const offer = { ...formatDeal(d), name: d.name, brand: d.brand ?? "", size: d.quantity ?? "" };
    offers.set(JSON.stringify(offer), offer);
  }
  return [...offers.values()];
}

async function promotions(day: string, retailer: Folder) {
  const load = async (page: number) => pageSchema.parse(await read(
    "https://www.prijsprofeet.be/api/v1/products?retailer=" + retailer + "&page_size=100&page=" + page));
  const first = await load(1);
  const extra = Math.max(0, Math.min(5, Math.ceil(first.total / 100)) - 1);
  const pages = await Promise.all(Array.from({ length: extra }, (_, i) => load(i + 2)));
  return folderOffers([first, ...pages].flatMap(page => page.products), day, retailer);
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
const sparOffers = cached(day => promotions(day, "spar_be"), 4);
const aldiOffers = cached(day => promotions(day, "aldi_be"), 4);
export async function handleStores(req: ApiRequest, res: ApiResponse, resource: string) {
  await authenticateUser(req);
  try {
    if (resource === "spar/stores") return res.status(200).json(await stores());
    return res.status(200).json(resource === "aldi/promotions" ? await aldiOffers() : await sparOffers());
  } catch (error) {
    console.error("Store data request failed", error instanceof Error ? `${error.name}: ${error.message}` : error);
    throw new HttpError(503, "De winkelgegevens zijn tijdelijk niet beschikbaar.");
  }
}
