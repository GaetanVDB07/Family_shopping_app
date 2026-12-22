import type { ClipboardEvent, KeyboardEvent } from "react";

export const VALIDATION_ERROR_TOAST_DURATION = 2500;

export function maxLengthMessage(maxLength: number): string {
  return `Maximaal ${maxLength} tekens toegestaan`;
}

export function parseApiErrorBody(body: string): string | null {
  const trimmed = body.trim();
  if (!trimmed) {
    return null;
  }

  try {
    const parsed = JSON.parse(trimmed) as { message?: unknown; error?: unknown };
    if (typeof parsed.message === "string" && parsed.message.trim()) {
      return parsed.message.trim();
    }
    if (typeof parsed.error === "string" && parsed.error.trim()) {
      return parsed.error.trim();
    }
  } catch {
    // Plain-text error bodies are shown as-is below.
  }

  return trimmed;
}

// Supabase and older server routes answer in English. Dutch messages pass unchanged.
const translations: [RegExp, string][] = [
  [/^(failed to fetch|load failed|networkerror|network request failed|fetch failed)/i,
    "Geen verbinding. Controleer je internet en probeer het opnieuw."],
  [/^invalid login credentials/i, "Het e-mailadres of wachtwoord klopt niet."],
  [/^email not confirmed/i, "Bevestig eerst je e-mailadres via de link in de mail."],
  [/^user already registered/i, "Er bestaat al een account met dit e-mailadres. Log in."],
  [/^password should be at least/i, "Je wachtwoord is te kort."],
  [/^new password should be different/i, "Kies een ander wachtwoord dan je huidige."],
  [/^(unable to validate email address|email address .* is invalid)/i, "Dit e-mailadres is niet geldig."],
  [/rate limit|^for security purposes|^too many/i, "Te veel pogingen. Wacht even en probeer het later opnieuw."],
  [/^(auth session missing|invalid or expired token|no authorization token|unauthorized)/i, "Je sessie is verlopen. Log opnieuw in."],
  [/^family not found or invitation expired/i, "Deze familiecode bestaat niet of is verlopen. Vraag een nieuwe code."],
  [/^already a member of this family/i, "Je bent al lid van deze familie."],
  [/^(family not found|no family found|access denied)/i, "Je hebt geen toegang (meer) tot deze familie."],
  [/^cannot leave family as the only admin/i, "Je bent de enige admin. Maak eerst iemand anders admin of verwijder de familie."],
  [/^cannot remove the last admin/i, "De laatste admin kan niet worden verwijderd."],
  [/^cannot delete account while/i, "Je bent de enige admin van een familie met andere leden. Maak eerst iemand anders admin of verwijder de andere leden."],
  [/^account deletion has already been requested/i, "Je account wordt al verwijderd."],
  [/^you are already the admin/i, "Je bent al admin."],
  [/^(member not found|the new administrator is no longer|the current administrator changed|family changed)/i,
    "De familie is intussen gewijzigd. Vernieuw de pagina en probeer het opnieuw."],
];
const looksEnglish = /\b(the|an|error|not|failed|cannot|could|invalid|your|please|denied|required|unexpected|unavailable|timeout|timed)\b|^</i;

export function getApiErrorMessage(error: unknown, fallback: string): string {
  const message = error instanceof Error ? error.message.trim() : "";
  if (!message) return fallback;
  return translations.find(([pattern]) => pattern.test(message))?.[1]
    ?? (looksEnglish.test(message) ? fallback : message);
}

type ErrorToastFn = (props: {
  title?: string;
  description?: string;
  variant?: "destructive";
  duration?: number;
}) => void;

export function toastApiError(toast: ErrorToastFn, error: unknown, fallback: string): void {
  toast({
    title: "Fout",
    description: getApiErrorMessage(error, fallback),
    variant: "destructive",
    duration: VALIDATION_ERROR_TOAST_DURATION,
  });
}

let lastMaxLengthToastAt = 0;

export function notifyMaxLengthLimit(toast: ErrorToastFn, maxLength: number): void {
  const now = Date.now();
  if (now - lastMaxLengthToastAt < 1500) {
    return;
  }

  lastMaxLengthToastAt = now;
  toast({
    title: "Fout",
    description: maxLengthMessage(maxLength),
    variant: "destructive",
    duration: VALIDATION_ERROR_TOAST_DURATION,
  });
}

export function maxLengthInputProps(maxLength: number, toast: ErrorToastFn) {
  return {
    maxLength,
    onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => {
      const input = event.currentTarget;
      if (
        input.value.length >= maxLength &&
        event.key.length === 1 &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey
      ) {
        notifyMaxLengthLimit(toast, maxLength);
      }
    },
    onPaste: (event: ClipboardEvent<HTMLInputElement>) => {
      const input = event.currentTarget;
      const pasted = event.clipboardData.getData("text");
      if (input.value.length + pasted.length > maxLength) {
        notifyMaxLengthLimit(toast, maxLength);
      }
    },
  };
}
