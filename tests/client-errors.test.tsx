import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { recordClientError } from "../server/client-errors";
import { AppBoundary, monitorErrors } from "@/lib/client-errors";
import { apiRequest } from "@/lib/queryClient";

vi.mock("@/lib/queryClient", () => ({
  apiRequest: vi.fn().mockRejectedValue(new Error("network")),
  getActiveUserId: () => "active",
}));

afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

describe("crash reporting", () => {
  it("only sends bounded categories, omits private data and stops after teardown", () => {
    vi.useFakeTimers();
    const stop = monitorErrors();
    window.dispatchEvent(new ErrorEvent("error", { error: new TypeError("private@email") }));
    window.dispatchEvent(new ErrorEvent("error", { error: new Error("another") }));
    expect(apiRequest).toHaveBeenCalledWith("POST", "/api/client-errors", {
      kind: "exception", name: "TypeError", screen: "other", version: __APP_VERSION__,
    });
    stop();
    vi.advanceTimersByTime(20_000);
    window.dispatchEvent(new ErrorEvent("error"));
    expect(apiRequest).toHaveBeenCalledTimes(1);
  });

  it("renders a recovery action on a React crash", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    function Crash(): never { throw new Error("private"); }
    render(<AppBoundary><Crash /></AppBoundary>);
    expect(screen.getByRole("button", { name: "Opnieuw laden" })).toBeVisible();
  });

  it("validates log fields and limits repeated reports", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const report = { kind: "render", screen: "settings", name: "Error", version: "1.13.0" };
    expect(recordClientError("alice", { ...report, name: "secret" })).toBe(400);
    expect(recordClientError("alice", { ...report, stack: "secret" })).toBe(204);
    expect(recordClientError("alice", report)).toBe(429);
    expect(warn).toHaveBeenCalledWith(JSON.stringify({ event: "client_error", kind: "render",
      name: "Error", screen: "settings", version: "1.13.0" }));
  });
});
