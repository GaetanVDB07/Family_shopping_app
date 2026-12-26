import { describe, expect, it } from "vitest";
import {
  buildWhatsAppShareUrl,
  formatGroceryListForExport,
} from "@/lib/export-grocery-list";
import { groceryItem } from "./helpers/grocery-item";

describe("formatGroceryListForExport", () => {
  it("formats pending items with a title and bullet list", () => {
    const text = formatGroceryListForExport(
      [
        groceryItem({ id: 1, name: "Melk", sortOrder: 0 }),
        groceryItem({ id: 2, name: "Brood", sortOrder: 1 }),
        groceryItem({ id: 3, name: "Eieren", completed: true, sortOrder: 2 }),
      ],
      "Jansen",
    );

    expect(text).toBe(
      "Boodschappenlijst (Jansen):\n\n- Melk\n- Brood",
    );
  });

  it("includes quantity and unit when present", () => {
    const text = formatGroceryListForExport([
      groceryItem({ id: 1, name: "Melk", quantity: "2", unit: "L" }),
    ]);

    expect(text).toBe("Boodschappenlijst:\n\n- Melk (2 L)");
  });

  it("shows a placeholder when there are no pending items", () => {
    const text = formatGroceryListForExport([
      groceryItem({ id: 1, name: "Melk", completed: true }),
    ]);

    expect(text).toBe("Boodschappenlijst:\n\n(geen openstaande items)");
  });
});

describe("buildWhatsAppShareUrl", () => {
  it("encodes the message for WhatsApp", () => {
    expect(buildWhatsAppShareUrl("Boodschappenlijst:\n- Melk")).toBe(
      "https://wa.me/?text=Boodschappenlijst%3A%0A-%20Melk",
    );
  });
});
