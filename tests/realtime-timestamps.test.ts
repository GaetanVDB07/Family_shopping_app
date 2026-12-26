import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mapRealtimeGroceryRow } from "../shared/realtime-grocery";

describe("mapRealtimeGroceryRow timestamps", () => {
  beforeEach(() => vi.stubEnv("TZ", "Europe/Brussels"));
  afterEach(() => vi.unstubAllEnvs());

  // Postgres `timestamp` columns hold UTC, but Realtime sends them without an offset.
  it.each([
    ["2026-12-25T23:30:00", "2026-12-25T23:30:00.000Z"],
    ["2026-07-25T22:30:00.123456", "2026-07-25T22:30:00.123Z"],
    ["2026-12-25T23:30:00.000Z", "2026-12-25T23:30:00.000Z"],
    ["2026-12-26T00:30:00+01:00", "2026-12-25T23:30:00.000Z"],
  ])("reads %s as UTC unless it has an offset", (sent, expected) => {
    expect(new Date(2026, 11, 26).getTimezoneOffset()).toBe(-60);
    const item = mapRealtimeGroceryRow({
      id: 1, added_at: sent, created_at: sent, completed_at: sent, archived_at: sent,
    });
    for (const date of [item.addedAt, item.createdAt, item.completedAt, item.archivedAt]) {
      expect(date?.toISOString()).toBe(expected);
    }
  });
});
