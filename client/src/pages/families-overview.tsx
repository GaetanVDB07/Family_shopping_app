import { useState, useEffect, useCallback } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { useFamilyStatus, userFamiliesQueryKey } from "@/hooks/use-family-status";
import { useAuth } from "@/hooks/use-auth";
import { useCurrentFamily } from "@/hooks/use-current-family";
import { useLocation } from "wouter";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { maxLengthInputProps, toastApiError } from "@/lib/api-error";
import { Users, Plus, UserPlus, Crown, Settings, ArrowRight } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { isValidJoinCode, normalizeJoinCodeInput } from "@/lib/family-code";
import { clearPendingJoinCode, resolveInitialJoinCode } from "@/lib/family-invite";
import { prefetchGroceryItems } from "@/hooks/use-grocery-items";
import { prefetchFamilyMemberNames } from "@/hooks/use-family-member-names";
import { preloadGroceryListPage } from "@/lib/page-preload";

export default function FamiliesOverview() {
  const [, setLocation] = useLocation();
  const { user } = useAuth();
  const { allFamilies, familiesLoading, isOfflineMembership } = useFamilyStatus();
  const { updateCurrentFamily } = useCurrentFamily();
  const { toast } = useToast();
  const [joinCode, setJoinCode] = useState("");
  const [newFamilyName, setNewFamilyName] = useState("");
  const [showJoinDialog, setShowJoinDialog] = useState(false);
  const [showCreateDialog, setShowCreateDialog] = useState(false);
  const queryClient = useQueryClient();

  useEffect(() => {
    if (isOfflineMembership) return;
    const code = resolveInitialJoinCode();
    if (!code) {
      return;
    }

    setJoinCode(code);
    setShowJoinDialog(true);
    clearPendingJoinCode();
  }, [isOfflineMembership]);

  const families = allFamilies;
  const isLoading = familiesLoading;

  // Join family mutation
  const joinFamilyMutation = useMutation({
    mutationFn: async (code: string) => {
      const response = await apiRequest("POST", "/api/families/join", { code });
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: userFamiliesQueryKey(user?.id ?? null) });
      setJoinCode("");
      setShowJoinDialog(false);
    },
    onError: (error: unknown) => {
      toastApiError(toast, error, "Kon niet bij familie voegen.");
    },
  });

  // Create family mutation
  const createFamilyMutation = useMutation({
    mutationFn: async (name: string) => {
      const response = await apiRequest("POST", "/api/families", {
        name,
      });
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: userFamiliesQueryKey(user?.id ?? null) });
      setNewFamilyName("");
      setShowCreateDialog(false);
    },
    onError: (error: unknown) => {
      toastApiError(toast, error, "Kon familie niet aanmaken.");
    },
  });

  const handleJoinFamily = () => {
    if (!isOfflineMembership && isValidJoinCode(joinCode)) {
      joinFamilyMutation.mutate(joinCode);
    }
  };

  const handleCreateFamily = () => {
    if (!isOfflineMembership && newFamilyName.trim()) {
      createFamilyMutation.mutate(newFamilyName.trim());
    }
  };

  const navigateToFamily = (familyId: string) => {
    // Store the current family ID for the grocery list
    updateCurrentFamily(familyId);
    setLocation(`/grocery-list/${familyId}`);
  };

  const prefetchFamilyData = useCallback((familyId: string) => {
    preloadGroceryListPage();
    if (!user || isOfflineMembership) return;
    void prefetchGroceryItems(queryClient, familyId, user.id);
    void prefetchFamilyMemberNames(queryClient, familyId);
  }, [queryClient, user, isOfflineMembership]);

  const primaryFamilyId = families[0]?.id;

  useEffect(() => {
    if (!primaryFamilyId) {
      return;
    }

    const preloadPrimaryFamily = () => prefetchFamilyData(primaryFamilyId);

    const idleWindow = window as Window & {
      requestIdleCallback?: Window["requestIdleCallback"];
      cancelIdleCallback?: Window["cancelIdleCallback"];
    };

    if (idleWindow.requestIdleCallback && idleWindow.cancelIdleCallback) {
      const idleCallbackId = idleWindow.requestIdleCallback(preloadPrimaryFamily, {
        timeout: 1_500,
      });
      return () => idleWindow.cancelIdleCallback?.(idleCallbackId);
    }

    const timeoutId = window.setTimeout(preloadPrimaryFamily, 200);
    return () => window.clearTimeout(timeoutId);
  }, [prefetchFamilyData, primaryFamilyId]);

  const navigateToFamilyManagement = (familyId: string) => {
    updateCurrentFamily(familyId);
    setLocation(`/family-management/${familyId}`);
  };

  if (isLoading) {
    return (
      <div className="page-panel" role="status">
        <div className="page-top">
          <h1 className="text-lg font-semibold">Families laden…</h1>
        </div>
        <div className="p-4">
          <div className="animate-pulse space-y-4">
            <div className="h-32 bg-muted rounded"></div>
            <div className="h-32 bg-muted rounded"></div>
            <div className="h-32 bg-muted rounded"></div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="page-panel">
      <header className="page-top">
        <img
          src={`/favicon.svg?v=${__APP_VERSION__}&mark=empty-cart`}
          alt=""
          className="h-10 w-10 shrink-0 rounded-xl"
        />
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-bold leading-tight tracking-tight">Mijn Families</h1>
          <span className="text-sm text-muted-foreground">Kies een familie om te winkelen</span>
        </div>
        <span className="text-xs tabular-nums text-muted-foreground">V{__APP_VERSION__}</span>
      </header>

      <main className="page-body space-y-4 p-4 pb-[max(24px,env(safe-area-inset-bottom))]">
        {isOfflineMembership && (
          <p role="status" className="rounded-xl bg-muted p-3 text-sm">
            Je bent offline. Je kunt je opgeslagen boodschappenlijsten nog gebruiken.
          </p>
        )}
        {/* Action Buttons */}
        <fieldset disabled={isOfflineMembership} className="grid min-w-0 grid-cols-2 gap-2">
          <Dialog open={showCreateDialog} onOpenChange={setShowCreateDialog}>
            <DialogTrigger asChild>
              <Button className="min-w-0 gap-1 px-1 text-xs min-[365px]:gap-2 min-[365px]:text-sm">
                <Plus className="w-4 h-4" />
                <span>Nieuwe Familie</span>
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Nieuwe Familie Aanmaken</DialogTitle>
                <DialogDescription>
                  Maak een nieuwe familie aan en nodig anderen uit om deel te nemen.
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-4">
                <div>
                  <Label htmlFor="family-name">Familie Naam</Label>
                  <Input
                    id="family-name"
                    value={newFamilyName}
                    onChange={(e) => setNewFamilyName(e.target.value)}
                    placeholder="Bijv. Familie van der Berg"
                    {...maxLengthInputProps(100, toast)}
                  />
                </div>
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setShowCreateDialog(false)}>
                  Annuleren
                </Button>
                <Button 
                  onClick={handleCreateFamily}
                  disabled={isOfflineMembership || !newFamilyName.trim() || createFamilyMutation.isPending}
                >
                  {createFamilyMutation.isPending ? "Aanmaken..." : "Familie Aanmaken"}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          <Dialog open={showJoinDialog} onOpenChange={setShowJoinDialog}>
            <DialogTrigger asChild>
              <Button variant="outline" className="min-w-0 gap-1 px-1 text-xs min-[365px]:gap-2 min-[365px]:text-sm">
                <UserPlus className="w-4 h-4" />
                <span>Familie Joinen</span>
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Familie Joinen</DialogTitle>
                <DialogDescription>
                  Voer de 6-cijferige familiecode in om je bij een bestaande familie aan te sluiten.
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-4">
                <div>
                  <Label htmlFor="join-code">Familie Code</Label>
                  <Input
                    id="join-code"
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]{6}"
                    value={joinCode}
                    onChange={(e) => setJoinCode(normalizeJoinCodeInput(e.target.value))}
                    placeholder="123456"
                    maxLength={6}
                    className="font-mono text-center tracking-wider"
                  />
                </div>
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setShowJoinDialog(false)}>
                  Annuleren
                </Button>
                <Button 
                  onClick={handleJoinFamily}
                  disabled={isOfflineMembership || !isValidJoinCode(joinCode) || joinFamilyMutation.isPending}
                >
                  {joinFamilyMutation.isPending ? "Joinen..." : "Familie Joinen"}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </fieldset>

        {/* Families List */}
        {families && families.length > 0 ? (
          <div className="space-y-3">
            {families.map((family) => (
              <Card
                key={family.id}
                className="rounded-2xl transition-colors hover:border-primary/50"
                onMouseEnter={() => prefetchFamilyData(family.id)}
                onFocus={() => prefetchFamilyData(family.id)}
                onTouchStart={() => prefetchFamilyData(family.id)}
              >
                <CardHeader className="p-4 pb-3">
                  <div className="flex items-start justify-between gap-3">
                    <CardTitle role="heading" aria-level={2} className="flex min-w-0 items-start gap-2 text-lg leading-snug">
                      <Users className="family-ink mt-0.5 h-5 w-5 shrink-0" />
                      <span className="min-w-0 [overflow-wrap:anywhere]">{family.name}</span>
                    </CardTitle>
                    {!isOfflineMembership && (
                      <Badge className="shrink-0" variant={family.role === "admin" ? "default" : "secondary"}>
                        {family.role === "admin" ? (
                          <><Crown className="w-3 h-3 mr-1" />Admin</>
                        ) : (
                          "Lid"
                        )}
                      </Badge>
                    )}
                  </div>
                  <CardDescription>
                    {family.memberCount} {family.memberCount === 1 ? 'lid' : 'leden'}
                    {!isOfflineMembership && family.role === "admin" && family.code && (
                      family.codeExpiresAt && Date.parse(family.codeExpiresAt) <= Date.now()
                        ? " • Code verlopen"
                        : ` • Code: ${family.code}`
                    )}
                  </CardDescription>
                </CardHeader>
                <CardContent className="p-4 pt-0">
                  <div className="flex space-x-2">
                    <Button
                      className="min-w-0 flex-1 justify-between px-3"
                      onClick={() => navigateToFamily(family.id)}
                    >
                      Boodschappenlijst
                      <ArrowRight aria-hidden />
                    </Button>
                    {!isOfflineMembership && family.role === "admin" && (
                      <Button 
                        variant="outline" 
                        size="icon"
                        className="h-11 w-11 shrink-0"
                        onClick={() => navigateToFamilyManagement(family.id)}
                        aria-label={`${family.name} beheren`}
                      >
                        <Settings className="w-4 h-4" />
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        ) : (
          <Card>
            <CardContent className="text-center py-8">
              <Users className="w-12 h-12 mx-auto text-muted-foreground mb-4" />
              <h2 className="mb-2 text-lg font-semibold">Je eerste familie</h2>
              <p className="text-sm text-muted-foreground">Maak hierboven een familie aan of gebruik een uitnodigingscode om samen te winkelen.</p>
            </CardContent>
          </Card>
        )}
      </main>
    </div>
  );
}
