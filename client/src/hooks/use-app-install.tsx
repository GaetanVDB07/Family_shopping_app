import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { trackUsage } from "@/lib/usage";

interface InstallPrompt extends Event {
  prompt(): Promise<{ outcome: "accepted" | "dismissed" }>;
}

type RequestInstall = () => Promise<"prompted" | "manual">;
const InstallContext = createContext<RequestInstall | null>(async () => "manual");

// Keep the one-use browser event across sign-in, family switches and menu closes.
export function AppInstallProvider({ children }: { children: ReactNode }) {
  const prompt = useRef<InstallPrompt | null>(null);
  const [installed, setInstalled] = useState(false);
  const [standalone, setStandalone] = useState(false);

  useLayoutEffect(() => {
    const mode = window.matchMedia?.("(display-mode: standalone)");
    const updateMode = () => setStandalone(!!mode?.matches ||
      ("standalone" in navigator && navigator.standalone === true));
    const capture = (event: Event) => {
      if (typeof (event as InstallPrompt).prompt !== "function") return;
      event.preventDefault();
      prompt.current = event as InstallPrompt;
      setInstalled(false);
    };
    const complete = () => {
      prompt.current = null;
      setInstalled(true);
    };
    updateMode();
    mode?.addEventListener("change", updateMode);
    window.addEventListener("beforeinstallprompt", capture);
    window.addEventListener("appinstalled", complete);
    return () => {
      mode?.removeEventListener("change", updateMode);
      window.removeEventListener("beforeinstallprompt", capture);
      window.removeEventListener("appinstalled", complete);
    };
  }, []);

  const request: RequestInstall = async () => {
    const event = prompt.current;
    if (!event) return "manual";
    prompt.current = null;
    try {
      // Call synchronously during the tap. A dismissal is a choice, not a failure.
      const result = await event.prompt();
      if (result?.outcome === "accepted") {
        setInstalled(true);
        trackUsage("install_accepted");
      } else if (result?.outcome === "dismissed") trackUsage("install_dismissed");
      return "prompted";
    } catch {
      return "manual";
    }
  };
  return <InstallContext.Provider value={installed || standalone ? null : request}>
    {children}
  </InstallContext.Provider>;
}

export const useAppInstall = () => useContext(InstallContext);
