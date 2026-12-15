import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import path from "path";

function source(relativePath: string): string {
  return readFileSync(path.resolve(__dirname, "..", relativePath), "utf-8");
}

describe("first-load performance safeguards", () => {
  it("uses verified claims and a reusable database pool in the serverless API", () => {
    const apiSource = source("api/index.ts") + source("server/api/auth.ts") + source("server/api/database.ts");

    expect(apiSource).toContain("auth.getClaims(token)");
    expect(apiSource).toContain("new Pool({");
    expect(apiSource).toContain("api_request_completed");
    expect(apiSource).toContain("duration_ms");
  });

  it("defines indexes for the family and grocery-list read paths", () => {
    const schemaSource = source("shared/schema.ts");

    expect(schemaSource).toContain("family_members_user_family_idx");
    expect(schemaSource).toContain("grocery_items_active_list_idx");
    expect(schemaSource).toContain("grocery_items_history_idx");
  });

  it("preloads the primary family page and data during idle time", () => {
    const overviewSource = source("client/src/pages/families-overview.tsx");

    expect(overviewSource).toContain("requestIdleCallback");
    expect(overviewSource).toContain("preloadGroceryListPage");
    expect(overviewSource).toContain("prefetchGroceryItems");
  });

  it("bootstraps family membership and the primary grocery list in one request", () => {
    const apiSource = source("api/index.ts") + source("server/api/family-read.ts");
    const familyStatusSource = source("client/src/hooks/use-family-status.ts");
    const bootstrapCacheSource = source("client/src/lib/bootstrap-cache.ts");

    expect(apiSource).toContain("bootstrap$/, handleBootstrap");
    expect(apiSource).toContain("primaryGroceryItems");
    expect(familyStatusSource).toContain("/api/bootstrap");
    expect(familyStatusSource).toContain("seedBootstrapGroceryItems");
    expect(bootstrapCacheSource).toContain("setQueryData");
  });

  it("exposes correlated server timings for production analysis", () => {
    const apiSource = source("server/api/http.ts");
    const monitoringGuide = source("docs/PERFORMANCE_MONITORING.md");

    expect(apiSource).toContain("Server-Timing");
    expect(apiSource).toContain("X-API-Timing");
    expect(apiSource).toContain("X-Request-Id");
    expect(monitoringGuide).toContain("Speed Insights");
    expect(monitoringGuide).toContain("analyze:api-timings");
  });

  it("keeps toast and update infrastructure outside the critical app module", () => {
    const appSource = source("client/src/App.tsx");
    const deferredSource = source("client/src/components/deferred-app-enhancements.tsx");

    expect(appSource).not.toContain('from "@/components/ui/toaster"');
    expect(appSource).not.toContain('from "@/components/ui/tooltip"');
    expect(appSource).not.toContain('from "@/components/ui/button"');
    expect(deferredSource).toContain('lazy(() =>');
    expect(deferredSource).toContain('import("@/components/ui/toaster")');
  });
});
