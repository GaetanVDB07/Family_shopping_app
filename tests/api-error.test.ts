import { describe, expect, it, vi } from "vitest";
import {
  getApiErrorMessage,
  maxLengthMessage,
  notifyMaxLengthLimit,
  parseApiErrorBody,
  toastApiError,
  VALIDATION_ERROR_TOAST_DURATION,
} from "../client/src/lib/api-error";

describe("parseApiErrorBody", () => {
  it("extracts message from JSON error bodies", () => {
    expect(parseApiErrorBody('{"message":"Maximaal 200 tekens toegestaan"}')).toBe(
      "Maximaal 200 tekens toegestaan",
    );
  });

  it("returns plain text when the body is not JSON", () => {
    expect(parseApiErrorBody("Server unavailable")).toBe("Server unavailable");
  });
});

describe("getApiErrorMessage", () => {
  it("returns the error message when present", () => {
    expect(getApiErrorMessage(new Error("Maximaal 200 tekens toegestaan"), "fallback")).toBe(
      "Maximaal 200 tekens toegestaan",
    );
  });

  it.each([
    ["Failed to fetch", "Geen verbinding"],
    ["Load failed", "Geen verbinding"],
    ["Invalid login credentials", "e-mailadres of wachtwoord klopt niet"],
    ["Family not found or invitation expired", "bestaat niet of is verlopen"],
    ["Already a member of this family", "al lid"],
    ["Too many join attempts. Please try again later.", "Te veel pogingen"],
    ["Cannot leave family as the only admin. Transfer admin role or delete the family first.", "enige admin"],
  ])("translates %s", (message, dutch) => {
    expect(getApiErrorMessage(new Error(message), "fallback")).toContain(dutch);
  });

  it.each(["Database is unavailable", "An unexpected error occurred", "<!DOCTYPE html><title>502</title>"])(
    "hides the technical text %s", (message) => {
      expect(getApiErrorMessage(new Error(message), "Probeer het opnieuw.")).toBe("Probeer het opnieuw.");
    });

  it("falls back for unknown errors", () => {
    expect(getApiErrorMessage(null, "fallback")).toBe("fallback");
  });
});

describe("maxLengthMessage", () => {
  it("uses Dutch copy matching server validation", () => {
    expect(maxLengthMessage(200)).toBe("Maximaal 200 tekens toegestaan");
  });
});

describe("toastApiError", () => {
  it("shows parsed API messages for a short duration", () => {
    const toast = vi.fn();
    toastApiError(toast, new Error("Maximaal 200 tekens toegestaan"), "fallback");

    expect(toast).toHaveBeenCalledWith({
      title: "Fout",
      description: "Maximaal 200 tekens toegestaan",
      variant: "destructive",
      duration: VALIDATION_ERROR_TOAST_DURATION,
    });
  });
});

describe("notifyMaxLengthLimit", () => {
  it("debounces repeated max-length toasts", () => {
    vi.useFakeTimers();
    const toast = vi.fn();

    notifyMaxLengthLimit(toast, 100);
    vi.advanceTimersByTime(1499);
    notifyMaxLengthLimit(toast, 100);

    expect(toast).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    notifyMaxLengthLimit(toast, 100);
    expect(toast).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });
});
