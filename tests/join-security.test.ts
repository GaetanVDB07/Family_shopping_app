import { describe, expect, it, vi } from "vitest";
import {
  checkJoinRateLimit,
  generateFamilyCode,
  isValidFamilyCode,
  normalizeFamilyCode,
} from "../shared/join-security.js";

describe("generateFamilyCode", () => {
  it("returns a 6-digit numeric code", () => {
    const code = generateFamilyCode();
    expect(code).toMatch(/^\d{6}$/);
    expect(Number(code)).toBeGreaterThanOrEqual(100000);
    expect(Number(code)).toBeLessThan(1_000_000);
  });
});

describe("family code validation", () => {
  it("accepts valid 6-digit codes", () => {
    expect(isValidFamilyCode("123456")).toBe(true);
    expect(normalizeFamilyCode(" 654321 ")).toBe("654321");
  });

  it("rejects invalid codes", () => {
    expect(isValidFamilyCode("ABC123")).toBe(false);
    expect(isValidFamilyCode("12345")).toBe(false);
    expect(normalizeFamilyCode("ABC123")).toBeNull();
  });
});

describe("checkJoinRateLimit", () => {
  it("uses a single atomic database statement and reports the database retry window", async () => {
    const database = {
      execute: vi.fn()
        .mockResolvedValueOnce({ rows: [{ attempts: 20, retry_ms: "1000" }] })
        .mockResolvedValueOnce({ rows: [{ attempts: 21, retry_ms: "975" }] })
        .mockResolvedValueOnce({ rows: [{ attempts: 1, retry_ms: "900000" }] }),
    };
    expect(await checkJoinRateLimit(database, "user-1")).toEqual({ allowed: true });
    expect(await checkJoinRateLimit(database, "user-1")).toEqual({ allowed: false, retryAfterMs: 975 });
    expect(await checkJoinRateLimit(database, "user-1")).toEqual({ allowed: true });
    expect(database.execute).toHaveBeenCalledTimes(3);
  });
});
