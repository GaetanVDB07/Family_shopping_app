import { useState, useEffect, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { ShoppingAction, ShoppingData } from "@shared/shopping";
import { apiRequest, getActiveUserId } from "@/lib/queryClient";
import { emptyShopping, listCacheKey, readLists } from "@/lib/shopping-lists";
import { purgeOfflineGroceryFamily } from "@/lib/offline-grocery-cache";
import { clearFamilySnapshot } from "@/lib/family-snapshot";

export function useShopping(userId: string, familyId: string, online: boolean) {
  const client = useQueryClient();
  const saved = useMemo(() => readLists(userId, familyId), [userId, familyId]);
  const [selected, select] = useState(saved.selected);
  const endpoint = "/api/shopping/" + familyId;
  const queryKey = ["/api/shopping", familyId];
  const query = useQuery<ShoppingData>({
    queryKey,
    queryFn: async ({ signal }) => {
      // On older browsers apiRequest can still cancel on logout. React Query
      // discards cancelled reads even when fetch itself has to finish.
      const cancel = typeof AbortSignal.any === "function" ? signal : undefined;
      const data: ShoppingData = await (await apiRequest("GET", endpoint, undefined, cancel, {
        revalidate: client.getQueryData(queryKey),
      })).json();
      if (!Array.isArray(data?.lists) || !Array.isArray(data.recurring) || !Array.isArray(data.purchases)) {
        throw new Error("Ongeldige lijstgegevens");
      }
      return data;
    },
    enabled: Boolean(userId && familyId && online),
    staleTime: 30_000,
    refetchInterval: online ? 120_000 : false,
  });
  const revoked = (query.error as { status?: number } | null)?.status === 403;
  // A new fallback would invalidate price hints for every row on each offline checkoff.
  const shopping = useMemo(() => {
    if (revoked) return emptyShopping();
    return query.data ?? emptyShopping(saved.lists);
  }, [revoked, query.data, saved.lists]);
  const listId = shopping.lists.some(list => list.id === selected) ? selected : null;
  useEffect(() => {
    if (!userId || !familyId || getActiveUserId() !== userId) return;
    if (revoked) {
      clearFamilySnapshot(userId);
      purgeOfflineGroceryFamily(familyId, userId);
      void client.invalidateQueries({ queryKey: ["/api/user/families", userId] });
      void client.invalidateQueries({ queryKey: ["/api/grocery-items", familyId] });
      return;
    }
    try {
      localStorage.setItem(listCacheKey(userId, familyId), JSON.stringify({ lists: shopping.lists, selected: listId }));
    } catch { /* The full list remains usable online. */ }
  }, [userId, familyId, shopping.lists, listId, revoked, client]);
  const act = async (input: ShoppingAction) => {
    let updated: ShoppingData;
    try {
      updated = await (await apiRequest("POST", endpoint, input)).json();
    } catch (error) {
      if ((input.action === "recordReceipt" || input.action === "correctReceipt" || input.action === "favoriteStores") && (error as { status?: number })?.status === 409 &&
          getActiveUserId() === userId) {
        await Promise.all([client.invalidateQueries({ queryKey }),
          client.invalidateQueries({ queryKey: ["/api/grocery-items", familyId] })]);
      }
      throw error;
    }
    if (getActiveUserId() !== userId) return;
    await client.cancelQueries({ queryKey });
    client.setQueryData(queryKey, updated);
    if (input.action === "correctReceipt" || (input.action === "recordReceipt" && input.totalCents)) {
      await client.invalidateQueries({ queryKey: ["/api/grocery-items", familyId] });
      if (updated.duplicateReceipt) throw Object.assign(new Error("Kasticket al verwerkt"), {
        duplicateReceipt: true, receiptConflict: updated.receiptConflict,
      });
    }
    if (input.action === "createList") {
      const match = updated.lists.find(list => list.name === input.name.trim());
      if (match) select(match.id);
    }
  };
  return { shopping, listId, select, act, revoked, loading: query.isPending, error: query.isError, retry: query.refetch };
}
