import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { PgDialect } from "drizzle-orm/pg-core";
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
const clean = { day: "2026-12-15", chain: "SPAR", branch: null, total: 315, uncertainFields: [], hasDiscount: false, adjustments: [], truncated: false, items: [item] };
const address = { format: "SPAR", city: "LICHTERVELDE", street: "STATIESTRAAT 69", postcode: "8810" };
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
  return !!ticket.chain && ticket.day === "2026-12-15" && !ticket.hasDiscount && !ticket.adjustments?.length && !ticket.truncated && ticket.lines.length > 0 &&
    ticket.lines.every(line => line.name && line.cents && !line.warning && !line.discounted && !line.rechecked && !line.variableWeight) &&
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
it("keeps basket discounts and deposits out of product prices and never guesses a balancing amount", async () => {
  const adjustments = [{ kind: "discount", cents: 100 }, { kind: "deposit", cents: 25 }, { kind: "return", cents: 10 }];
  const ticket = await read({ total: 230, adjustments });
  expect(ticket).toMatchObject({ adjustments, hasDiscount: true, total: 230, lines: [{ cents: 315, discounted: false }] });
  expect(savesItself(ticket)).toBe(false);
  const uncertain = await read({ total: 330, adjustments: [{ kind: "deposit", cents: null }] });
  expect(uncertain.adjustments?.[0].cents).toBeNull();
  expect(api).toHaveBeenCalledTimes(2);
  await expect(read({ adjustments: [{ kind: "return", cents: -100 }] })).rejects.toMatchObject({ status: 502 });
});
it("keeps all eight butcher and deli portions selected without treating them as unit prices", async () => {
  const items = ["RUMSTEAK (RUND)", "Fijnkost salami V 2,9kg", "Kipfilet 1,4kg V 1,4kg",
    "Abdijkaas 29% V.G. V 2,1kg"].flatMap((name, i) => [
      { ...item, name, netCents: 320 + i }, { ...item, name, netCents: 410 + i },
    ]);
  const ticket = await read({ items, total: items.reduce((sum, i) => sum + i.netCents, 0) });
  expect(ticket.lines.map(line => line.cents)).toEqual(items.map(i => i.netCents));
  expect(ticket.lines.every(line => line.variableWeight && line.quantity === 1 && !line.warning)).toBe(true);
  expect(savesItself(ticket)).toBe(false);
  expect(api).toHaveBeenCalledOnce();
});
it("accepts a measured loose purchase with a row amount and still flags an unclear reading", async () => {
  const weighed = { ...item, name: "Appels 0,532 kg", quantity: null };
  const ticket = await read({ items: [weighed, { ...weighed, uncertain: true }], total: 630 });
  expect(ticket.lines[0]).toMatchObject({ variableWeight: true, cents: 315, quantity: 1 });
  expect(ticket.lines[0].warning).toBeUndefined();
  expect(ticket.lines[1].warning).toBe("Moeilijk leesbaar");
  expect(savesItself(ticket)).toBe(false);
});
it.each(["Steak 200g", "Biefstuk 2x100 g", "Steak sauce", "Salami 250 g", "Abdijkaas 2,1kg",
  "Kipfilet 0,2kg V 1,4kg", "Chocolade V 1,4kg"])(
  "does not infer variable weight from an ordinary pack or a marker alone: %s", async name => {
    const ticket = await read({ items: [{ ...item, name }, { ...item, name, netCents: 325 }], total: 640 });
    expect(ticket.lines.every(line => !line.variableWeight && !!line.warning)).toBe(true);
  });
it("does not suppress conflicts or unclear readings for cuts with a unit price or missing evidence", async () => {
  const cut = { ...item, name: "Biefstuk" };
  for (const patch of [{ unitCents: 325 }, { uncertain: true }, { quantity: 2 }]) {
    const ticket = await read({ items: [cut, { ...cut, netCents: 325, ...patch }], total: 640, truncated: true });
    expect(ticket.lines.some(line => line.variableWeight)).toBe(false);
    expect(ticket.lines[1].warning).toBeTruthy();
  }
});
it("preserves repeated products but flags conflicting ordinary prices for the same pack", async () => {
  const first = { ...item, name: "Gouda 500g" };
  const second = { ...item, name: "GOUDA 0,5 kg", netCents: 320 };
  const result = await read({ items: [first, second, { ...item, name: "Gouda 250 g" }], total: 950 });
  expect(result.lines.map(line => !!line.warning)).toEqual([true, true, false]);
  expect(savesItself(result)).toBe(false);
  const repeat = await read({ items: [first, first], total: 630 });
  expect(repeat.lines).toHaveLength(2);
  expect(savesItself(repeat)).toBe(true);
});
it("resolves a printed branch in the existing scan and returns only its directory key", async () => {
  const ticket = await read({ branch: address });
  expect(ticket.branchId).toBe("spar-lichtervelde");
  expect(ticket.branchUnclear).toBeUndefined();
  expect(JSON.stringify(ticket)).not.toMatch(/STATIESTRAAT|8810/);
  expect(api).toHaveBeenCalledOnce();
  expect(execute).toHaveBeenCalledTimes(2);
});
it("recognises Proxy Delhaize without confusing a different Delhaize format", async () => {
  const branch = { format: "Proxy Delhaize", city: "Gent", street: "Sint-Margrietstraat 31 A", postcode: "9000" };
  const ticket = await read({ chain: "Delhaize", branch });
  expect(ticket.branchId).toBe("Delhaize:be-10040221");
  const conflicting = await read({ chain: "Delhaize", branch: { ...branch, format: "AD Delhaize" } });
  expect(conflicting.branchId).toBeUndefined();
  expect(conflicting.branchUnclear).toBe(true);
});
it.each([
  { uncertainFields: ["chain"] }, { uncertainFields: ["branch"] },
  { branch: { ...address, city: "Aalter" } }, { branch: { ...address, street: "private address" } },
])("requires branch review without returning uncertain or unmatched text %o", async override => {
  const ticket = await read({ branch: address, ...override });
  expect(ticket.branchId).toBeUndefined();
  expect(ticket.branchUnclear).toBe(true);
  expect(JSON.stringify(ticket)).not.toMatch(/STATIESTRAAT|8810|private address|Aalter/);
});
const gits = { city: "Gits", postcode: "8830", street: "Stationsstraat 12", format: "Proxy" };
it.each(["Proxy", "Delhaize", "Proxy Delhaize"])("recognises Gits printed as %s on a single scan", async format => {
  const ticket = await read({ chain: "Delhaize", branch: { ...gits, format } });
  expect(ticket.branchId).toBe("Delhaize:be-10043547");
  expect(JSON.stringify(ticket)).not.toMatch(/Stationsstraat|8830/);
  expect(api).toHaveBeenCalledOnce();
});
it("offers only a hint for partial or uncertain location data", async () => {
  for (const fields of [{ branch: { ...gits, street: null } }, { branch: gits, uncertainFields: ["branch"] }]) {
    const ticket = await read({ chain: "Delhaize", ...fields });
    expect(ticket).toMatchObject({ branchHint: "Delhaize:be-10043547", branchUnclear: true });
    expect(ticket.branchId).toBeUndefined();
    expect(JSON.stringify(ticket)).not.toMatch(/Stationsstraat|8830/);
  }
});

const rejectedResponse = (status: number, error: object) => ({
  ok: false, status, json: async () => ({ error: { message: "private", ...error } }),
});
it.each([
  [429, { type: "insufficient_quota", code: "credit_balance_exhausted" }, 424],
  [429, { code: "insufficient_quota" }, 424],
  [429, { code: "rate_limit_exceeded" }, 429],
  [401, { type: "invalid_request_error" }, 502],
  [400, { type: "invalid_request_error" }, 502],
] as const)("releases only the rejected call's reservation for %i %o", async (status, error, expected) => {
  const log = vi.spyOn(console, "warn").mockImplementation(() => {});
  api.mockResolvedValueOnce(rejectedResponse(status, error));
  await expect(scan()).rejects.toMatchObject({ status: expected, message: expect.not.stringContaining("private") });
  expect(api).toHaveBeenCalledOnce();
  expect(execute).toHaveBeenCalledTimes(2);
  const release = new PgDialect().sqlToQuery(execute.mock.calls[1][0]);
  expect(release.sql).toContain("used_micro_usd = used_micro_usd +");
  expect(release.params).toEqual([-60000, "2026-12-01"]);
  expect(JSON.stringify(log.mock.calls)).not.toContain("private");
  log.mockRestore();
});
it("keeps all uncertain charges and never uses provider output as a refund instruction", async () => {
  api.mockResolvedValueOnce(rejectedResponse(500, { type: "invalid_request_error" }))
    .mockResolvedValueOnce({ ok: false, status: 429, json: async () => { throw new Error("not JSON"); } })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ usage: "rejected" }) })
    .mockRejectedValueOnce(new Error("network"));
  for (const status of [502, 429, 502, 502]) await expect(scan()).rejects.toMatchObject({ status });
  expect(execute).toHaveBeenCalledTimes(4);
});
it("releases a refused verification but preserves the first read and its charge", async () => {
  reply({ ...clean, total: 305 });
  api.mockResolvedValueOnce(rejectedResponse(429, { code: "credit_balance_exhausted" }));
  expect(await scan()).toMatchObject({ total: 305, lines: [{ cents: 315 }] });
  expect(api).toHaveBeenCalledTimes(2);
  const params = execute.mock.calls.map(([q]) => new PgDialect().sqlToQuery(q).params[0]);
  expect(params).toEqual([60000, -48662, 60000, -60000]);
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
  reply({ ...clean, total: 415 });
  api.mockRejectedValueOnce(new Error("network"));
  const ticket = await scan() as unknown as Ticket;
  expect(ticket).toMatchObject({ total: 415, lines: [{ cents: 315, quantity: 1 }] });
  expect(api).toHaveBeenCalledTimes(2);
  expect(savesItself(ticket)).toBe(false);
});
it("rechecks the same crop independently, including repeated lines, quantities and a linked discount", async () => {
  const steak = { ...item, name: "Rumsteak", netCents: 1266 };
  reply({ ...clean, branch: address, day: null, hasDiscount: true, total: 3178, items: [
    steak, { ...steak, netCents: 918 }, { ...item, quantity: 2, unitCents: 315, netCents: 630 },
    { ...item, name: "Aardappelen", netCents: 374, discounted: true },
  ] });
  reply({ day: "2026-12-02", total: 3178, amounts: [1256, 918, 630, 374], truncated: false });
  const result = await scan() as unknown as Ticket;
  expect(result).toMatchObject({ branchId: "spar-lichtervelde", day: "2026-12-02", total: 3178, hasDiscount: true, lines: [
    { name: "Rumsteak", cents: 1256, rechecked: true }, { name: "Rumsteak", cents: 918 },
    { quantity: 2, cents: 315 }, { discounted: true, cents: 374 },
  ] });
  expect(api).toHaveBeenCalledTimes(2);
  expect(execute).toHaveBeenCalledTimes(4);
  expect(getUserFamilyMembership).toHaveBeenCalledTimes(2);
  const body = JSON.parse(api.mock.calls[1][1].body);
  expect(body).toMatchObject({ store: false, model: "gpt-6.1-terra",
    input: [{ content: [{ image_url: "data:image/jpeg;base64," + jpeg }] }],
    text: { format: { strict: true, name: "receipt_amounts" } } });
  expect(JSON.stringify(body)).not.toMatch(/1266|3178|Rumsteak|STATIESTRAAT|8810/);
});
it("requires confirmation even when a re-read balances an otherwise clean ticket", async () => {
  reply({ ...clean, total: 305 });
  reply({ day: clean.day, total: 305, amounts: [305], truncated: false });
  const ticket = await scan() as unknown as Ticket;
  expect(ticket.lines[0]).toMatchObject({ cents: 305, rechecked: true });
  expect(savesItself(ticket)).toBe(false);
});
it.each([
  { day: "2026-12-14" }, { total: 630 }, { truncated: true }, { amounts: [620] },
  { amounts: [300, 320] }, { amounts: [315, null] }, { amounts: [315, 315] },
  { amounts: [315, 299] }, { amounts: [315, 305], unknown: true },
])("retains the first draft for a conflicting or unusable verification %o", async override => {
  reply({ ...clean, total: 620, items: [item, item] });
  reply({ day: clean.day, total: 620, amounts: [315, 305], truncated: false, ...override });
  const ticket = await scan() as unknown as Ticket;
  expect(ticket.lines.map(line => line.cents)).toEqual([315, 315]);
  expect(ticket.lines.some(line => line.rechecked)).toBe(false);
  expect(api).toHaveBeenCalledTimes(2);
});
it("keeps a confirmed unit price even if another row total would balance", async () => {
  reply({ ...clean, total: 625, items: [{ ...item, quantity: 2, unitCents: 315, netCents: 630 }] });
  reply({ day: clean.day, total: 625, amounts: [625], truncated: false });
  expect(await scan()).toMatchObject({ lines: [{ quantity: 2, cents: 315 }] });
});
it("returns the original mismatch if the budget cannot cover a second scan", async () => {
  execute.mockResolvedValueOnce({ rows: [{ month: "2026-12-01" }] })
    .mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [] });
  expect(await read({ total: 305 })).toMatchObject({ total: 305, lines: [{ cents: 315 }] });
  expect(execute).toHaveBeenCalledTimes(3);
  expect(api).toHaveBeenCalledOnce();
});
it("does not re-send a crop after the shopper loses access", async () => {
  vi.mocked(getUserFamilyMembership).mockResolvedValueOnce({} as Awaited<ReturnType<typeof getUserFamilyMembership>>)
    .mockRejectedValueOnce(new HttpError(403, "removed"));
  await expect(read({ total: 305 })).rejects.toMatchObject({ status: 403 });
  expect(api).toHaveBeenCalledOnce();
});
it("skips verification for balanced, empty, incomplete and missing-total drafts", async () => {
  for (const data of [{}, { items: [] }, { total: 100, truncated: true }, { total: null }]) await read(data);
  expect(api).toHaveBeenCalledTimes(4);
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
  ["an impossible count", { quantity: 0 }],
])("asks to check the package price for %s", async (_, row) => {
  const ticket = await read({ total: row.netCents ?? 315, items: [{ ...item, ...row }] });
  expect(ticket.lines[0].warning).toBe("Controleer de prijs per stuk");
  expect(savesItself(ticket)).toBe(false);
});
it.each(["Tomaten 0,532 kg", "Appels 1,99/kg"])("keeps a weight returned as a package under review: %s", async name => {
  const ticket = await read({ items: [{ ...item, name }] });
  expect(ticket.lines[0]).toMatchObject({ warning: "Controleer het regelbedrag", variableWeight: true });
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
  for (const object of [schema, schema.properties.items.items, schema.properties.branch.anyOf[0], schema.properties.adjustments.items]) {
    expect(object.additionalProperties).toBe(false);
    expect([...object.required].sort()).toEqual(Object.keys(object.properties).sort());
  }
  expect(schema.required).toEqual(expect.arrayContaining(["uncertainFields", "hasDiscount", "branch"]));
  expect(schema.properties.items.items.required).toContain("unitCents");
});
