import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setUsageAccount, trackUsage } from "@/lib/usage";
import { apiRequest } from "@/lib/queryClient";
import { usageBatchLimit } from "@shared/usage";

vi.mock("@/lib/queryClient", () => ({ apiRequest: vi.fn(async () => undefined) }));
beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
});
afterEach(() => {
  setUsageAccount(null);
  localStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

it("automatically counts signed-in actions once per occurrence without using storage", () => {
  const read = vi.spyOn(Storage.prototype, "getItem");
  trackUsage("item_added");
  vi.runAllTimers();
  expect(apiRequest).not.toHaveBeenCalled();
  setUsageAccount("a");
  setUsageAccount("a"); // Token refresh
  trackUsage("tips_open");
  trackUsage("item_checked");
  trackUsage("item_checked");
  vi.runAllTimers();
  expect(apiRequest).toHaveBeenCalledExactlyOnceWith("POST", "/api/usage",
    { events: ["app_open", "item_checked", "item_checked", "tips_open"] }, undefined,
    { keepalive: true, referrerPolicy: "no-referrer" });
  expect(read).not.toHaveBeenCalled();
  expect(localStorage.length).toBe(0);
});

it("drops queued actions on sign out, network loss and account changes", () => {
  setUsageAccount("a");
  trackUsage("prices_open");
  setUsageAccount("b");
  vi.runAllTimers();
  expect(apiRequest).toHaveBeenCalledExactlyOnceWith("POST", "/api/usage",
    { events: ["app_open"] }, undefined, expect.anything());
  vi.clearAllMocks();
  setUsageAccount("a");
  setUsageAccount(null);
  vi.runAllTimers();
  setUsageAccount("a");
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  vi.runAllTimers();
  expect(apiRequest).not.toHaveBeenCalled();
});

it("flushes a full batch without retrying a failed upload", async () => {
  setUsageAccount("a");
  vi.mocked(apiRequest).mockRejectedValueOnce(new Error("network"));
  for (let i = 1; i < usageBatchLimit; i++) trackUsage("scan_error");
  expect(apiRequest).toHaveBeenCalledTimes(1);
  await vi.runAllTimersAsync();
  expect(apiRequest).toHaveBeenCalledTimes(1);
});
