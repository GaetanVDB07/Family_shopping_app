import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ReceiptImport } from "@/components/receipt-import";
import { readTicket } from "@/lib/ticket-reader";
import { defaultShopping } from "@/lib/shopping-lists";

vi.mock("@/lib/ticket-reader", () => ({ readTicket: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function openTicket() {
  const close = vi.fn();
  const onAction = vi.fn().mockResolvedValue(undefined);
  const retry = vi.fn();
  const revoke = vi.fn();
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL = () => "blob:local-ticket";
    static revokeObjectURL = revoke;
  });
  const result = render(<ReceiptImport file={new File(["private"], "receipt.png", { type: "image/png" })}
    shopping={{ ...defaultShopping, favoriteStores: ["ALDI", "SPAR"], sparStore: "spar-aalter" }}
    preferred="" onAction={onAction} onRetry={retry} onClose={close} online />);
  return { ...result, onAction, retry, revoke };
}

it("keeps doubtful lines unchecked and the corrections intact when a save must be retried", async () => {
  vi.mocked(readTicket).mockResolvedValueOnce({
    chain: "ALDI", day: "2025-01-19", hasDiscount: false, truncated: false, total: 630,
    lines: [{ name: "Melk", cents: 109 }, { name: "Onzeker", cents: 202, warning: "Moeilijk leesbaar" }],
  });
  const { onAction, unmount, revoke } = openTicket();
  onAction.mockRejectedValueOnce(new Error("network"));
  expect(await screen.findByText(/Ticketbedrag/)).toBeVisible();
  expect(screen.getByLabelText("Regel 2 bewaren")).not.toBeChecked();
  fireEvent.change(screen.getByLabelText("Prijs 1 in euro"), { target: { value: "1,29" } });
  expect(onAction).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "1 prijs bewaren" }));
  expect(await screen.findByText(/Opslaan mislukt/)).toBeVisible();
  expect(screen.getByLabelText("Prijs 1 in euro")).toHaveValue("1,29");
  fireEvent.click(screen.getByRole("button", { name: "1 prijs bewaren" }));
  await screen.findByText("Prijzen bewaard");
  expect(onAction).toHaveBeenLastCalledWith({
    action: "recordReceipt", day: "2025-01-19", store: "ALDI",
    lines: [{ name: "Melk", cents: 129, barcode: null, discounted: false }],
  });
  unmount();
  expect(revoke).toHaveBeenCalledWith("blob:local-ticket");
});

it("offers a new photo or manual entry after recognition fails without saving", async () => {
  vi.mocked(readTicket).mockRejectedValueOnce(new Error("unreadable"));
  const { onAction, retry } = openTicket();
  fireEvent.click(await screen.findByRole("button", { name: "Andere foto" }));
  expect(retry).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: "Zelf invullen" }));
  await waitFor(() => expect(screen.getByLabelText("Product 1")).toHaveValue(""));
  expect(screen.getByRole("button", { name: "1 prijs bewaren" })).toBeDisabled();
  expect(onAction).not.toHaveBeenCalled();
});
