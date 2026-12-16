import { usageBatchLimit, type UsageEvent } from "@shared/usage";
import { apiRequest } from "./queryClient";

let account: string | null = null;
let events: UsageEvent[] = [];
let timer: ReturnType<typeof setTimeout> | undefined;

function discard() {
  clearTimeout(timer);
  timer = undefined;
  events = [];
}

function flush() {
  const batch = events;
  discard();
  if (!batch.length || !account || !navigator.onLine) return;
  // Send a bounded unordered batch. Never retry, log, or put it in the offline queue.
  void apiRequest("POST", "/api/usage", { events: batch.sort() }, undefined,
    { keepalive: true, referrerPolicy: "no-referrer" }).catch(() => undefined);
}

function onVisibility() {
  if (document.visibilityState === "hidden") flush();
}

export function setUsageAccount(id: string | null) {
  if (account === id) return;
  discard();
  document.removeEventListener("visibilitychange", onVisibility);
  account = id;
  if (id) {
    document.addEventListener("visibilitychange", onVisibility);
    trackUsage("app_open");
  }
}

export function trackUsage(event: UsageEvent) {
  if (!account || !navigator.onLine) return;
  events.push(event);
  if (events.length >= usageBatchLimit) flush();
  else timer ??= setTimeout(flush, 3000);
}
