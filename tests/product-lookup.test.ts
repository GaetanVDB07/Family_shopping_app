import { afterEach, describe, expect, it, vi } from "vitest";
import { authenticateUser } from "../server/api/auth";
import { handleProductLookup } from "../server/api/product-lookup";
import { brusselsDate } from "../shared/product";
import type { ApiResponse } from "../server/api/http";

vi.mock("../server/api/auth", () => ({ authenticateUser: vi.fn(async () => ({ id: "local" })) }));

async function lookup(code: string) {
  const res = { status: vi.fn().mockReturnThis(), json: vi.fn(data => data) };
  return handleProductLookup({ method: "GET", headers: { authorization: "private" },
    url: "/api/product?barcode=" + code }, res as unknown as ApiResponse);
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("free product lookup", () => {
  it("authenticates before fetching and rejects arbitrary queries", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    vi.mocked(authenticateUser).mockRejectedValueOnce(new Error("signed out"));
    await expect(lookup("12345678")).rejects.toThrow("signed out");
    await expect(lookup("melk")).rejects.toMatchObject({ status: 400 });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("accepts only exact matches and separates active promotions from Belgian observations", async () => {
    vi.useFakeTimers().setSystemTime(new Date("2026-12-12T23:15:00Z"));
    expect(brusselsDate()).toBe("2026-12-13");
    const code = "3428271160068";
    const promo = { retailer: "bioplanet", price: 1.48, currency: "EUR", ean: code,
      valid_from: "2026-12-13", valid_until: "2026-12-13", is_promotional: true, promotion_status: "active",
      multi_buy_quantity: 2, multi_buy_price: 2.95, loyalty_program: "Kaart" };
    const obs = { product_code: code, type: "PRODUCT", date: "2026-12-12", price: 2.05, currency: "EUR",
      location_id: 1, price_is_discounted: false, location: { osm_address_country_code: "BE",
        osm_name: "SPAR Centrum Gent", osm_address_city: "Gent", osm_brand: "SPAR" } };
    const fetch = vi.fn(async (url: string, _init: RequestInit) => {
      if (url.includes("prijsprofeet")) return Response.json({ results: [
        promo, promo, { ...promo, retailer: "expired", valid_until: "2026-12-12" }, { ...promo, ean: "12345678", retailer: "other" },
        { ...promo, valid_from: "2026-12-14", retailer: "future" }, { ...promo, currency: "USD", retailer: "usa" },
      ] });
      if (url.includes("prices.")) return Response.json({ items: [obs, { ...obs, date: "2026-02-01", price: 1 },
        { ...obs, location_id: 2, location: { osm_address_country_code: "FR", osm_name: "Test" } },
        { ...obs, location_id: 5, date: "2026-12-10", location: { osm_address_country_code: "BE", osm_name: "SPAR Antwerpen" } },
        { ...obs, location_id: 6, date: "2026-12-11", location: { osm_address_country_code: "BE", osm_name: "ALDI Leuven" } },
        { ...obs, product_code: "12345678", location_id: 3 }, { ...obs, duplicate_of: 1, location_id: 4 }] });
      return Response.json({ status: 1, product: { code, product_name_nl: "Melk", product_name: "Lait",
        image_front_small_url: "https://example.com/image.jpg" } });
    });
    vi.stubGlobal("fetch", fetch);
    const [result, second] = await Promise.all([lookup(code), lookup(code)]);
    expect(result).toEqual(second);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(JSON.stringify(fetch.mock.calls)).not.toContain("private");
    expect(result).toMatchObject({
      product: { name: "Melk", image: null }, unavailable: [],
      observations: [{ store: "SPAR", cents: 205, date: "2026-12-12" }, { store: "ALDI", date: "2026-12-11" }],
      promotions: [{ store: "Bio-Planet", cents: 295, conditions: ["voor 2 stuks", "Kaart"] }],
    });
    expect(JSON.stringify(result)).not.toMatch(/Gent|Antwerpen|Leuven/);
    vi.setSystemTime(new Date("2026-12-13T23:01:00Z"));
    expect(await lookup(code)).toMatchObject({ promotions: [] });
  });

  it("treats a missing product as a normal empty result", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.includes("world.")) return new Response(null, { status: 404 });
      return Response.json({ items: [], results: [] });
    }));
    expect(await lookup("0000000081900")).toEqual({
      product: null, promotions: [], observations: [], unavailable: [],
    });
  });

  it("keeps other results available during a partial outage", async () => {
    const code = "3017620422003";
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.includes("prijsprofeet")) return new Response(null, { status: 429 });
      if (url.includes("prices.")) return Response.json({ items: [] });
      return Response.json({ status: 1, product: { code, product_name: "Choco" } });
    }));
    expect(await lookup(code)).toMatchObject({ product: { name: "Choco" }, promotions: [],
      observations: [], unavailable: ["PrijsProfeet"] });
  });
});
