import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  getCheckoffFeedbackPreferences,
  playCheckoffFeedback,
  playCheckoffHaptic,
  playCheckoffSound,
  setCheckoffFeedbackPreferences,
} from "@/lib/checkoff-feedback";

describe("checkoff feedback", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it("defaults haptic and sound feedback to enabled", () => {
    expect(getCheckoffFeedbackPreferences()).toEqual({
      haptic: true,
      sound: true,
    });
  });

  it("persists feedback preferences in localStorage", () => {
    setCheckoffFeedbackPreferences({ haptic: false, sound: true });

    expect(getCheckoffFeedbackPreferences()).toEqual({
      haptic: false,
      sound: true,
    });
  });

  it("plays only enabled feedback channels", () => {
    const vibrate = vi.fn();
    Object.defineProperty(navigator, "vibrate", {
      configurable: true,
      value: vibrate,
    });

    playCheckoffFeedback({ haptic: true, sound: false });
    expect(vibrate).toHaveBeenCalledExactlyOnceWith(12);

    vibrate.mockClear();
    playCheckoffFeedback({ haptic: false, sound: true });
    expect(vibrate).not.toHaveBeenCalled();
  });

  it("does not throw when vibration or audio APIs are unavailable", async () => {
    Object.defineProperty(navigator, "vibrate", {
      configurable: true,
      value: undefined,
    });
    Object.defineProperty(globalThis, "AudioContext", {
      configurable: true,
      value: undefined,
    });

    expect(() => playCheckoffHaptic()).not.toThrow();
    await expect(playCheckoffSound()).resolves.toBeUndefined();
    expect(() => playCheckoffFeedback({ haptic: true, sound: true })).not.toThrow();
  });

  it("waits for a suspended audio context before scheduling sound", async () => {
    let resumed!: () => void;
    const resume = vi.fn(() => new Promise<void>((resolve) => { resumed = resolve; }));
    const start = vi.fn();

    class MockAudioContext {
      state = "suspended";
      currentTime = 0;
      destination = {};
      resume = resume;
      createOscillator() {
        return {
          connect: vi.fn(),
          frequency: { value: 0 },
          type: "sine",
          start,
          stop: vi.fn(),
        };
      }
      createGain() {
        return {
          connect: vi.fn(),
          gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
        };
      }
    }

    Object.defineProperty(globalThis, "AudioContext", {
      configurable: true,
      value: MockAudioContext,
    });

    const sound = playCheckoffSound();
    expect(resume).toHaveBeenCalledTimes(1);
    expect(start).not.toHaveBeenCalled();

    resumed();
    await sound;
    expect(start).toHaveBeenCalledTimes(1);
  });
});
