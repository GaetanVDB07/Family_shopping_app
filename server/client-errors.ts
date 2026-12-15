import { errorKinds, errorNames, screens } from "../shared/client-error.js";

const limit = new Map<string, number>();

// Construct the log from validated categories only. No raw error messages,
// stacks, request bodies, account identifiers or URL parameters are logged.
export function recordClientError(userId: string, body: unknown): number {
  if (!body || typeof body !== "object") return 400;
  const { kind, name, screen, version } = body as Record<string, unknown>;
  if (typeof version !== "string" || !/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(version) ||
      !errorKinds.some(v => v === kind) || !errorNames.some(v => v === name) ||
      !screens.some(v => v === screen)) return 400;
  const now = Date.now();
  if ((limit.get(userId) ?? 0) > now) return 429;
  limit.delete(userId);
  if (limit.size >= 1000) limit.delete(limit.keys().next().value!);
  limit.set(userId, now + 15_000);
  console.warn(JSON.stringify({ event: "client_error", kind, name, screen, version }));
  return 204;
}
