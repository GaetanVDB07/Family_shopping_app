import { describe, expect, it } from "vitest";
import { paperBounds } from "@/lib/ticket-image";

function preview(edges: (band: number) => [number, number]) {
  const data = new Uint8ClampedArray(150 * 200 * 4);
  for (let y = 0; y < 200; y++) {
    const [left, right] = edges(Math.floor(y / 10));
    for (let x = 0; x < 150; x++) data[(y * 150 + x) * 4 + 1] = x >= left && x < right ? 220 : 100;
  }
  return paperBounds(data, 150, 200);
}

describe("paper detection before on-device OCR", () => {
  it("keeps the widest edges of a perspective photo and some margin", () => {
    const bounds = preview(band => band < 2 ? [0, 0] : [45, 104 + Math.round(band / 2)]);
    expect(bounds?.left).toBeLessThan(45 / 150);
    expect(bounds?.left).toBeGreaterThan(40 / 150);
    expect(bounds?.right).toBeGreaterThan(114 / 150);
    expect(bounds?.right).toBeLessThan(120 / 150);
  });

  it("keeps the whole frame when either edge, width or alignment is unreliable", () => {
    expect(preview(() => [0, 150])).toBeUndefined();
    expect(preview(() => [30, 150])).toBeUndefined();
    expect(preview(() => [65, 85])).toBeUndefined();
    expect(preview(band => band < 11 ? [0, 0] : [30, 95])).toBeUndefined();
    expect(preview(band => [25 + band, 95 + band])).toBeUndefined();
  });
});
