import { z } from "zod";
import { barcodePattern, brusselsDate, sameBarcode, type ProductLookup } from "../../shared/product.js";
import { authenticateUser } from "./auth.js";
import { HttpError, type ApiRequest, type ApiResponse } from "./http.js";

const label = (value: unknown) => typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, 100) : "";
const day = z.iso.date();
const money = z.number().positive().max(9999.99).transform(value => Math.round(value * 100)).pipe(z.number().positive());
const storeNames = new Map(Object.entries({
  bioplanet: "Bio-Planet", spar_be: "Spar", ah_be: "Albert Heijn", intermarche: "Intermarché",
  colruyt: "Colruyt", delhaize: "Delhaize", okay: "Okay", carrefour: "Carrefour",
}));

async function read(url: string, allowMissingProduct = false) {
  const response = await fetch(url, {
    headers: { "User-Agent": "Shopy/1.15 (https://github.com/GaetanVDB07/Family_shopping_app)", Accept: "application/json" },
    redirect: "error", signal: AbortSignal.timeout(4000),
  });
  if (allowMissingProduct && response.status === 404) return { status: 0 };
  if (!response.ok) throw new Error("Source unavailable");
  return response.json() as Promise<unknown>;
}

async function product(code: string): Promise<ProductLookup["product"]> {
  const fields = "code,product_name_nl,product_name,product_name_fr,brands,quantity,image_front_small_url";
  const data = z.object({ status: z.number(), product: z.record(z.string(), z.unknown()).optional() })
    .parse(await read("https://world.openfoodfacts.org/api/v2/product/" + code + ".json?fields=" + fields, true));
  const p = data.product;
  if (data.status !== 1 || !p || !sameBarcode(label(p.code), code)) return null;
  const name = label(p.product_name_nl) || label(p.product_name) || label(p.product_name_fr);
  if (!name) return null;
  const image = typeof p.image_front_small_url === "string" ? p.image_front_small_url : "";
  return { name, brand: label(p.brands).split(",")[0], size: label(p.quantity),
    image: /^https:\/\/images\.openfoodfacts\.org\/images\/products\/[\w./-]+\.jpg$/.test(image) ? image : null };
}

const dealSchema = z.object({
  ean: z.string(), retailer: z.string().trim().min(1).max(60), currency: z.literal("EUR"), price: money,
  is_promotional: z.literal(true), promotion_status: z.literal("active"), valid_from: day, valid_until: day,
  multi_buy_quantity: z.number().int().positive().nullish(), multi_buy_price: money.nullish(),
  promotion_type: z.string().nullish(), loyalty_program: z.string().nullish(), loyalty_price: z.number().nullish(),
  loyalty_benefit: z.string().nullish(), in_store_only: z.boolean().nullish(), online_only: z.boolean().nullish(),
  max_per_customer: z.number().nullish(), valid_until_estimated: z.boolean().nullish(),
});

async function promotions(code: string, today: string): Promise<ProductLookup["promotions"]> {
  const data = z.object({ results: z.array(z.unknown()) })
    .parse(await read("https://www.prijsprofeet.be/api/v1/search?q=" + code));
  const deals = new Map<string, ProductLookup["promotions"][number]>();
  for (const row of data.results) {
    const d = dealSchema.safeParse(row).data;
    if (!d || !sameBarcode(d.ean, code) || d.valid_from > today || d.valid_until < today) continue;
    const conditions: string[] = [];
    if (d.multi_buy_quantity && d.multi_buy_price) conditions.push("voor " + d.multi_buy_quantity + " stuks");
    else if (d.multi_buy_quantity) conditions.push("per stuk vanaf " + d.multi_buy_quantity + " stuks");
    else if (d.promotion_type === "one_plus_one") conditions.push("1 + 1");
    else if (d.promotion_type === "multi_buy" || d.multi_buy_price) conditions.push("bij meerdere stuks");
    if (d.loyalty_benefit === "card_credit") conditions.push("spaartegoed op de kaart");
    if (d.loyalty_program || d.loyalty_price != null || d.loyalty_benefit)
      conditions.push(label(d.loyalty_program) || "klantenkaart");
    if (d.in_store_only) conditions.push("alleen in de winkel");
    if (d.online_only) conditions.push("alleen online");
    if (d.max_per_customer) conditions.push("max. " + d.max_per_customer + " per klant");
    if (d.valid_until_estimated) conditions.push("einddatum geschat");
    const deal = { store: storeNames.get(d.retailer) ?? d.retailer, until: d.valid_until,
      cents: d.multi_buy_quantity && d.multi_buy_price ? d.multi_buy_price : d.price, conditions };
    deals.set(JSON.stringify(deal), deal);
  }
  return [...deals.values()].slice(0, 8);
}

const observationSchema = z.object({
  type: z.literal("PRODUCT"), product_code: z.string(), date: day, currency: z.literal("EUR"),
  price: money, price_is_discounted: z.boolean(), duplicate_of: z.null().optional(),
  location_id: z.number(), location: z.object({ osm_address_country_code: z.literal("BE"),
    osm_name: z.string().nullish(), osm_brand: z.string().nullish(), osm_address_city: z.string().nullish() }),
});

async function observations(code: string, today: string): Promise<ProductLookup["observations"]> {
  const data = z.object({ items: z.array(z.unknown()) }).parse(await read(
    "https://prices.openfoodfacts.org/api/v1/prices?product_code=" + code +
    "&location__osm_address_country_code=BE&order_by=-date&size=20"));
  const locations = new Map<number, ProductLookup["observations"][number]>();
  for (const row of data.items) {
    const p = observationSchema.safeParse(row).data;
    if (!p || !sameBarcode(p.product_code, code) || p.date > today ||
        (locations.get(p.location_id)?.date ?? "") >= p.date) continue;
    const name = label(p.location.osm_name) || label(p.location.osm_brand);
    if (!name) continue;
    const store = [name, label(p.location.osm_address_city)].filter(Boolean).join(" · ");
    locations.set(p.location_id, { store, cents: p.price, date: p.date, discounted: p.price_is_discounted });
  }
  return [...locations.values()].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5);
}

async function lookup(code: string, today: string): Promise<ProductLookup> {
  const unavailable: string[] = [];
  function failed<T>(source: string, fallback: T) {
    return () => { unavailable.push(source); return fallback; };
  }
  const [info, offers, prices] = await Promise.all([
    product(code).catch(failed("Open Food Facts", null)),
    promotions(code, today).catch(failed("PrijsProfeet", [])),
    observations(code, today).catch(failed("Open Prices", [])),
  ]);
  return { product: info, promotions: offers, observations: prices, unavailable };
}

// Per-process limits and in-flight deduplication. Only public results are shared.
const cache = new Map<string, { expires: number; result: Promise<ProductLookup> }>();
const requests: number[] = [];
export async function handleProductLookup(req: ApiRequest, res: ApiResponse) {
  await authenticateUser(req);
  const code = new URL(req.url, "http://localhost").searchParams.get("barcode");
  if (!code || !barcodePattern.test(code)) throw new HttpError(400, "Ongeldige barcode");
  const now = Date.now();
  const today = brusselsDate(new Date(now));
  const key = today + "/" + code;
  let entry = cache.get(key);
  if (!entry || entry.expires <= now) {
    while (requests.length && requests[0] <= now - 60_000) requests.shift();
    if (requests.length >= 80) throw new HttpError(429, "Probeer het over een minuut opnieuw.");
    requests.push(now);
    if (cache.size >= 300) cache.delete(cache.keys().next().value!);
    entry = { expires: now + 15 * 60_000, result: lookup(code, today) };
    cache.set(key, entry);
  }
  const result = await entry.result;
  if (result.unavailable.length) entry.expires = Math.min(entry.expires, now + 30_000);
  return res.status(200).json(result);
}
