import { apiRequest } from "./queryClient";

// Browsers keep reporting "online" with one bar of signal. After this time the
// shopper should not have to wait any longer.
export const CHANGE_TIMEOUT_MS = 8_000;

/** The server could not be reached in time. It may still have saved the change. */
export class ConnectionError extends Error {
  constructor() {
    super("Geen verbinding met de server. Probeer het opnieuw.");
    this.name = "ConnectionError";
  }
}

export async function sendListChange<T>(method: string, url: string, data: unknown): Promise<T> {
  const timeout = AbortSignal.timeout(CHANGE_TIMEOUT_MS);
  try {
    const response = await apiRequest(method, url, data, timeout);
    // Nobody reads the answer to a delete, so an empty one is fine.
    return method === "DELETE" ? undefined as T : await response.json();
  } catch (error) {
    // fetch reports every network failure as a TypeError. Server answers have a status.
    if (timeout.aborted || error instanceof TypeError) throw new ConnectionError();
    throw error;
  }
}
