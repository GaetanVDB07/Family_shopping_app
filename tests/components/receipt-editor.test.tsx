import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ReceiptEditor } from "@/components/receipt-editor";

afterEach(() => vi.unstubAllGlobals());

it("drops the reload button once the receipt loads after reconnecting", async () => {
  const fetch = vi.fn().mockResolvedValueOnce(new Response("", { status: 503 }))
    .mockResolvedValue(Response.json({ id: "r", revision: 0, store: "ALDI", day: "2026-12-20", totalCents: 250, lines: [] }));
  vi.stubGlobal("fetch", fetch);
  const editor = (online: boolean) =>
    <ReceiptEditor familyId="f" id="r" close={vi.fn()} onAction={vi.fn()} online={online} />;
  const { rerender } = render(editor(true));
  expect(await screen.findByRole("button", { name: "Kasticket opnieuw laden" })).toBeVisible();
  rerender(editor(false));
  rerender(editor(true));
  await waitFor(() => expect(screen.getByLabelText("Betaald totaal (€)")).toHaveValue("2,50"));
  expect(screen.queryByRole("button", { name: "Kasticket opnieuw laden" })).toBeNull();
});
