import { createRoot } from "react-dom/client";
import { onlineManager } from "@tanstack/react-query";
import App from "./App";
import "./index.css";
import { registerServiceWorker } from "@/lib/service-worker";

// React Query starts online by default. A cold offline launch otherwise misses
// the first transition back online and won't revalidate saved memberships.
onlineManager.setOnline(navigator.onLine);
createRoot(document.getElementById("root")!).render(<App />);
registerServiceWorker({ enabled: import.meta.env.PROD });
