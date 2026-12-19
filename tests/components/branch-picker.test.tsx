import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { BranchPicker } from "@/components/branch-picker";
import { maxBranches } from "@shared/store-prices";

const button = (name: string) => screen.getByRole("button", { name });
const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

it("lets shoppers reach results beyond the first six and resets when searching again", () => {
  render(<BranchPicker disabled={false} value={[]} onChange={vi.fn()} />);
  change("Winkel zoeken", "Proxy");
  expect(screen.getAllByRole("listitem")).toHaveLength(6);
  fireEvent.click(button("Meer winkels tonen"));
  expect(screen.getAllByRole("listitem")).toHaveLength(12);
  change("Winkel zoeken", "Delhaize");
  expect(screen.getAllByRole("listitem")).toHaveLength(6);
});

it("offers whole chains by name without allowing them to replace specific stores", () => {
  const onChange = vi.fn();
  render(<BranchPicker disabled={false} value={["ALDI:gent-markt"]} onChange={onChange} />);
  change("Winkel zoeken", "aldi");
  expect(screen.queryByRole("button", { name: "ALDI toevoegen" })).toBeNull();
  expect(button("ALDI Gent Markt verwijderen")).toBeEnabled();
  change("Winkel zoeken", "intermarche");
  fireEvent.click(button("Intermarché toevoegen"));
  expect(onChange).toHaveBeenCalledWith(["ALDI:gent-markt", "Intermarché"]);
});

it("keeps a second favourite of the same chain when removing a branch in search", () => {
  const onChange = vi.fn();
  render(<BranchPicker disabled={false} value={["Delhaize:be-10044899", "Delhaize:be-10043547"]} onChange={onChange} />);
  change("Winkel zoeken", "8810");
  expect(screen.getByText(/Weststraat 10/)).toBeVisible();
  const selected = button("Proxy Delhaize Lichtervelde verwijderen");
  expect(selected).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(selected);
  expect(onChange).toHaveBeenCalledWith(["Delhaize:be-10043547"]);
});

it("accepts a chain or a manual branch, preserving existing keys and preventing duplicates", () => {
  const onChange = vi.fn();
  render(<BranchPicker disabled={false} value={["ALDI:gent-markt"]} onChange={onChange} />);
  fireEvent.click(button("Zelf een winkel toevoegen"));
  change("Winkelketen", "ALDI");
  expect(button("Keten toevoegen")).toBeDisabled();
  change("Gemeente of straat", "Gént-Markt");
  expect(button("Vestiging toevoegen")).toBeDisabled();
  change("Gemeente of straat", "BE 1234");
  expect(button("Vestiging toevoegen")).toBeDisabled();
  change("Gemeente of straat", "Gent Centrum");
  fireEvent.click(button("Vestiging toevoegen"));
  expect(onChange).toHaveBeenCalledWith(["ALDI:gent-markt", "ALDI:gent-centrum"]);
  fireEvent.click(button("Zelf een winkel toevoegen"));
  change("Winkelketen", "SPAR");
  expect(screen.queryByLabelText("Gemeente of straat")).toBeNull();
  fireEvent.click(button("Keten toevoegen"));
  expect(onChange).toHaveBeenLastCalledWith(["ALDI:gent-markt", "SPAR"]);
});

it("blocks additional branches at the limit while allowing removal and whole chains", () => {
  const value = Array.from({ length: maxBranches }, (_, i) => "ALDI:gent-" + i);
  render(<BranchPicker disabled={false} value={value} onChange={vi.fn()} />);
  expect(button("ALDI Gent 0 verwijderen")).toBeEnabled();
  change("Winkel zoeken", "8810");
  expect(button("SPAR Lichtervelde toevoegen")).toBeDisabled();
  fireEvent.click(button("Zelf een winkel toevoegen"));
  change("Winkelketen", "Lidl");
  expect(button("Keten toevoegen")).toBeEnabled();
  change("Gemeente of straat", "Gent");
  expect(button("Vestiging toevoegen")).toBeDisabled();
});
