import { Switch, Route, Redirect, useRoute } from "wouter";
import { createQueryClient } from "./lib/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";
import { AuthProvider, useAuth } from "@/hooks/use-auth";
import { useFamilyStatus, userFamiliesQueryKey, type FamilyStatus } from "@/hooks/use-family-status";
import { useEffect, useState, lazy, Suspense, type ReactNode } from "react";
import { captureInviteCodeFromUrl, resolveInitialJoinCode } from "@/lib/family-invite";
import { ThemeProvider } from "@/components/theme-provider";
import { PageLoading } from "@/components/page-loading";
import { SpeedInsights } from "@vercel/speed-insights/react";
import { DeferredAppEnhancements } from "@/components/deferred-app-enhancements";

const GroceryList = lazy(() => import("@/pages/grocery-list"));
const AuthPage = lazy(() => import("@/pages/auth"));
const ResetPasswordPage = lazy(() =>
  import("@/pages/auth").then((module) => ({ default: module.ResetPasswordPage })),
);
const FamilySetup = lazy(() => import("@/pages/family-setup"));
const FamilyManagement = lazy(() => import("@/pages/family-management"));
const FamiliesOverview = lazy(() => import("@/pages/families-overview"));
const SettingsPage = lazy(() => import("@/pages/settings"));

function LazyPage({ children }: { children: ReactNode }) {
  return <Suspense fallback={<PageLoading />}>{children}</Suspense>;
}

function DefaultRedirect() {
  const { user } = useAuth();
  const { allFamilies } = useFamilyStatus();
  const preferred = localStorage.getItem(`currentFamilyId:${user?.id}`);
  const selected = allFamilies.length === 1
    ? allFamilies[0]
    : allFamilies.find(f => f.familyId === preferred);
  return <Redirect replace to={selected && !resolveInitialJoinCode()
    ? `/grocery-list/${selected.familyId}`
    : "/families"} />;
}

function FamilyStatusError({ onRetry }: { onRetry: () => void }) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-4">
      <div className="w-full max-w-sm rounded-xl border bg-card p-6 text-center shadow-sm">
        <h1 className="text-lg font-semibold">Families konden niet worden geladen</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Je bent nog ingelogd. Controleer je verbinding en probeer het opnieuw.
        </p>
        <button
          type="button"
          className="mt-5 min-h-11 w-full rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          onClick={onRetry}
        >
          Opnieuw proberen
        </button>
      </div>
    </main>
  );
}

function AuthenticatedApp() {
  const { user, loading: authLoading, isPasswordRecovery } = useAuth();
  const [onGroceryList, groceryParams] = useRoute("/grocery-list/:familyId");
  const [, settingsParams] = useRoute("/settings/:familyId");
  const {
    hasFamilies,
    allFamilies,
    isOfflineMembership,
    familiesLoading,
    familyDataReady,
    familyError,
    refetchFamilies,
  } = useFamilyStatus(groceryParams?.familyId ?? settingsParams?.familyId);

  if (authLoading) {
    return <PageLoading />;
  }

  if (!user) {
    return (
      <LazyPage>
        <AuthPage />
      </LazyPage>
    );
  }

  if (isPasswordRecovery) {
    return (
      <LazyPage>
        <ResetPasswordPage />
      </LazyPage>
    );
  }

  if (familiesLoading) {
    return <PageLoading />;
  }

  if (familyError) {
    return <FamilyStatusError onRetry={() => void refetchFamilies()} />;
  }

  if (!familyDataReady) {
    return <PageLoading />;
  }

  if (!hasFamilies) {
    return (
      <LazyPage>
        <FamilySetup />
      </LazyPage>
    );
  }

  const belongsTo = (id: string) => allFamilies.some(f => f.familyId === id);
  return (
    <div className="min-h-screen bg-background">
      {isOfflineMembership && !onGroceryList && (
        <div role="status" className="bg-muted px-4 text-center text-sm">
          Opgeslagen families. <button className="min-h-11 underline" onClick={() => void refetchFamilies()}>Verbinding controleren</button>
        </div>
      )}
      <Switch>
        <Route path="/families">
          <LazyPage>
            <FamiliesOverview />
          </LazyPage>
        </Route>
        <Route path="/family-setup">
          {isOfflineMembership ? <Redirect replace to="/families" /> : <LazyPage><FamilySetup /></LazyPage>}
        </Route>
        <Route path="/family-management/:familyId">
          {({ familyId }) => belongsTo(familyId) && !isOfflineMembership
            ? <LazyPage><FamilyManagement key={familyId} /></LazyPage>
            : <Redirect replace to="/families" />}
        </Route>
        <Route path="/grocery-list/:familyId">
          {({ familyId }) => belongsTo(familyId)
            ? <LazyPage><GroceryList key={familyId} /></LazyPage>
            : <Redirect replace to="/families" />}
        </Route>
        <Route path="/settings/:familyId">
          {({ familyId }) => belongsTo(familyId)
            ? <LazyPage><SettingsPage key={familyId} /></LazyPage>
            : <Redirect replace to="/families" />}
        </Route>
        <Route path="/grocery-list" component={DefaultRedirect} />
        <Route path="/" component={DefaultRedirect} />
        <Route path="*"><Redirect replace to="/families" /></Route>
      </Switch>
    </div>
  );
}

function AccountQueries({ userId }: { userId: string | null }) {
  const [client] = useState(createQueryClient);
  useEffect(() => {
    const markOffline = () => {
      // On reconnect, wait for the membership refetch before replaying local edits.
      if (!client.getQueryData(userFamiliesQueryKey(userId))) return;
      void client.cancelQueries({ queryKey: userFamiliesQueryKey(userId), fetchStatus: "fetching" });
      client.setQueryData<FamilyStatus>(userFamiliesQueryKey(userId), data =>
        data && { ...data, offline: true });
    };
    window.addEventListener("offline", markOffline);
    return () => {
      window.removeEventListener("offline", markOffline);
      client.clear();
    };
  }, [client, userId]);
  return (
    <QueryClientProvider client={client}>
      <AuthenticatedApp />
      <DeferredAppEnhancements />
    </QueryClientProvider>
  );
}

function SessionApp() {
  const { user } = useAuth();
  return <AccountQueries key={user?.id ?? "anonymous"} userId={user?.id ?? null} />;
}

function App() {
  useEffect(() => {
    captureInviteCodeFromUrl();
  }, []);

  return (
    <ThemeProvider>
      <AuthProvider>
        <SessionApp />
        {!["localhost", "127.0.0.1"].includes(window.location.hostname) && <SpeedInsights />}
      </AuthProvider>
    </ThemeProvider>
  );
}

export default App;
