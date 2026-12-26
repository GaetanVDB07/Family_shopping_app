import { useEffect, useRef } from "react";
import { type Query, useQueryClient } from "@tanstack/react-query";
import { getActiveUserId } from "@/lib/queryClient";

const QUIET_MS = 400;
const MAX_WAIT_MS = 3_000;
const STUCK_MS = 30_000;

type Pending = { timer: number; since: number };

// Grocery rows arrive directly. Only the derived views need another server read.
export function useCoalescedRefresh(familyId: string | undefined, userId: string | undefined) {
  const client = useQueryClient();
  const pending = useRef(new Map<Query, Pending>()).current;

  useEffect(() => () => {
    for (const [query, { timer }] of pending) {
      window.clearTimeout(timer);
      // Cancelling a read on unmount can restore its pre-event (fresh) state.
      query.invalidate();
    }
    pending.clear();
  }, [pending, client, familyId, userId]);

  return (resource: "history" | "shopping", immediate = false) => {
    if (!familyId || !userId || getActiveUserId() !== userId) return;
    const queryKey = resource === "history" ? ["/api/grocery-items", familyId, "history"] : ["/api/shopping", familyId];
    const query = client.getQueryCache().find({ queryKey });
    if (!query) return;

    // Opening idle suggestions before the timer fires must already see stale data.
    query.invalidate();
    const previous = pending.get(query);
    window.clearTimeout(previous?.timer);
    pending.delete(query);
    const running = query.state.fetchStatus === "fetching" ? query.promise : undefined;
    if (!running && !query.isActive()) return;

    const since = previous?.since ?? Date.now();
    const schedule = (delay: number) => {
      pending.set(query, { since, timer: window.setTimeout(run, delay) });
    };
    const run = () => {
      pending.delete(query);
      if (getActiveUserId() !== userId) return;
      // A slow read may predate the change. Let it finish, then refresh once,
      // even if its success cleared the invalidation. Only replace a stuck read.
      if (running && query.promise === running) {
        if (Date.now() - since < STUCK_MS) return schedule(QUIET_MS);
        void query.cancel({ revert: true });
      }
      if (running) query.invalidate();
      if (query.state.isInvalidated && query.isActive()) {
        void client.refetchQueries({ queryKey, exact: true }, { cancelRefetch: false });
      }
    };
    if (immediate || Date.now() - since >= MAX_WAIT_MS) run();
    else schedule(Math.min(QUIET_MS, since + MAX_WAIT_MS - Date.now()));
  };
}
