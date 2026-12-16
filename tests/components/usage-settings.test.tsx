import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { UsageReportView } from "@/components/usage-settings";

afterEach(cleanup);

it("compares separate windows and counts completed scan outcomes, not uploaded photos", () => {
  render(<UsageReportView rows={[
    { event: "receipt_photo", daysAgo: 0, count: 8 },
    { event: "scan_read", daysAgo: 6, count: 2 },
    { event: "scan_empty", daysAgo: 0, count: 1 },
    { event: "scan_error", daysAgo: 1, count: 1 },
    { event: "scan_read", daysAgo: 7, count: 4 },
    { event: "scan_read", daysAgo: 14, count: 1 },
    { event: "scan_read", daysAgo: 30, count: 6 },
    { event: "scan_read", daysAgo: 59, count: 3 },
  ]} />);
  expect(screen.getByText("2 van 4 scans leverden producten op.")).toBeVisible();
  expect(screen.getByText(/eerder 4/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "30 dagen" }));
  expect(screen.getByText("7 van 9 scans leverden producten op.")).toBeVisible();
  expect(screen.getByText(/eerder 9/)).toBeVisible();
});

it("reports an empty period without inventing success rates", () => {
  render(<UsageReportView rows={[]} />);
  expect(screen.getByRole("status")).toHaveTextContent("Nog geen gedeelde acties");
  expect(screen.queryByText(/scans leverden/)).toBeNull();
});
