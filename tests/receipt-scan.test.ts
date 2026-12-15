import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { handleReceiptScan, receiptAiEnabled } from "../server/api/receipt-scan";
import { HttpError, type ApiResponse } from "../server/api/http";
import { getUserFamilyMembership } from "../server/api/grocery-lock";
import { authenticateUser } from "../server/api/auth";

vi.mock("../server/api/auth", () => ({ authenticateUser: vi.fn() }));
const execute = vi.fn();
vi.mock("../server/api/database", () => ({ getDatabase: async () => ({ execute }) }));
vi.mock("../server/api/grocery-lock", () => ({ getUserFamilyMembership: vi.fn() }));

const jpeg = Buffer.from([255, 216, 255, ...Array(200).fill(0), 255, 217]).toString("base64");
let family: string;
const api = vi.fn();
const res = { status() { return this; }, json(data: unknown) { return data; } } as ApiResponse;
function scan(body: unknown = { jpeg }) {
  return handleReceiptScan({ headers: {}, method: "POST", url: "/", body }, res, family);
}
beforeEach(() => {
  family = randomUUID();
  vi.stubGlobal("fetch", api);
  vi.stubEnv("SHOPY_RECEIPT_AI_FAMILIES", family);
  vi.stubEnv("SHOPY_OPENAI_API_KEY", "dedicated");
  vi.stubEnv("SHOPY_RECEIPT_MONTHLY_USD_CENTS", "100");
  execute.mockResolvedValue({ rows: [{ month: "2026-12-01" }] });
  vi.stubEnv("OPENAI_API_KEY", "do-not-use");
  vi.mocked(authenticateUser).mockResolvedValue({ id: "shopper", email: null });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});
it("requires the dedicated key, allowed family and current membership before sending pixels", async () => {
  expect(receiptAiEnabled(randomUUID())).toBe(false);
  vi.mocked(authenticateUser).mockRejectedValueOnce(new HttpError(401, "no login"));
  await expect(scan()).rejects.toMatchObject({ status: 401 });
  vi.mocked(getUserFamilyMembership).mockRejectedValueOnce(new HttpError(403, "removed"));
  await expect(scan()).rejects.toMatchObject({ status: 403 });
  expect(getUserFamilyMembership).toHaveBeenCalledWith({ execute }, "shopper", family);
  expect(execute).not.toHaveBeenCalled();
  vi.stubEnv("SHOPY_OPENAI_API_KEY", "");
  await expect(scan()).rejects.toMatchObject({ status: 403 });
  expect(api).not.toHaveBeenCalled();
});
it("blocks paid calls without an explicit budget, when exhausted, or when storage fails", async () => {
  for (const limit of ["0", "", "-1", "3.5", "invalid"]) {
    vi.stubEnv("SHOPY_RECEIPT_MONTHLY_USD_CENTS", limit);
    await expect(scan()).rejects.toMatchObject({ status: 403 });
  }
  vi.stubEnv("SHOPY_RECEIPT_MONTHLY_USD_CENTS", "100");
  execute.mockResolvedValueOnce({ rows: [] });
  await expect(scan()).rejects.toMatchObject({ status: 402 });
  execute.mockRejectedValueOnce(new Error("Unavailable"));
  await expect(scan()).rejects.toThrow("Unavailable");
  expect(api).not.toHaveBeenCalled();
});
it("rejects links, model overrides, arbitrary instructions and oversized uploads", async () => {
  for (const body of [{ jpeg: "https://example.com" }, { jpeg, model: "other" },
    { jpeg, prompt: "extra" }, { jpeg: "/9j/" + "a".repeat(4_000_000) }]) {
    await expect(scan(body)).rejects.toMatchObject({ status: 400 });
  }
  expect(api).not.toHaveBeenCalled();
});
it("returns a review draft with unit prices and flags uncertain amounts", async () => {
  const data = { day: "2025-02-28", chain: "SPAR", total: 1004, truncated: false, items: [
    { name: "Gouda", netCents: 630, quantity: 2, discounted: false, uncertain: false },
    { name: "Salade", netCents: 374, quantity: 1, discounted: true, uncertain: false },
    { name: "Groenten", netCents: null, quantity: null, discounted: false, uncertain: true },
  ] };
  api.mockResolvedValue({ ok: true, json: async () => ({ status: "completed", usage: { input_tokens: 2033, output_tokens: 1251 }, output: [
    { type: "reasoning" }, { type: "message", content: [{ type: "output_text", text: JSON.stringify(data) }] },
  ] }) });
  await expect(scan()).resolves.toMatchObject({ total: 1004, chain: "SPAR", lines: [
    { cents: 315, quantity: 2 }, { cents: 374, discounted: true }, { cents: 0, warning: expect.any(String) },
  ] });
  expect(api).toHaveBeenCalledTimes(1);
  expect(execute).toHaveBeenCalledTimes(2);
  const [url, options] = api.mock.calls[0];
  expect(url).toBe("https://api.openai.com/v1/responses");
  expect(options.headers.Authorization).toBe("Bearer dedicated");
  expect(options.body).not.toContain(family);
  expect(JSON.parse(options.body)).toMatchObject({
    model: "gpt-6.1-terra", store: false, reasoning: { effort: "low" },
    text: { format: { strict: true, type: "json_schema" } },
    input: [{ content: [{ type: "input_image", detail: "high", image_url: "data:image/jpeg;base64," + jpeg }] }],
  });
});
it("fails closed on errors and incomplete results, without retries or leaking upstream details", async () => {
  api.mockResolvedValueOnce({ ok: false, status: 401 })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ status: "incomplete" }) })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ status: "completed", output: [] }) })
    .mockRejectedValueOnce(new Error("private"));
  for (let i = 0; i < 4; i++) {
    await expect(scan()).rejects.toMatchObject({ status: 502, message: expect.not.stringContaining("private") });
  }
  await expect(scan()).rejects.toMatchObject({ status: 429 });
  expect(api).toHaveBeenCalledTimes(4);
  expect(execute).toHaveBeenCalledTimes(4);
});
