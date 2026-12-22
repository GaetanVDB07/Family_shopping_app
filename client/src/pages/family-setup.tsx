import { useState, useEffect, useRef } from 'react';
import { useAuth } from '@/hooks/use-auth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Plus, Key, LogOut } from 'lucide-react';
import { WelcomeMark } from '@/components/welcome-mark';
import { useLocation } from 'wouter';
import { useQueryClient } from '@tanstack/react-query';
import { normalizeJoinCodeInput } from '@/lib/family-code';
import { clearPendingJoinCode, resolveInitialJoinCode } from '@/lib/family-invite';
import { getUserDisplayName } from '@/lib/user-display-name';
import { useToast } from '@/hooks/use-toast';
import { userFamiliesQueryKey } from '@/hooks/use-family-status';
import { getApiErrorMessage, maxLengthInputProps } from '@/lib/api-error';

export default function FamilySetup() {
  const [, setLocation] = useLocation();
  const { user, session, signOut } = useAuth();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [activeTab, setActiveTab] = useState('create');
  const redirectTimerRef = useRef<number | null>(null);

  const [familyName, setFamilyName] = useState('');
  const [familyCode, setFamilyCode] = useState('');

  useEffect(() => () => {
    if (redirectTimerRef.current !== null) {
      window.clearTimeout(redirectTimerRef.current);
    }
  }, []);

  const scheduleFamiliesRedirect = () => {
    if (redirectTimerRef.current !== null) {
      window.clearTimeout(redirectTimerRef.current);
    }
    redirectTimerRef.current = window.setTimeout(() => {
      redirectTimerRef.current = null;
      setLocation("/families");
    }, 1500);
  };

  useEffect(() => {
    const code = resolveInitialJoinCode(window.location.search, user);
    if (!code) {
      return;
    }

    setFamilyCode(code);
    setActiveTab('join');
    clearPendingJoinCode();
  }, []);

  const handleCreateFamily = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    setSuccess('');

    try {
      const response = await fetch('/api/families', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session?.access_token}`,
        },
        body: JSON.stringify({ name: familyName.trim() }),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.message || "Kon familie niet aanmaken.");
      }

      const { family } = await response.json();
      setSuccess(`Familie "${family.name}" aangemaakt! Familie code: ${family.code}`);

      queryClient.invalidateQueries({ queryKey: userFamiliesQueryKey(user?.id ?? null) });

      scheduleFamiliesRedirect();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Kon familie niet aanmaken.'));
    } finally {
      setLoading(false);
    }
  };

  const handleJoinFamily = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    setSuccess('');

    try {
      const response = await fetch('/api/families/join', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session?.access_token}`,
        },
        body: JSON.stringify({ code: familyCode.trim() }),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.message || 'Kon niet bij familie voegen.');
      }

      const { family } = await response.json();
      setSuccess(`Welkom bij familie "${family.name}"!`);

      queryClient.invalidateQueries({ queryKey: userFamiliesQueryKey(user?.id ?? null) });

      scheduleFamiliesRedirect();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Kon niet bij familie voegen.'));
    } finally {
      setLoading(false);
    }
  };

  const handleSignOut = async () => {
    await signOut();
  };

  return (
    <main className="entry-screen">
      <Card className="entry-panel">
        <CardHeader className="p-4 sm:px-7">
          <WelcomeMark />
          <h1 className="text-2xl font-bold leading-tight tracking-tight">Familie Setup</h1>
          <CardDescription className="leading-relaxed">
            {activeTab === "join"
              ? "Met je uitnodigingscode krijg je toegang tot de lijsten van je familie."
              : "Begin met je eigen lijst. Je kunt later familieleden uitnodigen met je familiecode."}
          </CardDescription>
        </CardHeader>
        <CardContent className="p-4 pt-0 sm:px-7">
          <Tabs value={activeTab} onValueChange={tab => { setError(""); setActiveTab(tab); }} className="w-full">
            <TabsList className="grid h-auto min-h-11 w-full grid-cols-2">
              <TabsTrigger value="create" disabled={loading || !!success} className="min-h-11 min-w-0 px-1 text-xs min-[380px]:text-sm">
                <Plus className="mr-1 hidden h-4 w-4 min-[350px]:block" />
                Nieuwe Familie
              </TabsTrigger>
              <TabsTrigger value="join" disabled={loading || !!success} className="min-h-11 min-w-0 px-1 text-xs min-[380px]:text-sm">
                <Key className="mr-1 hidden h-4 w-4 min-[350px]:block" />
                Familie Joinen
              </TabsTrigger>
            </TabsList>

            <TabsContent value="create" className="mt-5">
              <form onSubmit={handleCreateFamily} className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="familyName">Familie Naam</Label>
                  <Input
                    id="familyName"
                    type="text"
                    placeholder="Familie Jansen"
                    value={familyName}
                    onChange={(e) => setFamilyName(e.target.value)}
                    required
                    {...maxLengthInputProps(100, toast)}
                  />
                  <p className="text-sm text-muted-foreground">
                    Iedereen in je familie ziet deze naam.
                  </p>
                </div>

                <Button type="submit" className="h-12 w-full font-semibold" disabled={loading || !familyName.trim() || !!success}>
                  {loading ? 'Bezig...' : 'Familie Aanmaken'}
                </Button>
              </form>
            </TabsContent>

            <TabsContent value="join" className="mt-5">
              <form onSubmit={handleJoinFamily} className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="familyCode">Familie Code</Label>
                  <Input
                    id="familyCode"
                    type="text"
                    inputMode="numeric"
                    className="text-center font-mono text-lg tracking-[0.3em]"
                    pattern="[0-9]{6}"
                    placeholder="123456"
                    value={familyCode}
                    onChange={(e) => setFamilyCode(normalizeJoinCodeInput(e.target.value))}
                    maxLength={6}
                    required
                  />
                  <p className="text-sm text-muted-foreground">
                    Vraag de beheerder om de code van zes cijfers.
                  </p>
                </div>

                <Button type="submit" className="h-12 w-full font-semibold" disabled={loading || familyCode.length !== 6 || !!success}>
                  {loading ? 'Bezig...' : 'Bij Familie Voegen'}
                </Button>
              </form>
            </TabsContent>
          </Tabs>

          {error && (
            <Alert variant="destructive" className="mt-4">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          {success && (
            <Alert className="mt-4 border-green-500/30 bg-green-500/10">
              <AlertDescription className="text-green-700 dark:text-green-300">
                {success}
              </AlertDescription>
            </Alert>
          )}
          <div className="mt-5 flex items-center justify-between gap-2 border-t pt-2">
            <span className="min-w-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">
              Ingelogd als: {getUserDisplayName(user)}
            </span>
            <Button variant="ghost" className="shrink-0 px-2" onClick={handleSignOut}>
              <LogOut className="h-4 w-4" />
              Uitloggen
            </Button>
          </div>
        </CardContent>
      </Card>
    </main>
  );
}
