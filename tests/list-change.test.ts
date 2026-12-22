import { beforeEach, describe, expect, it, vi } from "vitest";
import { CHANGE_TIMEOUT_MS, ConnectionError, sendListChange } from "@/lib/list-change";

const apiRequest = vi.fn();
vi.mock("@/lib/queryClient", () => ({ apiRequest: (...args: unknown[]) => apiRequest(...args) }));

describe("sendListChange", () => {
  beforeEach(() => { apiRequest.mockReset(); });

  it("gives up on a silent server", async () => {
    const controller = new AbortController();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(controller.signal);
    apiRequest.mockImplementation((_method, _url, _data, signal: AbortSignal) => new Promise((_resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason));
    }));
    const change = sendListChange("PATCH", "/api/grocery-items/1", {});
    controller.abort(new DOMException("Timed out", "TimeoutError"));
    await expect(change).rejects.toBeInstanceOf(ConnectionError);
    expect(timeout).toHaveBeenCalledWith(CHANGE_TIMEOUT_MS);
    timeout.mockRestore();
  });

  it("recognises a failed connection but passes on answers from the server", async () => {
    apiRequest.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await expect(sendListChange("POST", "/", {})).rejects.toBeInstanceOf(ConnectionError);
    const conflict = Object.assign(new Error("Item changed"), { status: 409 });
    apiRequest.mockRejectedValueOnce(conflict);
    await expect(sendListChange("POST", "/", {})).rejects.toBe(conflict);
  });
});
