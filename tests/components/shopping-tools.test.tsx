import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GroceryItem } from "@shared/schema";
import type { ShoppingData } from "@shared/shopping";
import { useState } from "react";
import { ShoppingTools as ToolDialogs, type ShoppingToolsProps } from "@/components/shopping-tools";
import { formatEuro } from "@/lib/euro";
import { brusselsDate } from "@shared/product";

vi.mock("@/lib/barcode-decoder", () => ({
  decodeBarcodes: vi.fn(),
}));

function ShoppingTools(props: ShoppingToolsProps) {
  const [active, setActive] = useState<string>();
  return <>
    {["Tips", "Scan", "Prijzen", "Budget"].map(name =>
      <button key={name} onClick={() => setActive(name)}>{name}</button>)}
    <ToolDialogs {...props} active={active} setActive={setActive} />
  </>;
}

const item: GroceryItem = {
  id: 5, name: "Melk", quantity: "2", unit: "liter", notes: null, completed: false,
  addedBy: "sam", addedByName: null, familyId: "one", addedAt: new Date(),
  sortOrder: 1, completedAt: null, archivedAt: null, createdAt: new Date(),
  priceCents: 220, barcode: "12345670",
};

const shopping: ShoppingData = {
  favoriteStores: [],
  color: "teal", icon: "home", lists: [], budgetCents: 20_000,
  purchases: [{ name: "Melk", listId: null, priceCents: 220, purchasedAt: new Date().toISOString() }],
  recurring: [{ id: "rule", name: "Peren", listId: null, quantity: null, unit: null,
    priceCents: 180, lastAddedAt: null }],
};

function setup(items: GroceryItem[] = []) {
  const onAction = vi.fn().mockResolvedValue(undefined);
  const onAdd = vi.fn().mockResolvedValue(undefined);
  const result = render(<ShoppingTools items={items} history={[item]} shopping={shopping}
    listId={null} onAdd={onAdd} onAction={onAction} online />);
  return { onAction, onAdd, ...result };
}

const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const change = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const originalMedia = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  if (originalMedia) Object.defineProperty(navigator, "mediaDevices", originalMedia);
  else Reflect.deleteProperty(navigator, "mediaDevices");
});

describe("shopping tools", () => {
  it("uses general price navigation when a family has no favorite shops", () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    setup();
    click("Prijzen");
    expect(screen.getByText("Waar doen jullie boodschappen?")).toBeVisible();
    expect(screen.queryByText(/SPAR/)).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("uses the only favorite for manual prices even without a folder or branch", async () => {
    const onAction = vi.fn().mockResolvedValue(undefined);
    render(<ShoppingTools items={[]} history={[]} listId={null} onAdd={vi.fn()} onAction={onAction} online
      shopping={{ ...shopping, favoriteStores: ["Lidl"] }} />);
    click("Prijzen");
    expect(screen.getByText("Lidl")).toBeVisible();
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.queryByRole("button", { name: "Folder" })).toBeNull();
    expect(screen.queryByText(/SPAR/)).toBeNull();
    click("Invoeren");
    fireEvent.click(screen.getByLabelText("Rekprijs"));
    change("Product en verpakking", "Melk 1 l");
    change(/Prijs voor één/, "1,23");
    click("Prijs bevestigen");
    await waitFor(() => expect(onAction).toHaveBeenCalledWith(expect.objectContaining({
      action: "recordStorePrice", source: "shelf", store: "Lidl", cents: 123,
    })));
    await screen.findByText(/Nog geen prijzen. Voeg een kasticket toe/);
  });

  it("keeps scanned references per favorite and hides deactivated stores", () => {
    render(<ShoppingTools items={[]} history={[]} listId={null} onAdd={vi.fn()} onAction={vi.fn()} online
      shopping={{ ...shopping, favoriteStores: ["Colruyt", "ALDI"], storePrices: ["Lidl", "ALDI", "Colruyt"].map((store, i) =>
        ({ store, id: store, source: "receipt", name: "Melk", cents: 110 + i, barcode: "12345670", day: brusselsDate(), discounted: false })) }} />);
    click("Scan");
    change("Barcode", "12345670");
    expect(screen.queryByText("Lidl")).toBeNull();
    click("Prijs overnemen van ALDI");
    expect(screen.getByLabelText(/Totaalprijs/)).toHaveValue("1,11");
    click("Prijs overnemen van Colruyt");
    expect(screen.getByLabelText(/Totaalprijs/)).toHaveValue("1,12");
  });

  it("keeps conflicting prices in history without offering either as a barcode reference", () => {
    render(<ShoppingTools items={[]} history={[]} listId={null} onAdd={vi.fn()} onAction={vi.fn()} online
      shopping={{ ...shopping, favoriteStores: ["ALDI"], priceHints: [], storePrices: [175, 205].map(cents =>
        ({ store: "ALDI", id: String(cents), source: "receipt", name: "Tomaten", cents, barcode: "12345670",
          day: brusselsDate(), discounted: false })) }} />);
    click("Scan");
    change("Barcode", "12345670");
    expect(screen.getByText("Prijsgeschiedenis")).toBeVisible();
    expect(screen.queryByText(/Richtprijs/)).toBeNull();
    expect(screen.queryByRole("button", { name: /Prijs overnemen/ })).toBeNull();
  });

  it("keeps a ticket for one pack separate from a previous total for two litres", () => {
    const store = "spar-aalter";
    render(<ShoppingTools items={[]} history={[item]} listId={null} onAdd={vi.fn()} onAction={vi.fn()} online
      shopping={{ ...shopping, favoriteStores: ["SPAR"], sparStore: store, storePrices: [
        { id: "p", store, name: "Melk", source: "receipt", cents: 109, day: brusselsDate(),
          barcode: item.barcode ?? null, discounted: false },
      ] }} />);
    click("Scan");
    change("Barcode", item.barcode!);
    expect(screen.getByText("SPAR Aalter")).toBeVisible();
    expect(screen.queryByRole("button", { name: /Prijs overnemen/ })).toBeNull();
    expect(screen.getByLabelText(/Totaalprijs/)).toHaveValue("");
  });

  it("keeps old and discounted amounts in history without suggesting them", () => {
    const store = "spar-aalter";
    render(<ShoppingTools items={[]} history={[]} listId={null} onAdd={vi.fn()} onAction={vi.fn()} online
      shopping={{ ...shopping, favoriteStores: ["SPAR"], sparStore: store, purchases: [
        { ...shopping.purchases[0], purchasedAt: "2020-01-01", barcode: item.barcode },
      ], storePrices: [
        { id: "p", store, name: "Melk", source: "receipt", cents: 109, day: brusselsDate(),
          barcode: item.barcode ?? null, discounted: true },
      ] }} />);
    click("Scan");
    change("Barcode", item.barcode!);
    expect(screen.getByText("Prijsgeschiedenis")).toBeVisible();
    expect(screen.queryByText(/Richtprijs/)).toBeNull();
    expect(screen.queryByRole("button", { name: /Neem .* over/ })).toBeNull();
  });

  it("looks up only on request, preserves typed names, and never saves an advertised price automatically", async () => {
    const fetch = vi.fn(async () => Response.json({
      product: { name: "Melk", brand: "Lactel", size: "50 cl", image: null },
      promotions: [{ store: "Bio-Planet", cents: 148, until: "2026-12-15", conditions: [] }],
      observations: [], unavailable: [],
    }));
    vi.stubGlobal("fetch", fetch);
    const { onAdd } = setup();
    click("Scan");
    change("Barcode", "3428271160068");
    expect(fetch).not.toHaveBeenCalled();
    click("Product en prijzen zoeken");
    change("Productnaam", "Mijn melk");
    expect(await screen.findByText("Bio-Planet")).toBeVisible();
    expect(screen.getByRole("link", { name: "PrijsProfeet" })).toHaveAttribute("href", "https://www.prijsprofeet.be");
    expect(screen.getByLabelText("Productnaam")).toHaveValue("Mijn melk");
    expect(screen.getByLabelText(/Totaalprijs/)).toHaveValue("");
    click("Toevoegen");
    await waitFor(() => expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ priceCents: null })));
  });

  it("ignores an earlier search after a barcode change", async () => {
    let finish!: (response: Response) => void;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(resolve => { finish = resolve; })));
    setup();
    click("Scan");
    change("Barcode", "3428271160068");
    click("Product en prijzen zoeken");
    change("Barcode", "3017620422003");
    await act(async () => finish(Response.json({ product: { name: "Melk", brand: "", size: "" },
      observations: [], promotions: [], unavailable: [] })));
    expect(screen.getByLabelText("Productnaam")).toHaveValue("");
  });

  it("lets a family reuse the previous total for the current list only", () => {
    render(<ShoppingTools items={[]} history={[]} listId={null} onAdd={vi.fn()} onAction={vi.fn()} online
      shopping={{ ...shopping, lists: [{ id: "other", name: "Markt" }], purchases: [
        { ...shopping.purchases[0], barcode: item.barcode, listId: "other", priceCents: 320 },
        { ...shopping.purchases[0], barcode: item.barcode },
      ] }} />);
    click("Scan");
    change("Barcode", item.barcode!);
    expect(screen.getByText("Markt")).toBeVisible();
    expect(screen.getByLabelText(/Totaalprijs/)).toHaveValue("");
    click(/Neem .* over/);
    expect(screen.getByLabelText(/Totaalprijs/)).toHaveValue("2,20");
  });

  it("adds a due product before advancing the weekly schedule", async () => {
    const { onAdd, onAction } = setup();
    click(/^Tips/);
    click("Peren deze week toevoegen");
    await screen.findByText("Toegevoegd aan je lijst.");
    expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ name: "Peren", priceCents: 180 }));
    expect(onAction).toHaveBeenCalledWith({ action: "added", id: "rule" });
    click("Stop wekelijkse suggestie voor Peren");
    await screen.findByText("Wekelijkse suggestie gestopt.");
    expect(onAction).toHaveBeenCalledWith({ action: "unsubscribe", id: "rule" });
    change("Wekelijks product", "5");
    click("Wekelijkse suggestie instellen");
    await screen.findByText("Wekelijkse suggestie ingesteld.");
    expect(onAction).toHaveBeenCalledWith({ action: "subscribe", itemId: 5 });
  });

  it("never advances the reminder after a failed addition", async () => {
    const { onAdd, onAction } = setup();
    onAdd.mockRejectedValueOnce(new Error());
    click(/^Tips/);
    click("Peren deze week toevoegen");
    await screen.findByText(/Opslaan is niet gelukt/);
    expect(onAction).not.toHaveBeenCalled();
  });

  it("prevents duplicate pending suggestions and shows the department", () => {
    setup([item]);
    click(/^Tips/);
    expect(screen.queryByRole("button", { name: /Melk opnieuw/ })).toBeNull();
    expect(screen.getByText("Zuivel en eieren · 1")).toBeVisible();
  });

  it("reuses product details for a known barcode and saves a changed price", async () => {
    const { onAdd } = setup();
    click("Scan");
    change("Barcode", item.barcode!);
    expect(screen.getByLabelText("Productnaam")).toHaveValue("Melk");
    change(/Totaalprijs/, "2,35");
    click("Toevoegen");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(onAdd).toHaveBeenCalledWith({
      name: "Melk", barcode: item.barcode, priceCents: 235, listId: null, quantity: "2", unit: "liter",
    });
  });

  it("accepts manual entry after camera permission denial", async () => {
    const { onAdd } = setup();
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: {
      getUserMedia: vi.fn().mockRejectedValue(new Error()),
    } });
    click("Scan");
    click("Camera starten");
    await screen.findByText(/camera is niet beschikbaar/);
    change("Barcode", "0123456789012");
    change("Productnaam", "Appels");
    change(/Totaalprijs/, "1,235");
    expect(screen.getByRole("button", { name: "Toevoegen" })).toBeDisabled();
    change(/Totaalprijs/, "");
    click("Toevoegen");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ name: "Appels", priceCents: null, barcode: "0123456789012" }));
  });

  it("closes a live camera stream immediately when a barcode is found", async () => {
    const stop = vi.fn();
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: {
      getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop }] }),
    } });
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    vi.stubGlobal("BarcodeDetector", class {
      static async getSupportedFormats() { return ["ean_13", "ean_8"]; }
      async detect() { return [{ rawValue: item.barcode }]; }
    });
    setup();
    click("Scan");
    click("Camera starten");
    expect(await screen.findByDisplayValue("Melk")).toBeVisible();
    expect(stop).toHaveBeenCalled();
  });

  it("stops a late camera stream after closing the dialog", async () => {
    const stop = vi.fn();
    let approve!: (stream: unknown) => void;
    const pending = new Promise(resolve => { approve = resolve; });
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: {
      getUserMedia: vi.fn(() => pending),
    } });
    const { unmount } = setup();
    click("Scan");
    click("Camera starten");
    unmount();
    await act(async () => { approve({ getTracks: () => [{ stop }] }); });
    expect(stop).toHaveBeenCalled();
  });

  it("uses the lazy software decoder when no native detector is available", async () => {
    const { decodeBarcodes } = await import("@/lib/barcode-decoder");
    const stop = vi.fn();
    const controls = { stop: vi.fn() };
    vi.mocked(decodeBarcodes).mockImplementationOnce(async (_stream, _video, onRead) => {
      onRead("12345670");
      return controls;
    });
    vi.stubGlobal("BarcodeDetector", undefined);
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: {
      getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop }] }),
    } });
    setup();
    click("Scan");
    click("Camera starten");
    expect(await screen.findByDisplayValue("Melk")).toBeVisible();
    expect(stop).toHaveBeenCalled();
    expect(controls.stop).toHaveBeenCalled();
  });

  it("calculates monthly budget remaining independently from the current list", () => {
    setup([{ ...item, priceCents: 120 }]);
    click("Budget");
    const dialog = screen.getByRole("dialog");
    expect(dialog.textContent).toContain(formatEuro(120));
    expect(dialog.textContent).toContain(formatEuro(19_780) + " over deze maand");
  });

  it("shows a local estimate without implying zero family spending when offline", () => {
    render(<ShoppingTools items={[item]} history={[]} listId={null} online={false}
      shopping={{ ...shopping, budgetCents: null, purchases: [] }} onAdd={vi.fn()} onAction={vi.fn()} />);
    click("Budget");
    const dialog = screen.getByRole("dialog");
    expect(dialog.textContent).toContain(formatEuro(220));
    expect(dialog).toHaveTextContent("Verbind met internet voor de actuele gezinsuitgaven.");
    expect(dialog).not.toHaveTextContent("Uitgaven per maand");
    expect(dialog).not.toHaveTextContent("Deze maand met het gezin");
  });
});
