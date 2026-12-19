// Refresh manually with node scripts/import-delhaize.mjs. No requests at app runtime.
// The public map at https://stores.delhaize.be/nl uses this same locations feed.
import { writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const origin = "https://stores.delhaize.be";
const output = new URL("../shared/data/delhaize.json", import.meta.url);
const clean = value => String(value ?? "").replace(/\s+/gu, " ").trim();
const coordinate = value => Math.round(value * 1e6) / 1e6;

export function branch(row) {
  const { address, brandSlug, brand, externalId, name } = row;
  if (address?.country !== "BE" || row.status !== "OPEN") return;
  const city = clean(address.locality);
  const postcode = clean(address.zipCode);
  // The directory sometimes prints the house number twice or uses zero
  // for motorway stops. Keep distinct numbers and their separators.
  const street = clean([address.street, address.number].filter(Boolean).join(" "))
    .replace(/ (\d+[a-z]?),? \1$/i, " $1")
    .replace(/,? 0$/, "")
    .replace(/([^\d]),\s*(?=\d)/g, "$1 ");
  const lat = coordinate(address.latitude);
  const lon = coordinate(address.longitude);
  if (!/^\d{1,57}$/.test(externalId) || !city || !/^\d{4}$/.test(postcode) || !street ||
      !["Delhaize", "ad", "proxy", "shopandgo"].includes(brandSlug) ||
      !(lat > 49 && lat < 52 && lon > 2 && lon < 7)) throw Error("Invalid branch " + row.slug);
  const format = brandSlug === "proxy" ? "Proxy Delhaize" :
    brandSlug === "shopandgo" ? "Shop & Go" :
    /^ad$/i.test(brand) || /^ad\b/i.test(name) || brandSlug === "ad" ? "AD Delhaize" : "Delhaize";
  return { id: "Delhaize:be-" + externalId, chain: "Delhaize", format, city, postcode, street, lat, lon };
}

async function load(path) {
  const res = await fetch(origin + path, { redirect: "error", signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw Error("Delhaize directory HTTP " + res.status);
  return res.text();
}

export async function collect(read = load) {
  const xml = await read("/sitemap.xml");
  const slugs = new Set(Array.from(xml.matchAll(/href="https:\/\/stores\.delhaize\.be\/nl\/([^"]+)"/g), m => m[1]));
  if (slugs.size < 600) throw Error("Incomplete Delhaize sitemap");
  const directory = new Map();
  // The map truncates dense viewports. Subdivide busy areas and check the
  // result against the independent sitemap before replacing the snapshot.
  async function tile(north, west, south, east, depth = 0) {
    const bounds = [north, west, south, east].map(coordinate).join(",");
    const rows = JSON.parse(await read("/locations?version=v3&language=nl&within=" + bounds + "&size=110"));
    if (!Array.isArray(rows)) throw Error("Invalid map response");
    for (const row of rows) {
      // The sitemap can lag behind openings, closures and store renames.
      // Use it as a coverage check only. The map provides the stable ID.
      const store = branch(row);
      if (!store) continue;
      const previous = directory.get(store.id);
      if (previous && JSON.stringify(store) !== JSON.stringify(previous)) throw Error("Conflicting " + store.id);
      directory.set(store.id, store);
      slugs.delete(row.slug);
    }
    if (rows.length >= 75 && depth < 5) {
      if (north - south > (east - west) * 0.63) {
        const mid = (north + south) / 2;
        await tile(north, west, mid, east, depth + 1);
        await tile(mid, west, south, east, depth + 1);
      } else {
        const mid = (west + east) / 2;
        await tile(north, west, south, mid, depth + 1);
        await tile(north, mid, south, east, depth + 1);
      }
    }
  }
  for (const north of [51.6, 50.85, 50.1]) {
    for (const west of [2.4, 3.45, 4.5, 5.55]) {
      if (north === 50.1 && west < 3.45) continue;
      await tile(north, west, north - 0.75, west + 1.05);
    }
  }
  if (slugs.size) console.warn("Missing:", slugs.size, [...slugs].slice(0, 40));
  if (directory.size < 600 || slugs.size > directory.size * 0.05) throw Error("Incomplete Delhaize map");
  return [...directory.values()].sort((a, b) => a.id.localeCompare(b.id));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const rows = await collect();
  await writeFile(output, "[\n" + rows.map(row => "  " + JSON.stringify(row)).join(",\n") + "\n]\n");
  console.log("Imported", rows.length, "Belgian Delhaize stores");
}
