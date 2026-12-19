import { describe, expect, it } from "vitest";
import { branch, collect } from "../scripts/import-delhaize.mjs";
import stores from "../shared/data/delhaize.json";

describe("Belgian Delhaize directory", () => {
  it("keeps local Proxy branches identifiable across map refreshes", () => {
    expect(stores).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: "Delhaize:be-10044899", format: "Proxy Delhaize",
        city: "Lichtervelde", postcode: "8810", street: "Weststraat 10",
      }),
      expect.objectContaining({
        id: "Delhaize:be-10043547", format: "Proxy Delhaize",
        city: "Gits", postcode: "8830", street: "Stationsstraat 12",
      }),
    ]));
  });

  it("contains unique Belgian locations in all four formats", () => {
    expect(stores.length).toBeGreaterThan(700);
    expect(new Set(stores.map(s => s.id)).size).toBe(stores.length);
    expect(new Set(stores.map(s => s.format))).toEqual(new Set([
      "Delhaize", "AD Delhaize", "Proxy Delhaize", "Shop & Go",
    ]));
    for (const store of stores) {
      expect(store.id).toMatch(/^Delhaize:be-\d{1,57}$/);
      expect(store.chain).toBe("Delhaize");
      expect(store.postcode).toMatch(/^\d{4}$/);
      expect(store.city.trim()).toBeTruthy();
      expect(store.street.trim()).toBeTruthy();
      expect(store.street).not.toMatch(/ (\d+[a-z]?),? \1$| 0$/i);
      expect(store.lat).toBeGreaterThan(49);
      expect(store.lat).toBeLessThan(52);
      expect(store.lon).toBeGreaterThan(2);
      expect(store.lon).toBeLessThan(7);
    }
  });
});

describe("Delhaize import", () => {
  const address = {
    country: "BE", locality: "Ardooie", zipCode: "8850", street: "WATERVALSTRAAT 22A, 22A",
    latitude: 50.9838981, longitude: 3.2007001,
  };
  const row = { address, externalId: "10040453", status: "OPEN", brandSlug: "Delhaize" };

  it("uses the external ID and normalizes addresses without losing distinct numbers", () => {
    expect(branch(row)).toMatchObject({
      id: "Delhaize:be-10040453", street: "WATERVALSTRAAT 22A", lat: 50.983898, lon: 3.2007,
    });
    expect(branch({ ...row, address: { ...address, street: "Rue du Trône 130, 122" } }).street)
      .toBe("Rue du Trône 130, 122");
    expect(branch({ ...row, address: { ...address, street: "Autoroute E25, 0" } }).street)
      .toBe("Autoroute E25");
  });

  it("skips closed and foreign stores and rejects malformed data", () => {
    expect(branch({ ...row, status: "CLOSED" })).toBeUndefined();
    expect(branch({ ...row, address: { ...address, country: "LU" } })).toBeUndefined();
    expect(() => branch({ ...row, externalId: "" })).toThrow("Invalid branch");
    expect(() => branch({ ...row, address: { ...address, latitude: null } })).toThrow("Invalid branch");
  });

  it("rejects incomplete source data before writing a snapshot", async () => {
    await expect(collect(async () => "")).rejects.toThrow("Incomplete Delhaize sitemap");
    const sitemap = Array.from({ length: 700 }, (_, i) =>
      'href="https://stores.delhaize.be/nl/store-' + i + '"').join("\n");
    await expect(collect(async (path: string) => path === "/sitemap.xml" ? sitemap : "{}"))
      .rejects.toThrow("Invalid map response");
  });
});
