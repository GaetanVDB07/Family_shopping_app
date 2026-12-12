import { describe, expect, it, vi } from "vitest";
import { migrate, readMigrations } from "../scripts/migrate.mjs";

function connection(rows: { name: string; checksum: string }[] = []) {
  return { query: vi.fn(async (sql: string) => {
    if (sql === "bad") throw new Error("failed");
    return { rows };
  }) };
}

describe("database releases", () => {
  it("can preview the real sequence and skip an up-to-date database", async () => {
    const entries = readMigrations();
    const db = connection();
    expect(entries.length).toBeGreaterThan(0);
    expect(await migrate(db, { dryRun: true })).toEqual(entries.map((m: { name: string }) => m.name));
    expect(db.query).toHaveBeenLastCalledWith("ROLLBACK");
    const updated = connection(entries);
    expect(await migrate(updated)).toEqual([]);
    expect(updated.query).toHaveBeenLastCalledWith("COMMIT");
  });

  it("rolls back on changed history or a failing SQL statement", async () => {
    const altered = connection([{ name: "untracked", checksum: "bad" }]);
    await expect(migrate(altered)).rejects.toThrow("history mismatch");
    expect(altered.query).toHaveBeenLastCalledWith("ROLLBACK");
    const db = connection();
    await expect(migrate(db, { migrations: [{ name: "test", sql: "bad" }] })).rejects.toThrow("failed");
    expect(db.query).toHaveBeenLastCalledWith("ROLLBACK");
  });
});
