import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from './use-auth';
import { seedBootstrapGroceryItems } from '@/lib/bootstrap-cache';
import { clearFamilySnapshot, readFamilySnapshot, saveFamilySnapshot } from '@/lib/family-snapshot';
import { purgeGrocerySnapshots, purgeOfflineGroceryFamily } from '@/lib/offline-grocery-cache';
import { queuedGroceryFamilies } from '@/lib/offline-grocery-queue';
import type { AppBootstrapData } from '@shared/schema';

export type FamilyStatus = AppBootstrapData & { offline?: boolean };

export function userFamiliesQueryKey(userId: string | null) {
  return ['/api/user/families', userId] as const;
}

const familyIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function bootstrapUrl(userId: string, routeFamilyId?: string) {
  const preferredFamilyId = routeFamilyId && familyIdPattern.test(routeFamilyId)
    ? routeFamilyId
    : localStorage.getItem(`currentFamilyId:${userId}`);
  return preferredFamilyId
    ? `/api/bootstrap?familyId=${encodeURIComponent(preferredFamilyId)}`
    : '/api/bootstrap';
}

export function useFamilyStatus(routeFamilyId?: string) {
  const { user, session } = useAuth();
  const queryClient = useQueryClient();
  const userId = user?.id ?? null;
  const queryKey = userFamiliesQueryKey(userId);

  const {
    data: bootstrapData,
    isLoading: queryLoading,
    isSuccess,
    error,
    refetch,
  } = useQuery<FamilyStatus>({
    queryKey,
    queryFn: async ({ signal }) => {
      if (!user || !session) {
        return { families: [], primaryFamilyId: null, groceryItems: [] };
      }

      const previous = queryClient.getQueryData<FamilyStatus>(queryKey);
      // Subsequent checks refresh membership only. The list owns resume/reconnect reads.
      const offlineFallback = () => {
        const families = readFamilySnapshot(user.id);
        if (!families.length) throw new Error('Geen opgeslagen families beschikbaar.');
        return { families, primaryFamilyId: null, groceryItems: [], offline: true };
      };
      if (!navigator.onLine) return offlineFallback();
      let response: Response;
      try {
        response = await fetch(previous ? '/api/user/families' : bootstrapUrl(user.id, routeFamilyId), {
          signal,
          headers: { Authorization: `Bearer ${session.access_token}` },
        });
      } catch (error) {
        if (signal.aborted) throw error;
        return offlineFallback();
      }
      if (response.status === 401 || response.status === 403) {
        clearFamilySnapshot(user.id);
        purgeGrocerySnapshots(user.id);
        throw new Error('Je sessie kon niet worden gecontroleerd');
      }
      if (response.status >= 500) return offlineFallback();
      if (!response.ok) throw new Error('Families konden niet worden opgehaald');
      const body = await response.json();
      signal.throwIfAborted();
      const data: AppBootstrapData = previous
        ? { families: body, primaryFamilyId: null, groceryItems: [] }
        : body;
      if (!Array.isArray(data.families) || data.families.some(f => typeof f?.familyId !== 'string' || !f.familyId)) {
        throw new Error('Ongeldige familiegegevens');
      }
      const ids = new Set(data.families.map(f => f.familyId));
      // Signing out or expiring a snapshot doesn't erase unsent operations.
      // A fresh successful membership response can confirm revocations later.
      const knownFamilies = queuedGroceryFamilies(user.id);
      for (const family of previous?.families ?? readFamilySnapshot(user.id)) knownFamilies.add(family.familyId);
      for (const familyId of Array.from(knownFamilies)) {
        if (ids.has(familyId)) continue;
        purgeOfflineGroceryFamily(familyId, user.id);
        for (const resource of ['/api/grocery-items', '/api/family', '/api/family/details', '/api/shopping']) {
          queryClient.removeQueries({ queryKey: [resource, familyId] });
        }
      }
      saveFamilySnapshot(user.id, data.families);
      if (data.primaryFamilyId && ids.has(data.primaryFamilyId)) {
        seedBootstrapGroceryItems(queryClient, data.primaryFamilyId, data.groceryItems ?? [], user.id);
      }
      return data;
    },
    enabled: !!user && !!session,
    staleTime: 60_000,
    refetchOnWindowFocus: true,
    networkMode: 'always',
    refetchOnReconnect: 'always',
    retry: false,
  });

  const waitingForSession = Boolean(user && !session);
  const familiesLoading = waitingForSession || queryLoading;
  const familyDataReady = !user || (!waitingForSession && isSuccess);
  const families = bootstrapData?.families ?? [];
  const primaryFamily = families[0] ?? null;

  return {
    isOfflineMembership: bootstrapData?.offline === true,
    familyMembership: primaryFamily
      ? {
          id: primaryFamily.familyId,
          name: primaryFamily.familyName,
          code: primaryFamily.familyCode,
          role: primaryFamily.role,
          joinedAt: primaryFamily.joinedAt,
        }
      : null,
    loading: familiesLoading,
    error: error?.message || null,
    familyError: error?.message || null,
    familyDataReady,
    refetchFamilies: refetch,
    hasFamily: families.length > 0,
    allFamilies: families,
    familiesLoading,
    hasFamilies: families.length > 0,
  };
}
