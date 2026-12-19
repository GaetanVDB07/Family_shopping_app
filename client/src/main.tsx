import { createRoot } from "react-dom/client";
import { onlineManager } from "@tanstack/react-query";
import App from "./App";
import "./index.css";
import { registerServiceWorker } from "@/lib/service-worker";
import { AppBoundary, monitorErrors } from "@/lib/client-errors";
import { AppInstallProvider } from "@/hooks/use-app-install";

// React Query starts online by default. A cold offline launch otherwise misses
// the first transition back online and won't revalidate saved memberships.
onlineManager.setOnline(navigator.onLine);
if (import.meta.env.PROD) monitorErrors();
createRoot(document.getElementById("root")!).render(
  <AppBoundary><AppInstallProvider><App /></AppInstallProvider></AppBoundary>,
);
registerServiceWorker({ enabled: import.meta.env.PROD });
