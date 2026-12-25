import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ReceiptImport } from "@/components/receipt-import";
import type { Ticket } from "@shared/receipt";
import type { Retailer } from "@shared/retailers";
import type { GroceryItem } from "@shared/schema";
import { apiRequest } from "@/lib/queryClient";
import { defaultShopping } from "@/lib/shopping-lists";
import { brusselsDate } from "@shared/product";

vi.mock("@/lib/queryClient", () => ({ apiRequest: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

function openTicket(aiReceipts = true, items: GroceryItem[] = [], storeKeys?: string[], options: {
  preferred?: string; favorites?: Retailer[]; onAddBranch?: (id: string) => Promise<void>;
} = {}) {
  const close = vi.fn();
  const onAction = vi.fn().mockResolvedValue(undefined);
  const retry = vi.fn();
  const revoke = vi.fn();
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL = () => "blob:local-ticket";
    static revokeObjectURL = revoke;
  });
  const file = new File(["private"], "receipt.png", { type: "image/png" });
  const view = (products: GroceryItem[], keys = storeKeys, favorites = options.favorites) => <ReceiptImport file={file} items={products}
    familyId="demo" shopping={{ ...defaultShopping, aiReceipts, storeKeys: keys, favoriteStores: favorites ?? ["ALDI", "SPAR"], sparStore: "spar-aalter" }}
    preferred={options.preferred ?? ""} onAddBranch={options.onAddBranch} onAction={onAction} onRetry={retry} onClose={close} online />;
  const result = render(view(items));
  return { ...result, onAction, retry, revoke, update: (next: GroceryItem[]) => result.rerender(view(next)),
    refreshStores: (keys: string[], favorites: Retailer[]) => result.rerender(view(items, keys, favorites)) };
}

async function startScan(ticket: Ticket, failure?: unknown) {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage: vi.fn() } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/jpeg;base64,crop");
  if (failure) vi.mocked(apiRequest).mockRejectedValueOnce(failure);
  else vi.mocked(apiRequest).mockResolvedValueOnce({ json: async () => ticket } as Response);
  const image = await screen.findByAltText("Gekozen kasticket");
  Object.defineProperties(image, { naturalWidth: { value: 800 }, naturalHeight: { value: 1200 } });
  fireEvent.click(screen.getByRole("button", { name: /Met OpenAI Terra/ }));
}

it("only submits the chosen top portion to Terra on explicit consent and saves a unit price after review", async () => {
  const drawImage = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/jpeg;base64,crop");
  vi.mocked(apiRequest).mockResolvedValueOnce({ json: async () => ({
    day: "2025-01-19", chain: "ALDI", total: 630, lines: [{ name: "Gouda", cents: 315, quantity: 2 }],
  }) } as Response);
  const { onAction } = openTicket(true);
  const image = await screen.findByAltText("Gekozen kasticket");
  Object.defineProperties(image, { naturalWidth: { value: 800 }, naturalHeight: { value: 1200 } });
  fireEvent.change(screen.getByRole("slider"), { target: { value: "75" } });
  expect(apiRequest).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: /Met OpenAI Terra/ }));
  expect(await screen.findByLabelText("Prijs 1 in euro")).toHaveValue("3,15");
  expect(screen.queryByText(/Ticketbedrag/)).toBeNull();
  expect(drawImage).toHaveBeenCalledWith(image, 0, 0, 800, 900, 0, 0, 800, 900);
  expect(apiRequest).toHaveBeenCalledWith("POST", "/api/shopping/demo/receipt-scan", { jpeg: "crop" }, expect.anything());
  expect(onAction).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Kasticket bewaren" }));
  await screen.findByText("Opgeslagen");
  expect(onAction).toHaveBeenCalledWith(expect.objectContaining({ lines: [
    { name: "Gouda", cents: 315, quantity: 2, matchId: null, barcode: null, discounted: false },
  ] }));
});

const sample: Ticket = { chain: "ALDI", day: "2025-01-19", hasDiscount: false, truncated: false,
  lines: [{ name: "Melk", cents: 109 }] };

const sparTicket = (): Ticket => ({ ...sample, chain: "SPAR", branchId: "spar-lichtervelde", day: brusselsDate(), total: 109 });

it("only links a suggested package after the shopper accepts it", async () => {
  const item = { id: 21, name: "Volle melk", completed: false, quantity: "1" } as GroceryItem;
  const { onAction } = openTicket(true, [item]);
  await startScan({ ...sample, day: brusselsDate(), total: 109, lines: [{ name: "MELK VOLLE 1L", cents: 109 }] });
  const suggest = await screen.findByRole("button", { name: "Koppel aan Volle melk" });
  expect(onAction).not.toHaveBeenCalled();
  expect(screen.getByLabelText("Koppel regel 1")).toHaveValue("");
  fireEvent.click(suggest);
  expect(screen.getByLabelText("Koppel regel 1")).toHaveValue("21");
  expect(onAction).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Kasticket bewaren" }));
  await waitFor(() => expect(onAction).toHaveBeenCalledWith(expect.objectContaining({
    lines: [expect.objectContaining({ matchId: 21, expectedItem: expect.objectContaining({ name: "Volle melk" }) })],
  })));
});

it("saves a verified favourite branch even with multiple locations of that chain", async () => {
  const { onAction } = openTicket(true, [], ["spar-aalter", "spar-lichtervelde"]);
  await startScan(sparTicket());
  await screen.findByText("Opgeslagen");
  expect(onAction).toHaveBeenCalledOnce();
  expect(onAction.mock.calls[0][0]).toMatchObject({ store: "spar-lichtervelde" });
  expect(onAction.mock.calls[0][0]).not.toHaveProperty("branchId");
});

it.each<Partial<Ticket>>([
  { branchId: undefined }, { branchId: "spar-unknown" }, { branchId: "spar-aalter" },
  { branchUnclear: true }, { chain: undefined }, { chain: "ALDI" },
])("asks before using even a single favourite with missing or conflicting evidence %o", async override => {
  const { onAction } = openTicket(true, [], ["spar-lichtervelde"]);
  await startScan({ ...sparTicket(), ...override });
  expect(await screen.findByRole("combobox", { name: "Winkel" })).toHaveValue("");
  expect(screen.getByRole("button", { name: "Kasticket bewaren" })).toBeDisabled();
  expect(screen.queryByRole("button", { name: "Toevoegen aan gezinsfavorieten" })).toBeNull();
  expect(onAction).not.toHaveBeenCalled();
});

const gits = "Delhaize:be-10043547";
const proxyTicket: Ticket = { ...sample, chain: "Delhaize", day: brusselsDate(), total: 109 };

it.each([{}, { branchUnclear: true }, { branchUnclear: true, formatHint: "Proxy Delhaize" }])(
  "offers the only matching favourite without silently saving it %o", async evidence => {
    const { onAction } = openTicket(true, [], [gits, "spar-lichtervelde"], { favorites: ["Delhaize", "SPAR"] });
    await startScan({ ...proxyTicket, ...evidence });
    const confirm = await screen.findByRole("button", { name: "Ja, Proxy Delhaize Gits" });
    const store = screen.getByRole("combobox", { name: "Winkel" });
    expect(store).toHaveValue("");
    const save = screen.getByRole("button", { name: "Kasticket bewaren" });
    expect(save).toBeDisabled();
    fireEvent.click(confirm);
    expect(store).toHaveValue(gits);
    expect(onAction).not.toHaveBeenCalled();
    fireEvent.click(save);
    await screen.findByText("Opgeslagen");
    expect(onAction).toHaveBeenCalledWith(expect.objectContaining({ store: gits }));
    expect(apiRequest).toHaveBeenCalledOnce();
  });

it("narrows multiple favourites by a partial address and withdraws a stale suggestion", async () => {
  const { refreshStores, onAction } = openTicket(true, [], [gits, "Delhaize:be-10044899"], { favorites: ["Delhaize"] });
  await startScan({ ...proxyTicket, branchHint: gits, branchUnclear: true });
  await screen.findByRole("button", { name: "Ja, Proxy Delhaize Gits" });
  refreshStores(["Delhaize:be-10044899"], ["Delhaize"]);
  expect(screen.queryByRole("button", { name: /^Ja,/ })).toBeNull();
  expect(onAction).not.toHaveBeenCalled();
});

it.each([{ branchHint: null }, { branchHint: "Delhaize:be-10044899" },
  { formatHint: "AD Delhaize" }, { branchId: "Delhaize:be-10044899" }])(
  "never suggests a favourite against conflicting evidence %o", async evidence => {
    const { onAction } = openTicket(true, [], [gits], { favorites: ["Delhaize"] });
    await startScan({ ...proxyTicket, ...evidence, branchUnclear: true });
    expect(await screen.findByRole("combobox", { name: "Winkel" })).toHaveValue("");
    expect(screen.queryByRole("button", { name: /^Ja,/ })).toBeNull();
    expect(onAction).not.toHaveBeenCalled();
  });

it("requires a fresh choice if the selected store contradicts the address", async () => {
  const { onAction } = openTicket(true, [], ["spar-lichtervelde", "spar-aalter"], { preferred: "spar-aalter" });
  await startScan(sparTicket());
  expect(await screen.findByRole("combobox", { name: "Winkel" })).toHaveValue("");
  expect(onAction).not.toHaveBeenCalled();
});

it("lets admins confirm an unfamiliar branch without saving a receipt until explicitly requested", async () => {
  const onAddBranch = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(undefined);
  const { onAction, refreshStores } = openTicket(true, [], [], { favorites: [], onAddBranch });
  await startScan(sparTicket());
  const add = await screen.findByRole("button", { name: "Toevoegen aan gezinsfavorieten" });
  expect(screen.getByText(/Statiestraat 69/i)).toBeVisible();
  expect(onAddBranch).not.toHaveBeenCalled();
  fireEvent.click(add);
  expect(await screen.findByRole("alert")).toHaveTextContent(/Winkel toevoegen mislukt/);
  expect(screen.getByLabelText("Product 1")).toHaveValue("Melk");
  fireEvent.click(add);
  await waitFor(() => expect(onAddBranch).toHaveBeenCalledTimes(2));
  expect(onAddBranch).toHaveBeenCalledWith("spar-lichtervelde");
  refreshStores(["spar-lichtervelde"], ["SPAR"]);
  await waitFor(() => expect(screen.getByRole("combobox", { name: "Winkel" })).toHaveValue("spar-lichtervelde"));
  expect(onAction).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Kasticket bewaren" }));
  await screen.findByText("Opgeslagen");
  expect(onAction).toHaveBeenCalledWith(expect.objectContaining({ store: "spar-lichtervelde" }));
});

it("offers directory search with zero favourites and an unreadable address", async () => {
  const onAddBranch = vi.fn().mockResolvedValue(undefined);
  const { onAction } = openTicket(true, [], [], { favorites: [], onAddBranch });
  await startScan({ ...sparTicket(), branchId: undefined, branchUnclear: true });
  const search = await screen.findByRole("searchbox", { name: "Winkel zoeken" });
  fireEvent.change(search, { target: { value: "Lichtervelde" } });
  fireEvent.click(screen.getByRole("button", { name: /Toevoegen .*SPAR .*Statiestraat 69/i }));
  await waitFor(() => expect(onAddBranch).toHaveBeenCalledWith("spar-lichtervelde"));
  expect(onAction).not.toHaveBeenCalled();
});

it("asks for the branch before saving a balanced ticket from a chain with two locations", async () => {
  const { onAction } = openTicket(true, [], ["ALDI", "spar-aalter", "spar-lichtervelde"]);
  await startScan({ ...sample, chain: "SPAR", day: brusselsDate(), total: 109 });
  await screen.findByText(/Bij welke SPAR/);
  const store = screen.getByRole("combobox", { name: "Winkel" });
  expect(store).toHaveValue("");
  expect(onAction).not.toHaveBeenCalled();
  fireEvent.change(store, { target: { value: "spar-lichtervelde" } });
  fireEvent.click(screen.getByRole("button", { name: "Kasticket bewaren" }));
  await screen.findByText("Opgeslagen");
  expect(onAction).toHaveBeenCalledWith(expect.objectContaining({ store: "spar-lichtervelde" }));
});

it.each([{ name: "Boter" }, { quantity: "3" }, { barcode: "12345670" }, { unit: "kg" }, null])(
  "requires a new choice after a selected product changes or disappears (%o)", async patch => {
    const item = { id: 11, name: "Volle melk", completed: false, quantity: "1" } as GroceryItem;
    const { update, onAction } = openTicket(true, [item]);
    await startScan({ ...sample, day: brusselsDate(), total: 109 });
    const link = await screen.findByLabelText("Koppel regel 1");
    fireEvent.change(link, { target: { value: "11" } });
    const save = screen.getByRole("button", { name: "Kasticket bewaren" });
    update([{ ...item, notes: "Andere notitie" }]);
    expect(save).toBeEnabled();
    update(patch ? [{ ...item, ...patch }] : []);
    expect(screen.getByRole("alert")).toHaveTextContent("Je lijst is gewijzigd");
    expect(save).toBeDisabled();
    expect(link).toHaveValue("stale");
    fireEvent.click(save);
    expect(onAction).not.toHaveBeenCalled();
    fireEvent.change(link, { target: { value: "" } });
    fireEvent.click(save);
    await screen.findByText("Opgeslagen");
    expect(onAction.mock.calls[0][0].lines[0]).toMatchObject({ skipMatch: true, matchId: null });
  });

it("estimates only checked lines when Terra could not read the total", async () => {
  const { onAction } = openTicket();
  await startScan({ ...sample, lines: [...sample.lines, { name: "Totaal", cents: 109, warning: "Mogelijk geen product" }] });
  const total = await screen.findByLabelText(/Betaald totaal/);
  expect(total).toHaveValue("1,09");
  fireEvent.click(screen.getByLabelText("Regel 2 bewaren"));
  expect(total).toHaveValue("2,18");
  fireEvent.click(screen.getByLabelText("Regel 2 bewaren"));
  fireEvent.click(screen.getByRole("checkbox", { name: /Geen ticketbedrag herkend/ }));
  fireEvent.click(screen.getByRole("button", { name: "Kasticket bewaren" }));
  await screen.findByText("Opgeslagen");
  expect(onAction.mock.calls[0][0].totalCents).toBe(109);
});

it("keeps a pending save bound to its photo and ignores duplicate submissions", async () => {
  const { onAction, retry } = openTicket();
  let finish!: () => void;
  onAction.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve; }));
  await startScan({ ...sample, day: brusselsDate(), total: 109 });
  const save = await screen.findByRole("button", { name: /Bewaren…/ });
  fireEvent.click(screen.getByText("Foto bekijken"));
  expect(screen.getByRole("button", { name: "Uitsnede wijzigen" })).toBeDisabled();
  const another = screen.getByRole("button", { name: "Andere foto" });
  expect(another).toBeDisabled();
  fireEvent.click(another);
  fireEvent.submit(save.closest("form")!);
  expect(retry).not.toHaveBeenCalled();
  expect(onAction).toHaveBeenCalledOnce();
  finish();
  await screen.findByText("Opgeslagen");
});

it.each([
  [{ status: 402 }, /maandbudget/],
  [{ status: 424 }, /OpenAI-tegoed voor kastickets is op/],
  [{ status: 504 }, /duurde te lang/],
  [{ status: 429 }, /Te veel scans/],
  [{ status: 403 }, /niet beschikbaar/],
  [{ status: 503 }, /Scannen met Terra is niet gelukt/],
  [new DOMException("timeout", "TimeoutError"), /duurde te lang/],
  [new TypeError("fetch failed"), /Scannen met Terra is niet gelukt/],
] as const)("warns without retrying or saving after a failed scan (%o)", async (failure, message) => {
  const { onAction } = openTicket();
  await startScan(sample, failure);
  expect(await screen.findByRole("alert")).toHaveTextContent(message);
  expect(screen.getByRole("button", { name: "Zelf invullen" })).toBeEnabled();
  expect(screen.queryByRole("button", { name: /Op dit toestel/ })).toBeNull();
  expect(apiRequest).toHaveBeenCalledOnce();
  expect(onAction).not.toHaveBeenCalled();
});

it("offers manual entry first when credit runs out without making a second request", async () => {
  const { onAction } = openTicket();
  await startScan(sample, { status: 424 });
  await screen.findByRole("alert");
  const manual = screen.getByRole("button", { name: "Zelf invullen" });
  const retry = screen.getByRole("button", { name: "Opnieuw scannen met Terra" });
  expect(manual.compareDocumentPosition(retry) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.click(manual);
  expect(await screen.findByLabelText("Product 1")).toHaveValue("");
  expect(apiRequest).toHaveBeenCalledOnce();
  expect(onAction).not.toHaveBeenCalled();
});

it("keeps the photo after a Terra outage and retries only on request", async () => {
  const { onAction } = openTicket();
  await startScan(sample, { status: 502 });
  expect(await screen.findByRole("alert")).toHaveTextContent(/Scannen met Terra is niet gelukt/);
  expect(apiRequest).toHaveBeenCalledOnce();
  vi.mocked(apiRequest).mockResolvedValueOnce({ json: async () => sample } as Response);
  fireEvent.click(screen.getByRole("button", { name: "Opnieuw scannen met Terra" }));
  const save = await screen.findByRole("button", { name: "Kasticket bewaren" });
  expect(apiRequest).toHaveBeenCalledTimes(2);
  expect(vi.mocked(apiRequest).mock.calls[1][2]).toEqual(vi.mocked(apiRequest).mock.calls[0][2]);
  expect(save).toBeDisabled();
  fireEvent.click(screen.getByRole("checkbox", { name: /Geen ticketbedrag herkend/ }));
  expect(save).toBeEnabled();
  expect(onAction).not.toHaveBeenCalled();
});

it("allows manual entry without a scan when Terra is unavailable for the family", async () => {
  const { onAction } = openTicket(false);
  expect(await screen.findByRole("alert")).toHaveTextContent(/niet beschikbaar voor je gezin/);
  fireEvent.click(screen.getByRole("button", { name: "Zelf invullen" }));
  expect(await screen.findByLabelText("Product 1")).toHaveValue("");
  expect(apiRequest).not.toHaveBeenCalled();
  expect(onAction).not.toHaveBeenCalled();
});

it("keeps doubtful lines unchecked and the corrections intact when a save must be retried", async () => {
  const { onAction, unmount, revoke } = openTicket();
  onAction.mockRejectedValueOnce(new Error("network"));
  await startScan({
    chain: "ALDI", day: "2025-01-19", hasDiscount: false, truncated: false, total: 630,
    lines: [{ name: "Melk", cents: 109 }, { name: "Onzeker", cents: 202, warning: "Moeilijk leesbaar" }],
  });
  expect(await screen.findByText(/Ticketbedrag/)).toBeVisible();
  expect(screen.getByLabelText("Regel 2 bewaren")).not.toBeChecked();
  const confirm = screen.getByRole("checkbox", { name: /geselecteerde prijzen gecontroleerd/ });
  expect(screen.getByRole("button", { name: "Kasticket bewaren" })).toBeDisabled();
  fireEvent.click(confirm);
  fireEvent.change(screen.getByLabelText("Prijs 1 in euro"), { target: { value: "1,29" } });
  expect(confirm).not.toBeChecked();
  expect(screen.getByRole("button", { name: "Kasticket bewaren" })).toBeDisabled();
  fireEvent.click(confirm);
  expect(onAction).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Kasticket bewaren" }));
  expect(await screen.findByText(/Opslaan mislukt/)).toBeVisible();
  expect(screen.getByLabelText("Prijs 1 in euro")).toHaveValue("1,29");
  fireEvent.click(screen.getByRole("button", { name: "Kasticket bewaren" }));
  await screen.findByText("Opgeslagen");
  expect(onAction).toHaveBeenLastCalledWith({
    action: "recordReceipt", day: "2025-01-19", store: "ALDI", totalCents: 630, listId: null,
    lines: [{ name: "Melk", cents: 129, quantity: 1, matchId: null, barcode: null, discounted: false }],
  });
  unmount();
  expect(revoke).toHaveBeenCalledWith("blob:local-ticket");
});

it("reconciles an edited quantity but records only the unit price", async () => {
  const { onAction } = openTicket();
  await startScan({
    chain: "ALDI", day: "2025-01-19", hasDiscount: false, truncated: false, total: 630,
    lines: [{ name: "Gouda", cents: 315, quantity: 1 }],
  });
  const input = await screen.findByLabelText("Aantal 1");
  const save = screen.getByRole("button", { name: "Kasticket bewaren" });
  expect(save).toBeDisabled();
  fireEvent.change(input, { target: { value: "0" } });
  fireEvent.click(screen.getByRole("checkbox", { name: /geselecteerde prijzen gecontroleerd/ }));
  expect(save).toBeDisabled();
  fireEvent.change(input, { target: { value: "2" } });
  expect(screen.queryByText(/Ticketbedrag/)).toBeNull();
  expect(save).toBeEnabled();
  fireEvent.click(save);
  await screen.findByText("Opgeslagen");
  expect(onAction).toHaveBeenCalledWith(expect.objectContaining({
    lines: [{ name: "Gouda", cents: 315, quantity: 2, matchId: null, barcode: null, discounted: false }],
  }));
});

it("shows a proposed correction and asks for confirmation before saving a balanced ticket", async () => {
  const { onAction } = openTicket();
  await startScan({ ...sample, day: brusselsDate(), total: 1256,
    lines: [{ name: "Rumsteak", cents: 1256, rechecked: true }] });
  expect(await screen.findByText(/Terra las bij de tweede scan/)).toBeVisible();
  expect(screen.getByLabelText("Prijs 1 in euro")).toHaveValue("12,56");
  const save = screen.getByRole("button", { name: "Kasticket bewaren" });
  expect(save).toBeDisabled();
  expect(onAction).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("checkbox", { name: /Controleer de nieuwe prijs op regel 1/ }));
  fireEvent.click(save);
  await screen.findByText("Opgeslagen");
  expect(onAction).toHaveBeenCalledWith(expect.objectContaining({ totalCents: 1256,
    lines: [{ name: "Rumsteak", cents: 1256, quantity: 1, matchId: null, barcode: null, discounted: false }] }));
});

it("requires a deliberate separate purchase and keeps its confirmation on a network retry", async () => {
  const { onAction } = openTicket();
  onAction.mockRejectedValueOnce({ duplicateReceipt: true, receiptConflict: { exact: false, count: 1 } })
    .mockRejectedValueOnce(new Error("network"));
  await startScan({
    chain: "ALDI", day: brusselsDate(), hasDiscount: false, truncated: false, total: 315,
    lines: [{ name: "Gouda", cents: 315 }],
  });
  await screen.findByRole("heading", { name: "Mogelijk dubbel kasticket" });
  expect(onAction).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: "Dit is een andere aankoop" }));
  expect(screen.getByLabelText("Product 1")).toHaveValue("Gouda");
  expect(onAction).toHaveBeenCalledOnce();
  const save = screen.getByRole("button", { name: "Als aparte aankoop bewaren" });
  fireEvent.click(save);
  await screen.findByText(/Opslaan mislukt/);
  fireEvent.click(save);
  await screen.findByText("Opgeslagen");
  expect(onAction.mock.calls[0][0]).not.toHaveProperty("confirmedReceiptCount");
  expect(onAction.mock.calls[1][0]).toMatchObject({ confirmedReceiptCount: 1 });
  expect(onAction.mock.calls[2][0]).toEqual(onAction.mock.calls[1][0]);
});

it("offers a new photo or manual entry after recognition fails without saving", async () => {
  const { onAction, retry } = openTicket();
  await startScan({ ...sample, lines: [] });
  expect(await screen.findByRole("alert")).toHaveTextContent("Geen producten herkend");
  fireEvent.click(await screen.findByRole("button", { name: "Andere foto" }));
  expect(retry).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: "Zelf invullen" }));
  await waitFor(() => expect(screen.getByLabelText("Product 1")).toHaveValue(""));
  expect(screen.getByRole("button", { name: "Kasticket bewaren" })).toBeDisabled();
  expect(onAction).not.toHaveBeenCalled();
});

it("keeps the original line numbers, signed adjustments and hidden prices when checking a long ticket", async () => {
  const { onAction } = openTicket();
  await startScan({ ...sample, day: brusselsDate(), total: 565, hasDiscount: true,
    adjustments: [{ kind: "discount", cents: 100 }, { kind: "deposit", cents: 25 }, { kind: "return", cents: 10 }],
    lines: [{ name: "Melk", cents: 100 }, { name: "Witloof", cents: 200, warning: "Moeilijk leesbaar" },
      { name: "Thee", cents: 150, discounted: true }, { name: "Peren", cents: 200 }] });
  await screen.findByText("2 producten te controleren");
  expect(screen.queryByText("Peren")).toBeNull();
  expect(screen.getByLabelText("Regel 2 bewaren")).not.toBeChecked();
  fireEvent.click(screen.getByLabelText("Regel 2 bewaren"));
  fireEvent.change(screen.getByLabelText("Product 2"), { target: { value: "Witloof 500 g" } });
  expect(screen.getByLabelText("Product 2")).toHaveValue("Witloof 500 g");
  fireEvent.click(screen.getByText("Alle 4 producten tonen"));
  expect(screen.getByText("Peren")).toBeVisible();
  const save = screen.getByRole("button", { name: "Kasticket bewaren" });
  expect(save).toBeDisabled();
  fireEvent.click(screen.getByLabelText(/Controleer de aparte bedragen/));
  fireEvent.click(save);
  await screen.findByText("Opgeslagen");
  expect(onAction.mock.calls[0][0]).toMatchObject({ totalCents: 565, lines: [
    { name: "Melk", cents: 100 }, { name: "Witloof 500 g", cents: 200 },
    { name: "Thee", cents: 150, discounted: true }, { name: "Peren", cents: 200 },
  ] });
});

it("includes weighed portions in spending without eight manual selections or an automatic save", async () => {
  const { onAction } = openTicket();
  const portions = Array.from({ length: 8 }, (_, i) => ({ name: "Biefstuk", cents: 200 + i, variableWeight: true }));
  await startScan({ ...sample, day: brusselsDate(), total: 1628, lines: portions });
  await screen.findByText("8 gewogen producten");
  expect(onAction).not.toHaveBeenCalled();
  expect(screen.queryByText(/te controleren/)).toBeNull();
  fireEvent.click(screen.getByText("Kasticket bewaren"));
  await screen.findByText("Opgeslagen");
  expect(onAction.mock.calls[0][0]).toMatchObject({ totalCents: 1628, lines: portions });
});
it("shows the weighed lines when amounts disagree and lets the shopper correct the row total", async () => {
  const { onAction } = openTicket();
  await startScan({ ...sample, total: 1490, hasDiscount: true, lines: [
    { name: "RUMSTEAK", variableWeight: true, cents: 710 }, { name: "RUMSTEAK", variableWeight: true, cents: 500 },
    { name: "Kaas", cents: 200, discounted: true }, { name: "Melk", cents: 90 },
  ] });
  const save = await screen.findByRole("button", { name: "Kasticket bewaren" });
  expect(save).toBeDisabled();
  expect(screen.getByText(/Verschil van.*0,10/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: /RUMSTEAK.*7,10/ }));
  expect(screen.queryByLabelText("Aantal 1")).toBeNull();
  fireEvent.change(screen.getByLabelText("Prijs 1 in euro"), { target: { value: "7,00" } });
  expect(save).toBeEnabled();
  fireEvent.click(save);
  await screen.findByText("Opgeslagen");
  expect(onAction.mock.calls[0][0].lines[0]).toMatchObject({ quantity: 1, cents: 700, variableWeight: true });
});
it("omits weighed totals from a prices-only import", async () => {
  const { onAction } = openTicket();
  await startScan({ ...sample, total: 415, lines: [
    { name: "Biefstuk", cents: 315, variableWeight: true }, { name: "Melk", cents: 100 },
  ] });
  fireEvent.click(await screen.findByLabelText("Alleen prijzen bewaren"));
  expect(screen.getByLabelText("Regel 1 bewaren")).toBeDisabled();
  fireEvent.click(screen.getByText("1 prijs bewaren"));
  await screen.findByText("Opgeslagen");
  expect(onAction.mock.calls[0][0].lines).toEqual([expect.objectContaining({ name: "Melk", cents: 100 })]);
});
it("never resubmits a recovered scan automatically or sends the photo again", async () => {
  const onAction = vi.fn();
  const onClose = vi.fn();
  const resume = { ticket: sparTicket(), storeId: "spar-lichtervelde", pricesOnly: false, links: {}, day: brusselsDate(),
    lines: [{ name: "Melk", amount: "1,09", quantity: "1", barcode: "", selected: true, discounted: false }] };
  render(<ReceiptImport resume={resume} draftKey="local-draft" familyId="demo" preferred=""
    shopping={{ ...defaultShopping, aiReceipts: true, favoriteStores: ["SPAR"], sparStore: "spar-lichtervelde" }}
    onAction={onAction} onRetry={vi.fn()} onClose={onClose} online />);
  expect(await screen.findByLabelText("Product 1")).toHaveValue("Melk");
  expect(onAction).not.toHaveBeenCalled();
  expect(apiRequest).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Concept wissen"));
  expect(localStorage.getItem("local-draft")).toBeTruthy();
  fireEvent.click(screen.getByText("Ja, concept wissen"));
  expect(localStorage.getItem("local-draft")).toBeNull();
  expect(onClose).toHaveBeenCalledOnce();
});

it("does not compare every list item again for each typed character", async () => {
  const read = vi.fn();
  const items = Array.from({ length: 30 }, (_, id) => ({ id: id + 1, completed: false, quantity: "1",
    get name() { read(); return "Product " + id; } }) as GroceryItem);
  openTicket(true, items);
  await startScan({ ...sample, day: brusselsDate(), lines: Array.from({ length: 3 }, (_, i) => ({ name: "Onbekend " + i, cents: 109 })) });
  const input = await screen.findByLabelText("Product 1");
  read.mockClear();
  fireEvent.change(input, { target: { value: "Onbekend 0a" } });
  expect(input).toHaveValue("Onbekend 0a");
  // Only the options of the three item pickers still read each name.
  expect(read).toHaveBeenCalledTimes(3 * items.length);
});
