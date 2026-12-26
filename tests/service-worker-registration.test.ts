import { afterEach, describe, expect, it, vi } from "vitest";
import { registerServiceWorker } from "@/lib/service-worker";
import packageJson from "../package.json";

describe("registerServiceWorker", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("does nothing when service workers are unavailable", () => {
    const addEventListener = vi.fn();
    vi.stubGlobal("navigator", {});
    vi.stubGlobal("window", { addEventListener });

    registerServiceWorker();

    expect(addEventListener).not.toHaveBeenCalled();
  });

  it("does nothing when registration is disabled", () => {
    const register = vi.fn().mockResolvedValue({ update: vi.fn() });
    const addEventListener = vi.fn();

    vi.stubGlobal("navigator", { serviceWorker: { register } });
    vi.stubGlobal("window", { addEventListener });

    registerServiceWorker({ enabled: false });

    expect(addEventListener).not.toHaveBeenCalled();
    expect(register).not.toHaveBeenCalled();
  });

  it("registers the production service worker after window load", () => {
    const register = vi.fn().mockResolvedValue({ update: vi.fn() });
    const serviceWorkerAddEventListener = vi.fn();
    const events = new EventTarget();

    vi.stubGlobal("navigator", {
      serviceWorker: { controller: null, register, addEventListener: serviceWorkerAddEventListener },
    });
    vi.stubGlobal("window", events);

    registerServiceWorker({ enabled: true });

    expect(register).not.toHaveBeenCalled();
    events.dispatchEvent(new Event("load"));
    expect(register).toHaveBeenCalledWith(`/sw.js?v=${packageJson.version}`);
    expect(serviceWorkerAddEventListener).toHaveBeenCalledWith(
      "controllerchange",
      expect.any(Function),
    );
  });

  it("announces an update when a new worker takes control", () => {
    let controllerChange: (() => void) | undefined;
    const dispatchEvent = vi.fn();
    const register = vi.fn().mockResolvedValue({ update: vi.fn() });

    vi.stubGlobal("navigator", {
      serviceWorker: {
        controller: {},
        register,
        addEventListener: vi.fn((event: string, callback: () => void) => {
          if (event === "controllerchange") {
            controllerChange = callback;
          }
        }),
      },
    });
    vi.stubGlobal("window", {
      addEventListener: vi.fn((event: string, callback: () => void) => {
        if (event === "load") {
          callback();
        }
      }),
      dispatchEvent,
    });

    registerServiceWorker({ enabled: true });
    controllerChange?.();

    expect(dispatchEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: "app:update-available" }),
    );
  });
});
