import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ReceiptImport } from "@/components/receipt-import";
import type { Ticket } from "@shared/receipt";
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

function openTicket(aiReceipts = true) {
  const close = vi.fn();
  const onAction = vi.fn().mockResolvedValue(undefined);
  const retry = vi.fn();
  const revoke = vi.fn();
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL = () => "blob:local-ticket";
    static revokeObjectURL = revoke;
  });
  const result = render(<ReceiptImport file={new File(["private"], "receipt.png", { type: "image/png" })}
    familyId="demo" shopping={{ ...defaultShopping, aiReceipts, favoriteStores: ["ALDI", "SPAR"], sparStore: "spar-aalter" }}
    preferred="" onAction={onAction} onRetry={retry} onClose={close} online />);
  return { ...result, onAction, retry, revoke };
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

it.each([
  [{ status: 402 }, /maandbudget/],
  [{ status: 429 }, /Te veel scans/],
  [{ status: 403 }, /niet beschikbaar/],
  [{ status: 503 }, /Scannen met Terra is niet gelukt/],
  [new DOMException("timeout", "TimeoutError"), /Scannen met Terra is niet gelukt/],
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
