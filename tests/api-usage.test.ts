import { afterEach, expect, it, vi } from "vitest";
import type { ApiRequest, ApiResponse } from "../server/api/http";
import { readUsage, recordUsage } from "../server/api/usage";
import { usageBatchLimit } from "../shared/usage";

const { execute, user } = vi.hoisted(() => ({ execute: vi.fn(), user: { id: "ordinary-member" } }));
vi.mock("../server/api/auth.js", () => ({ authenticateUser: async () => user }));
vi.mock("../server/api/database.js", () => ({ getDatabase: async () => ({ execute }) }));
const req = (body: unknown) => ({ body, headers: {}, method: "POST", url: "/api/usage" }) as ApiRequest;
const res = { status: vi.fn().mockReturnThis(), json: vi.fn(), end: vi.fn() } as unknown as ApiResponse;

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  user.id = "ordinary-member";
});

it("never reads the report unless the authenticated ID matches the server-only owner", async () => {
  vi.stubEnv("SHOPY_USAGE_OWNER_ID", undefined);
  await readUsage(req({}), res);
  vi.stubEnv("SHOPY_USAGE_OWNER_ID", "owner");
  await readUsage(req({ id: "owner", role: "admin" }), res);
  expect(res.json).toHaveBeenCalledWith({ report: null });
  expect(execute).not.toHaveBeenCalled();
  user.id = "owner";
  const rows = [{ event: "app_open", daysAgo: 0, count: 2 }];
  execute.mockResolvedValueOnce({ rows });
  await readUsage(req({}), res);
  expect(res.json).toHaveBeenLastCalledWith({ report: { rows } });
});

it("rejects properties, client dates, free text, unknown actions and oversized batches", async () => {
  for (const body of [null, {}, { events: [] }, { events: ["item_added"], name: "Melk" },
    { events: ["item_added"], day: "2026-01-01" }, { events: ["arbitrary"] },
    { events: [{ event: "tips_open", id: 1 }] }, { events: Array(usageBatchLimit + 1).fill("app_open") }]) {
    await expect(recordUsage(req(body), res)).rejects.toMatchObject({ status: 400 });
  }
  expect(execute).not.toHaveBeenCalled();
});

it("writes one aggregated statement per batch and bounds bursts per account", async () => {
  user.id = "busy";
  const input = req({ events: ["item_added", "item_added", "item_checked"] });
  for (let i = 0; i < 30; i++) await recordUsage(input, res);
  await expect(recordUsage(input, res)).rejects.toMatchObject({ status: 429 });
  expect(execute).toHaveBeenCalledTimes(30);
  user.id = "other";
  await recordUsage(input, res);
  expect(res.status).toHaveBeenLastCalledWith(204);
});
