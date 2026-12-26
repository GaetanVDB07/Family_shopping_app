import { describe, expect, it, vi, afterEach } from "vitest";
import { formatAddedAt } from "../shared/format-added-at";

describe("formatAddedAt", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ["today", "2026-06-11T08:00:00.000Z", /^vandaag$/],
    ["yesterday", "2026-06-10T20:00:00.000Z", /^gisteren$/],
    ["an older day as a Dutch short date", "2026-05-01T12:00:00.000Z", /1 mei/i],
  ])("shows %s", (_day, addedAt, label) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-11T15:00:00.000Z"));

    expect(formatAddedAt(new Date(addedAt))).toMatch(label);
  });
});
