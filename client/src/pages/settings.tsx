import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { sparName } from "@shared/spar";
import { useTheme } from "next-themes";
import { useLocation, useParams } from "wouter";
import {
  ArrowLeft,
  Copy,
  LogOut,
  MessageCircle,
  Monitor,
  Moon,
  Settings,
  Store,
  Sun,
  Trash2,
  UserX,
  Users,
  Vibrate,
  Volume2,
} from "lucide-react";
import { apiRequest } from "@/lib/queryClient";
import { clearFamilySnapshot } from "@/lib/family-snapshot";
import { readLists } from "@/lib/shopping-lists";
import { purgeAllOfflineData, purgeOfflineGroceryFamily } from "@/lib/offline-grocery-cache";
import { toastApiError } from "@/lib/api-error";
import { useAuth } from "@/hooks/use-auth";
import { favoriteStores, retailers, type Retailer } from "@shared/retailers";
import { useCurrentFamily } from "@/hooks/use-current-family";
import { useFamilyStatus, userFamiliesQueryKey } from "@/hooks/use-family-status";
import { useGroceryItems } from "@/hooks/use-grocery-items";
import { useShopping } from "@/hooks/use-shopping";
import { useToast } from "@/hooks/use-toast";
import {
  getCheckoffFeedbackPreferences,
  setCheckoffFeedbackPreferences,
  type CheckoffFeedbackPreferences,
} from "@/lib/checkoff-feedback";
import {
  buildWhatsAppShareUrl,
  formatGroceryListForExport,
} from "@/lib/export-grocery-list";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

const THEME_OPTIONS = [
  { value: "light", label: "Licht", icon: Sun },
  { value: "dark", label: "Donker", icon: Moon },
  { value: "system", label: "Systeem", icon: Monitor },
] as const;

function FamilyStores({ userId, familyId, familyName, admin, online }: {
  userId: string; familyId: string; familyName: string; admin: boolean; online: boolean;
}) {
  const { shopping, act, loading, error, retry, revoked } = useShopping(userId, familyId, online);
  const saved = favoriteStores(shopping.favoriteStores);
  const [draft, setDraft] = useState<Retailer[]>();
  const selected = draft ?? saved;
  const [branch, setBranch] = useState<string>();
  const spar = selected.includes("SPAR") ? branch ?? shopping.sparStore ?? "" : "";
  const directory = useQuery<string[]>({
    queryKey: ["/api/spar/stores"], enabled: admin && online && selected.includes("SPAR"),
    queryFn: async () => (await apiRequest("GET", "/api/spar/stores")).json(),
    staleTime: 3600000, retry: false,
  });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const changed = spar !== (shopping.sparStore ?? "") ||
    retailers.some(store => saved.includes(store) !== selected.includes(store));

  async function save() {
    setBusy(true);
    setMessage("");
    try {
      await act({ action: "favoriteStores", stores: selected, sparStore: spar || null });
      setBranch(undefined);
      setDraft(undefined);
      setMessage("Favorieten opgeslagen voor de hele familie.");
    } catch (reason) {
      setMessage((reason as { status?: number }).status === 403
        ? "Alleen de familiebeheerder kan de winkels wijzigen."
        : "Opslaan mislukt. Controleer je verbinding en probeer opnieuw.");
    } finally {
      setBusy(false);
    }
  }

  if (revoked) return null;
  return <Card>
    <CardHeader className="p-4 pb-3">
      <CardTitle role="heading" aria-level={2} className="flex items-center gap-2 text-base">
        <Store className="family-ink h-5 w-5" />Favoriete winkels
      </CardTitle>
      <CardDescription className="[overflow-wrap:anywhere]">Iedereen in {familyName} ziet bij het scannen
        deze winkels eerst als er prijzen beschikbaar zijn.</CardDescription>
    </CardHeader>
    <CardContent className="grid gap-3 p-4 pt-0">
      {!online ? <p className="text-sm">Ga online om de favoriete winkels te bekijken.</p>
        : error ? <Button variant="outline" onClick={() => void retry()}>Winkels opnieuw laden</Button>
        : loading ? <p role="status" className="text-sm">Winkels laden…</p>
        : !admin ? <>
          <p className="text-sm font-medium">{saved.length ? saved.join(" · ") : "Nog geen favoriete winkels gekozen."}</p>
          {spar && <p className="text-sm">{sparName(spar)}</p>}
          <p className="text-sm text-muted-foreground">De familiebeheerder kan de winkels wijzigen.</p>
        </> : <>
      <div role="group" aria-label="Favoriete winkels" className="flex flex-wrap gap-2">
        {retailers.map(store => {
          const active = selected.includes(store);
          return <Button key={store} type="button" aria-pressed={active} disabled={busy}
            className="rounded-full px-3" variant={active ? "default" : "outline"}
            onClick={() => {
              setMessage("");
              setDraft(active ? selected.filter(value => value !== store) : [...selected, store]);
            }}>{store}</Button>;
        })}
      </div>
      {selected.includes("SPAR") && <div className="grid min-w-0 gap-2 text-sm">
        <label htmlFor="spar-store" className="font-medium">SPAR Colruyt Group · gezinswinkel</label>
        <select id="spar-store" value={spar} disabled={busy || directory.isPending}
          className="h-11 w-full min-w-0 rounded-lg border bg-background px-2 text-base"
          onChange={event => { setBranch(event.target.value); setMessage(""); }}>
          <option value="">{directory.isPending ? "Winkels laden…" : "Geen vestiging gekozen"}</option>
          {spar && !directory.data?.includes(spar) && <option value={spar}>{sparName(spar)}</option>}
          {directory.data?.map(store => <option key={store} value={store}>{sparName(store)}</option>)}
        </select>
        {directory.isError && <Button variant="outline" onClick={() => void directory.refetch()}>Winkelgids opnieuw laden</Button>}
        <p className="text-muted-foreground">Kastickets en rekprijzen blijven per winkel bewaard. De folder is algemeen.</p>
        <a href="https://www.mijnspar.be/winkels" target="_blank" rel="noreferrer" className="underline">Bekijk de officiële winkelgids</a>
      </div>}
      {message && <p role="status" className="text-sm">{message}</p>}
      {(changed || busy) && <Button disabled={busy} onClick={() => void save()}>
        {busy ? "Opslaan…" : "Favorieten opslaan"}
      </Button>}
      </>}
    </CardContent>
  </Card>;
}

export function SettingsPage() {
  const [, setLocation] = useLocation();
  const params = useParams();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { theme, setTheme } = useTheme();
  const { signOut, user } = useAuth();
  const { allFamilies, isOfflineMembership } = useFamilyStatus();
  const { currentFamilyId } = useCurrentFamily();
  const familyId = params.familyId || currentFamilyId;
  const family = allFamilies.find((entry) => entry.familyId === familyId);
  const groceryQuery = useGroceryItems(family?.familyId);
  const groceryItems = groceryQuery.data;
  const { selected, lists } = user && family
    ? readLists(user.id, family.familyId)
    : { selected: null, lists: [] };
  const listName = lists.find(list => list.id === selected)?.name;
  const canShare = !!family && !isOfflineMembership && groceryQuery.hasData &&
    !groceryQuery.isError && !groceryQuery.isOfflineData && !groceryQuery.isFetching;
  const [preferences, setPreferences] = useState<CheckoffFeedbackPreferences>(
    () => getCheckoffFeedbackPreferences(),
  );
  const [showLeaveDialog, setShowLeaveDialog] = useState(false);
  const [showDeleteAccountDialog, setShowDeleteAccountDialog] = useState(false);

  const isAdmin = family?.role === "admin";
  const adminFamilies = useMemo(
    () => allFamilies.filter((entry) => entry.role === "admin"),
    [allFamilies],
  );
  const exportText = useMemo(
    () => formatGroceryListForExport(
      groceryItems.filter(item => (item.listId ?? null) === selected),
      listName ? `${family?.familyName} · ${listName}` : family?.familyName,
    ),
    [family?.familyName, groceryItems, listName, selected],
  );

  const leaveFamilyMutation = useMutation({
    mutationFn: async () => {
      const response = await apiRequest("POST", "/api/family/leave", { familyId });
      return response.json();
    },
    onSuccess: () => {
      if (user && familyId) {
        purgeOfflineGroceryFamily(familyId, user.id);
        clearFamilySnapshot(user.id);
      }
      void queryClient.invalidateQueries({ queryKey: userFamiliesQueryKey(user?.id ?? null) });
      setShowLeaveDialog(false);
      setLocation("/families");
    },
    onError: (error) => {
      toastApiError(toast, error, "Kon familie niet verlaten. Probeer het opnieuw.");
    },
  });

  const deleteAccountMutation = useMutation({
    mutationFn: async () => {
      const response = await apiRequest("DELETE", "/api/user/account");
      return response.json();
    },
    onSuccess: async (result) => {
      if (user) purgeAllOfflineData(user.id);
      queryClient.clear();
      await signOut();
      setLocation("/");
      if (result.deletionPending) {
        toast({ title: "Verwijdering aangevraagd", description: "Je gegevens zijn verwijderd. Je inlogaccount wordt automatisch verder afgehandeld." });
      }
    },
    onError: (error: Error) => {
      toastApiError(toast, error, "Kon account niet verwijderen");
    },
  });

  const updatePreference = (key: keyof CheckoffFeedbackPreferences, enabled: boolean) => {
    const next = { ...preferences, [key]: enabled };
    setCheckoffFeedbackPreferences(next);
    setPreferences(next);
  };

  const handleCopyList = async () => {
    try {
      await navigator.clipboard.writeText(exportText);
      toast({
        title: "Gekopieerd",
        description: "De boodschappenlijst staat op je klembord.",
      });
    } catch {
      toast({
        title: "Fout",
        description: "Kon de lijst niet kopiëren naar het klembord.",
        variant: "destructive",
      });
    }
  };

  const handleSignOut = async () => {
    try {
      const { error } = await signOut();
      if (error) throw error;
      setLocation("/");
    } catch (error) {
      toast({
        title: "Fout",
        description: error instanceof Error ? error.message : "Kon niet uitloggen.",
        variant: "destructive",
      });
    }
  };

  const backLocation = familyId ? `/grocery-list/${familyId}` : "/families";

  return (
    <div className="page-panel">
      <header className="page-top">
        <Button
          variant="ghost"
          size="icon"
          className="shrink-0 rounded-full border bg-card"
          onClick={() => setLocation(backLocation)}
          aria-label="Terug naar boodschappenlijst"
        >
          <ArrowLeft className="h-5 w-5" />
        </Button>
        <div className="min-w-0">
          <h1 className="text-xl font-bold tracking-tight">Instellingen</h1>
          <p className="truncate text-sm text-muted-foreground">
            {family?.familyName || "Boodschappen"}
          </p>
        </div>
      </header>

      <main className="page-body space-y-3 px-3 py-4 pb-[max(24px,env(safe-area-inset-bottom))] sm:px-4">
        <Card>
          <CardHeader className="p-4 pb-3">
            <CardTitle role="heading" aria-level={2} className="flex items-center gap-2 text-base">
              <Sun className="family-ink h-5 w-5" />
              Weergave
            </CardTitle>
          </CardHeader>
          <CardContent className="p-4 pt-0">
            <div className="grid grid-cols-3 gap-2" role="group" aria-label="Kleurthema">
              {THEME_OPTIONS.map((option) => {
                const Icon = option.icon;
                const selected = theme === option.value;
                return (
                  <Button
                    key={option.value}
                    type="button"
                    variant={selected ? "default" : "outline"}
                    className="h-auto min-h-16 min-w-0 flex-col gap-1 px-1 py-2"
                    onClick={() => setTheme(option.value)}
                    aria-pressed={selected}
                  >
                    <Icon className="h-5 w-5" />
                    <span className="text-xs">{option.label}</span>
                  </Button>
                );
              })}
            </div>
          </CardContent>
        </Card>

        {user && family && <FamilyStores key={user.id + "/" + family.familyId}
          userId={user.id} familyId={family.familyId} familyName={family.familyName} admin={isAdmin}
          online={!isOfflineMembership && !groceryQuery.isOfflineData && !groceryQuery.isError} />}

        <Card>
          <CardHeader className="p-4 pb-3">
            <CardTitle role="heading" aria-level={2} className="flex items-center gap-2 text-base">
              <Vibrate className="family-ink h-5 w-5" />
              Afvink-feedback
            </CardTitle>
          </CardHeader>
          <CardContent className="p-4 pt-0 space-y-1">
            <div className="flex min-h-16 items-center justify-between gap-4 border-b py-3">
              <Label htmlFor="haptic-feedback" className="flex min-w-0 items-center gap-3">
                <Vibrate className="h-5 w-5 shrink-0 text-muted-foreground" />
                <span>
                  <span className="block font-medium">Trillen</span>
                  <span className="block text-sm font-normal text-muted-foreground">Korte trilling bij afvinken</span>
                </span>
              </Label>
              <Switch
                id="haptic-feedback"
                checked={preferences.haptic}
                onCheckedChange={(enabled) => updatePreference("haptic", enabled)}
              />
            </div>
            <div className="flex min-h-16 items-center justify-between gap-4 py-3">
              <Label htmlFor="sound-feedback" className="flex min-w-0 items-center gap-3">
                <Volume2 className="h-5 w-5 shrink-0 text-muted-foreground" />
                <span>
                  <span className="block font-medium">Geluid</span>
                  <span className="block text-sm font-normal text-muted-foreground">Kort geluid bij afvinken</span>
                </span>
              </Label>
              <Switch
                id="sound-feedback"
                checked={preferences.sound}
                onCheckedChange={(enabled) => updatePreference("sound", enabled)}
              />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="p-4 pb-3">
            <CardTitle role="heading" aria-level={2} className="flex items-center gap-2 text-base">
              <MessageCircle className="family-ink h-5 w-5" />
              Lijst delen
            </CardTitle>
            <CardDescription className="[overflow-wrap:anywhere]">
              Deel alleen de openstaande boodschappen van {listName || "de standaardlijst"}.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid p-4 pt-0 gap-2 min-[380px]:grid-cols-2">
            {!canShare && (
              <p className="col-span-full text-sm text-muted-foreground" role="status">
                {groceryQuery.isFetching ? "Lijst wordt geladen…" : "Delen kan zodra je lijst online is bijgewerkt."}
              </p>
            )}
            <Button disabled={!canShare} variant="outline" onClick={() => void handleCopyList()}>
              <Copy className="h-4 w-4" />
              Lijst kopiëren
            </Button>
            <Button
              variant="outline"
              disabled={!canShare}
              onClick={() => window.open(buildWhatsAppShareUrl(exportText), "_blank", "noopener,noreferrer")}
            >
              <MessageCircle className="h-4 w-4" />
              WhatsApp
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="p-4 pb-3">
            <CardTitle role="heading" aria-level={2} className="flex items-center gap-2 text-base">
              <Users className="family-ink h-5 w-5" />
              Familie
            </CardTitle>
            <CardDescription className="break-words">
              {isOfflineMembership
                ? "Je rol en familiebeheer zijn beschikbaar zodra je weer online bent."
                : `Je bent ${isAdmin ? "admin" : "lid"} van ${family?.familyName || "deze familie"}.`}
            </CardDescription>
          </CardHeader>
          {!isOfflineMembership && <CardContent className="p-4 pt-0">
            {isAdmin && familyId ? (
              <Button className="w-full" onClick={() => setLocation(`/family-management/${familyId}`)}>
                <Settings className="h-4 w-4" />
                Familie beheren
              </Button>
            ) : (
              <Button disabled={!family} variant="outline" className="w-full text-destructive" onClick={() => setShowLeaveDialog(true)}>
                <UserX className="h-4 w-4" />
                Familie verlaten
              </Button>
            )}
          </CardContent>}
        </Card>

        <Card className="border-destructive/20">
          <CardHeader className="p-4 pb-3">
            <CardTitle role="heading" aria-level={2} className="text-base">Account</CardTitle>
            <CardDescription>Beheer je sessie en accountgegevens.</CardDescription>
          </CardHeader>
          <CardContent className="p-4 pt-0 space-y-2">
            <Button variant="outline" className="w-full" onClick={() => void handleSignOut()}>
              <LogOut className="h-4 w-4" />
              Uitloggen
            </Button>
            <Button
              variant="ghost"
              className="w-full text-destructive hover:bg-destructive/10 hover:text-destructive"
              disabled={isOfflineMembership}
              onClick={() => setShowDeleteAccountDialog(true)}
            >
              <Trash2 className="h-4 w-4" />
              Account verwijderen
            </Button>
          </CardContent>
        </Card>
      </main>

      <AlertDialog open={showLeaveDialog && !isOfflineMembership} onOpenChange={setShowLeaveDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Familie verlaten?</AlertDialogTitle>
            <AlertDialogDescription>
              Je verliest toegang tot de gedeelde boodschappenlijst van {family?.familyName}.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={leaveFamilyMutation.isPending}>Annuleren</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => leaveFamilyMutation.mutate()}
              disabled={leaveFamilyMutation.isPending}
            >
              {leaveFamilyMutation.isPending ? "Bezig..." : "Familie verlaten"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={showDeleteAccountDialog && !isOfflineMembership} onOpenChange={setShowDeleteAccountDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Account verwijderen?</AlertDialogTitle>
            <AlertDialogDescription>
              {adminFamilies.length > 0
                ? "Families waarin je het enige lid bent, worden verwijderd. Ben je de enige beheerder van een familie met andere leden? Draag het beheer eerst over. "
                : "Je verliest toegang tot alle gedeelde boodschappenlijsten. "}
              Deze actie kan niet ongedaan worden gemaakt.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteAccountMutation.isPending}>Annuleren</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => deleteAccountMutation.mutate()}
              disabled={deleteAccountMutation.isPending}
            >
              {deleteAccountMutation.isPending ? "Bezig..." : "Account verwijderen"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

export default SettingsPage;
