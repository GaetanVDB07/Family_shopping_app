import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();

describe("PWA manifest", () => {
  it("exposes installable app metadata from client public assets", () => {
    const manifestPath = path.join(root, "client/public/manifest.webmanifest");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf-8"));

    expect(manifest).toMatchObject({
      name: "Shopy",
      short_name: "Shopy",
      id: "/",
      start_url: "/",
      scope: "/",
      display: "standalone",
      background_color: "#ffffff",
      theme_color: "#38803a",
    });
    expect(manifest.icons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          src: "/icons/icon-192.png",
          sizes: "192x192",
          type: "image/png",
          purpose: "any",
        }),
        expect.objectContaining({
          src: "/icons/icon-512.png",
          sizes: "512x512",
          type: "image/png",
          purpose: "any",
        }),
        expect.objectContaining({
          src: "/icons/maskable-icon-512.png",
          type: "image/png",
          sizes: "512x512",
          purpose: "maskable",
        }),
      ]),
    );
  });

  it("links PWA metadata from the HTML entrypoint", () => {
    const html = readFileSync(path.join(root, "client/index.html"), "utf-8");

    expect(html).toContain('<html lang="nl">');
    expect(html).toContain(
      '<link rel="manifest" href="/manifest.webmanifest" />',
    );
    expect(html).toContain(
      '<link rel="apple-touch-icon" sizes="180x180" href="/icons/apple-touch-icon.png" />',
    );
    expect(html).toContain("<title>Shopy</title>");
    expect(html).toContain(
      '<meta name="apple-mobile-web-app-title" content="Shopy" />',
    );
  });

  it.each([
    ["icon-192", 192], ["icon-512", 512], ["maskable-icon-512", 512], ["apple-touch-icon", 180],
  ] as const)("ships and caches %s at its declared dimensions", (name, size) => {
    const url = `/icons/${name}.png`;
    const png = readFileSync(path.join(root, "client/public", url));
    expect(png.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([size, size]);
    expect(readFileSync(path.join(root, "client/public/sw.js"), "utf8")).toContain(url);
  });
});
