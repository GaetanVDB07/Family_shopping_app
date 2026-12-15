import { Component, type ReactNode } from "react";
import { errorNames, screens, type ErrorKind } from "@shared/client-error";
import { apiRequest, getActiveUserId } from "./queryClient";

let nextReport = 0;
export function reportClientError(kind: ErrorKind, reason: unknown) {
  if (!getActiveUserId() || !navigator.onLine || Date.now() < nextReport) return;
  nextReport = Date.now() + 15_000;
  const name = reason instanceof Error ? errorNames.find(n => n === reason.name) : undefined;
  const screen = screens.find(s => s === location.pathname.split("/")[1]);
  void apiRequest("POST", "/api/client-errors", {
    kind, name: name ?? "Unknown", screen: screen ?? "other", version: __APP_VERSION__,
  }).catch(() => { /* Never recursively report telemetry failures. */ });
}

export function monitorErrors() {
  const onError = (event: ErrorEvent) => reportClientError("exception", event.error);
  const onRejection = (event: PromiseRejectionEvent) => reportClientError("rejection", event.reason);
  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);
  return () => {
    window.removeEventListener("error", onError);
    window.removeEventListener("unhandledrejection", onRejection);
  };
}

export class AppBoundary extends Component<{ children: ReactNode }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: Error) { reportClientError("render", error); }
  render() {
    if (!this.state.failed) return this.props.children;
    return <main className="mx-auto max-w-md space-y-4 px-6 py-24" role="alert">
      <h1 className="text-2xl font-semibold">Het laden is niet gelukt</h1>
      <p>Probeer de app opnieuw te laden. Je opgeslagen lijst blijft bewaard.</p>
      <button className="min-h-12 rounded-xl bg-primary px-5 font-medium text-primary-foreground"
        onClick={() => location.reload()}>Opnieuw laden</button>
    </main>;
  }
}
