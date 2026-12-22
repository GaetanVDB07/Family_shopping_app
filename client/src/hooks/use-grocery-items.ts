import { QueryClient, useQuery } from "@tanstack/react-query";
import { apiRequest, getActiveUserId } from "@/lib/queryClient";
import { useAuth } from "./use-auth";
import { clearFamilySnapshot } from "@/lib/family-snapshot";
import {
  getCachedGroceryItems,
  purgeOfflineGroceryFamily,
  purgeGrocerySnapshots,
  setCachedGroceryItems,
} from "@/lib/offline-grocery-cache";
import { CHANGE_TIMEOUT_MS } from "@/lib/list-change";
import { applyQueuedGroceryMutations } from "@/lib/offline-grocery-pending";
import { GroceryItem } from "@shared/schema";

type GroceryItemsResult = GroceryItem[] & { isOfflineData?: boolean };
const EMPTY: GroceryItem[] = [];

function withOfflineFlag(
  items: GroceryItem[],
  isOfflineData: boolean,
): GroceryItemsResult {
  return Object.assign([...items], { isOfflineData });
}

function isAuthorizationError(error: unknown): boolean {
  const status = (error as { status?: unknown })?.status;
  return status === 401 || status === 403;
}

export async function fetchGroceryItems(familyId: string, userId: string, signal?: AbortSignal): Promise<GroceryItemsResult> {
  const assertCurrent = () => {
    if (!userId || userId !== getActiveUserId() || signal?.aborted) {
      throw new DOMException("Grocery request cancelled", "AbortError");
    }
  };
  assertCurrent();
  try {
    const response = await apiRequest(
      "GET",
      `/api/grocery-items/${familyId}`,
      undefined,
      // With a saved list, don't keep the shopper waiting on a weak signal.
      getCachedGroceryItems(familyId, userId) ? AbortSignal.timeout(CHANGE_TIMEOUT_MS) : undefined,
    );
    const items = (await response.json()) as GroceryItem[];
    assertCurrent();
    setCachedGroceryItems(familyId, items, userId);
    return withOfflineFlag(applyQueuedGroceryMutations(familyId, items, userId), false);
  } catch (error) {
    assertCurrent();
    if (isAuthorizationError(error)) {
      clearFamilySnapshot(userId);
      if ((error as { status: number }).status === 403) {
        purgeOfflineGroceryFamily(familyId, userId);
      } else {
        // An expired session should not destroy the owner's unsent work.
        purgeGrocerySnapshots(userId);
      }
      throw error;
    }

    const cachedItems = getCachedGroceryItems(familyId, userId);
    if (cachedItems) {
      return withOfflineFlag(
        applyQueuedGroceryMutations(familyId, cachedItems, userId),
        true,
      );
    }

    throw error;
  }
}

export function groceryItemsQueryOptions(familyId: string, userId: string) {
  return {
    queryKey: ["/api/grocery-items", familyId] as const,
    queryFn: ({ signal }: { signal?: AbortSignal } = {}) => fetchGroceryItems(familyId, userId, signal),
    staleTime: 60_000,
  };
}

export function prefetchGroceryItems(queryClient: QueryClient, familyId: string, userId: string) {
  return queryClient.prefetchQuery(groceryItemsQueryOptions(familyId, userId));
}

export function useGroceryItems(familyId: string | null | undefined) {
  const userId = useAuth().user?.id;
  const query = useQuery<GroceryItemsResult>({
    queryKey: ["/api/grocery-items", familyId ?? null],
    queryFn: async ({ signal }: { signal?: AbortSignal } = {}) => {
      if (!familyId || !userId) {
        return withOfflineFlag([], false);
      }

      return fetchGroceryItems(familyId, userId, signal);
    },
    enabled: !!familyId && !!userId,
    initialData: () => {
      if (!familyId || !userId) {
        return undefined;
      }

      const cachedItems = getCachedGroceryItems(familyId, userId);
      if (!cachedItems) {
        return undefined;
      }

      return withOfflineFlag(
        applyQueuedGroceryMutations(familyId, cachedItems, userId),
        true,
      );
    },
    // Treat persisted data as a fast visual snapshot, then refresh it in the
    // background instead of blocking the list behind the network request.
    initialDataUpdatedAt: 0,
    // Realtime and the visibility-resync hook keep this high-traffic query fresh
    // without adding a second focus-triggered request.
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });

  const isAccessDenied = isAuthorizationError(query.error);
  const data = isAccessDenied || !familyId || !userId ? undefined : query.data;
  return {
    data: data ?? EMPTY,
    hasData: data !== undefined,
    isAccessDenied,
    isOfflineData: data?.isOfflineData ?? false,
    isLoading: query.isLoading,
    isFetching: query.isFetching,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}
