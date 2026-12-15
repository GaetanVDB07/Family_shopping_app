import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { handleReceiptScan, receiptAiEnabled } from "../server/api/receipt-scan";
import { HttpError, type ApiResponse } from "../server/api/http";
import { getUserFamilyMembership } from "../server/api/grocery-lock";
import { authenticateUser } from "../server/api/auth";
import type { Ticket } from "../shared/receipt";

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
type Row = { name: string; quantity: number | null; unitCents: number | null; netCents: number | null; discounted: boolean; uncertain: boolean };
const item: Row = { name: "Gouda", quantity: 1, unitCents: null, netCents: 315, discounted: false, uncertain: false };
const clean = { day: "2026-12-15", chain: "SPAR", total: 315, uncertainFields: [], hasDiscount: false, truncated: false, items: [item] };
function reply(...texts: unknown[]) {
  api.mockResolvedValueOnce({ ok: true, json: async () => ({
    status: "completed", usage: { input_tokens: 2033, output_tokens: 1251 }, output: [{ type: "reasoning" },
      ...texts.map(text => ({ type: "message", content: [{ type: "output_text", text: JSON.stringify(text) }] }))],
  }) });
}
async function read(data: object) {
  reply({ ...clean, ...data });
  return await scan() as unknown as Ticket;
}
// Mirrors the facts in the draft that the app needs before it saves without review.
function savesItself(ticket: Ticket) {
  return !!ticket.chain && ticket.day === "2026-12-15" && !ticket.hasDiscount && !ticket.truncated && ticket.lines.length > 0 &&
    ticket.lines.every(line => line.name && line.cents && !line.warning && !line.discounted) &&
    ticket.total === ticket.lines.reduce((sum, line) => sum + line.cents * (line.quantity ?? 1), 0);
}
// Moves past the per-minute scan limit between tests without waiting.
let clock = Date.parse("2026-12-15T10:00:00Z");
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: clock += 61_000 });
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
  vi.useRealTimers();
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
  await expect(read({ day: "2025-02-28", total: 1004, items: [
    { ...item, netCents: 630, unitCents: 315, quantity: 2 },
    { ...item, name: "Salade", netCents: 374, discounted: true },
    { ...item, name: "Groenten", netCents: null, quantity: null, uncertain: true },
  ] })).resolves.toEqual({ day: "2025-02-28", total: 1004, chain: "SPAR", hasDiscount: true, truncated: false, lines: [
    { name: "Gouda", cents: 315, quantity: 2, discounted: false },
    { name: "Salade", cents: 374, quantity: 1, discounted: true },
    { name: "Groenten", cents: 0, discounted: false, warning: expect.any(String) },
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
it("keeps a clear receipt with confirmed package prices ready to save", async () => {
  const ticket = await read({ total: 1674, items: [
    { ...item, netCents: 630, unitCents: 315, quantity: 2 },
    { ...item, name: "Cola 6x33cl", netCents: 360, unitCents: 360 },
    { ...item, name: "Cola 6x33cl", netCents: 360 },
    { ...item, name: " Yoghurt\n 0%\u202e 2,5 kg ", netCents: 324 },
  ] });
  expect(ticket.lines.map(line => [line.name, line.cents, line.quantity, line.warning])).toEqual([
    ["Gouda", 315, 2, undefined], ["Cola 6x33cl", 360, 1, undefined], ["Cola 6x33cl", 360, 1, undefined],
    ["Yoghurt 0% 2,5 kg", 324, 1, undefined],
  ]);
  expect(savesItself(ticket)).toBe(true);
});
it.each<[string, object]>([
  ["negative", { total: -315 }],
  ["zero", { total: 0 }],
  ["missing", { total: null }],
  ["implausibly large", { total: 100_000_000 }],
  ["uncertain but balanced", { uncertainFields: ["total"] }],
])("does not pass on a %s total", async (_, data) => {
  const ticket = await read(data);
  expect(ticket.total).toBeUndefined();
  expect(ticket.lines).toHaveLength(1);
  expect(savesItself(ticket)).toBe(false);
});
it("reports a total that differs from the rows without balancing either side", async () => {
  const ticket = await read({ total: 415 });
  expect(ticket).toMatchObject({ total: 415, lines: [{ cents: 315, quantity: 1 }] });
  expect(savesItself(ticket)).toBe(false);
});
it("leaves out an uncertain store and an uncertain, malformed or future day", async () => {
  const ticket = await read({ uncertainFields: ["chain", "day", "day"] });
  expect(ticket).toMatchObject({ day: "", total: 315 });
  expect(ticket.chain).toBeUndefined();
  for (const day of ["2026-02-30", "15/12/2026", "2026-12-16"]) {
    expect(await read({ day })).toMatchObject({ day: "", chain: "SPAR" });
  }
});
it.each<[string, Partial<Row>]>([
  ["a count without a printed package price", { quantity: 2, netCents: 630 }],
  ["a package price returned as the row amount", { quantity: 2, unitCents: 300, netCents: 300 }],
  ["a row amount returned as the package price", { quantity: 2, unitCents: 630, netCents: 630 }],
  ["a missed count", { unitCents: 315, netCents: 630 }],
  ["a multipack size returned as the count", { name: "Cola 6x33cl", quantity: 6, unitCents: 60, netCents: 360 }],
  ["a row that cannot be divided", { quantity: 3, unitCents: 33, netCents: 100 }],
  ["a discounted row above its normal price", { quantity: 2, unitCents: 200, netCents: 630, discounted: true }],
  ["loose goods without a count", { quantity: null }],
  ["loose goods returned as a package", { name: "Tomaten 0,532 kg" }],
  ["a price per kilo", { name: "Appels 1,99/kg" }],
  ["an impossible count", { quantity: 0 }],
])("asks to check the package price for %s", async (_, row) => {
  const ticket = await read({ total: row.netCents ?? 315, items: [{ ...item, ...row }] });
  expect(ticket.lines[0].warning).toBe("Controleer de prijs per stuk");
  expect(savesItself(ticket)).toBe(false);
});
it("accepts a linked discount on a confirmed package price, but keeps it for review", async () => {
  const ticket = await read({ total: 500, items: [{ ...item, quantity: 2, unitCents: 315, netCents: 500, discounted: true }] });
  expect(ticket).toMatchObject({ hasDiscount: true, lines: [{ cents: 250, quantity: 2, discounted: true }] });
  expect(ticket.lines[0].warning).toBeUndefined();
  expect(savesItself(ticket)).toBe(false);
});
it("reviews a discount elsewhere on the receipt even when the amounts match", async () => {
  const ticket = await read({ hasDiscount: true });
  expect(ticket).toMatchObject({ hasDiscount: true, total: 315, lines: [{ discounted: false }] });
  expect(savesItself(ticket)).toBe(false);
});
it.each<[string, Partial<Row>]>([
  ["Korting", { netCents: -100 }],
  ["Gouda", { netCents: 0 }],
  ["Gouda", { netCents: 0, discounted: true }],
  ["Gouda 1+1 gratis", {}],
  ["Gouda -30%", {}],
  ["RÉDUCTION FROMAGE", {}],
])("recognizes an unmarked discount on %s %o", async (name, row) => {
  const ticket = await read({ items: [item, { ...item, ...row, name }], total: 315 });
  expect(ticket).toMatchObject({ hasDiscount: true, lines: [{ discounted: false }, { discounted: true, warning: "Mogelijke korting" }] });
  expect(ticket.lines[1].cents).toBeGreaterThanOrEqual(0);
  expect(savesItself(ticket)).toBe(false);
});
it.each(["TOTAAL", "Subtotaal", "Te betalen", "A PAYER", "Bancontact", "BTW 6%", "Leeggoed bier", "CHEQUES REPAS"])(
  "never trusts the receipt line %s as a product, even when it equals the total", async name => {
    const ticket = await read({ items: [{ ...item, name }] });
    expect(ticket.lines).toMatchObject([{ name, warning: "Mogelijk geen product" }]);
    expect(savesItself(ticket)).toBe(false);
  });
it.each(["", " \u200b", "5 - 3", "Gouda 5400141234567", "www.example.com", "G".repeat(101)])(
  "flags the unusable product name '%s'", async name => {
    const ticket = await read({ items: [{ ...item, name }] });
    expect(ticket.lines[0].warning).toBe("Moeilijk leesbaar");
    expect(ticket.lines[0].name.length).toBeLessThanOrEqual(100);
  });
it("does not mistake ordinary product names for totals, payments or discounts", async () => {
  const names = ["Colgate Total tandpasta", "Wenskaart", "Cashewnoten", "Bon Maman aardbei", "Melk 1,5%", "Chocolade 70%", "Visagecrème", "7UP 1,5L"];
  const ticket = await read({ total: 315 * names.length, items: names.map(name => ({ ...item, name })) });
  expect(ticket.lines.filter(line => line.warning)).toEqual([]);
  expect(savesItself(ticket)).toBe(true);
});
it("treats a full page of rows as possibly incomplete", async () => {
  const ticket = await read({ total: 31500, items: Array(100).fill(item) });
  expect(ticket).toMatchObject({ truncated: true, total: 31500 });
  expect(savesItself(ticket)).toBe(false);
  await expect(read({ items: Array(101).fill(item) })).rejects.toMatchObject({ status: 502 });
});
it("rejects output outside the agreed format instead of repairing it", async () => {
  for (const data of [{ ...clean, total: 3.15 }, { ...clean, total: "315" },
    { ...clean, uncertainFields: undefined }, { ...clean, note: "extra" }]) {
    reply(data);
    await expect(scan()).rejects.toMatchObject({ status: 502 });
  }
  expect(api).toHaveBeenCalledTimes(4);
});
it("does not choose between conflicting answers or use a refusal, and still settles the cost", async () => {
  reply(clean, { ...clean, total: 999 });
  await expect(scan()).rejects.toMatchObject({ status: 502 });
  api.mockResolvedValueOnce({ ok: true, json: async () => ({ status: "completed", usage: { input_tokens: 2033, output_tokens: 20 },
    output: [{ type: "message", content: [{ type: "refusal", refusal: "private" }] }] }) });
  await expect(scan()).rejects.toMatchObject({ status: 502, message: expect.not.stringContaining("private") });
  expect(api).toHaveBeenCalledTimes(2);
  expect(execute).toHaveBeenCalledTimes(4);
});
it("requires every safety field in the strict output format", async () => {
  await read({});
  const body = JSON.parse(api.mock.calls[0][1].body);
  const { schema } = body.text.format;
  expect(body.max_output_tokens).toBe(8000);
  for (const object of [schema, schema.properties.items.items]) {
    expect(object.additionalProperties).toBe(false);
    expect([...object.required].sort()).toEqual(Object.keys(object.properties).sort());
  }
  expect(schema.required).toEqual(expect.arrayContaining(["uncertainFields", "hasDiscount"]));
  expect(schema.properties.items.items.required).toContain("unitCents");
});
