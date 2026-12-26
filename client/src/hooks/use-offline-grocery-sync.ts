import { useCallback, useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { GroceryItem } from "@shared/schema";
import { apiRequest, getActiveUserId } from "@/lib/queryClient";
import { CHANGE_TIMEOUT_MS } from "@/lib/list-change";
import { getCachedGroceryItems } from "@/lib/offline-grocery-cache";
import { applyQueuedGroceryMutations, type GroceryItemsResult } from "@/lib/offline-grocery-pending";
import {
  enqueueGroceryMutation,
  groceryValues,
  inspectGroceryQueue,
  newTemporaryId,
  resolveGroceryConflict,
  type ConflictAction,
  type GroceryConflict,
  type GroceryValues,
  type OfflineGroceryMutationInput,
  queuePrefix,
  recoverLegacyGroceryQueue,
  replayGroceryMutationQueue,
} from "@/lib/offline-grocery-queue";

type GroceryItemsQueryCache = GroceryItemsResult | undefined;

export interface AddItemOptions {
  priceCents?: number | null;
  barcode?: string | null;
  notes?: string;
  quantity?: string;
  unit?: string;
}

interface UseOfflineGrocerySyncOptions {
  familyId: string | null | undefined;
  isOnline: boolean;
  isOfflineData: boolean;
  refetch: () => unknown;
  userId: string;
  userLabel: string;
  canReplay?: boolean;
}

function groceryItemsQueryKey(familyId: string | null | undefined) {
  return ["/api/grocery-items", familyId] as const;
}

function mapGroceryItemsQueryData(
  items: GroceryItemsQueryCache,
  mapItems: (items: GroceryItem[]) => GroceryItem[],
): GroceryItem[] {
  return Object.assign(mapItems(items ?? []), {
    isOfflineData: items?.isOfflineData ?? false,
  });
}

export function useOfflineGrocerySync({
  familyId,
  isOfflineData,
  isOnline,
  refetch,
  userId,
  userLabel,
  canReplay = true,
}: UseOfflineGrocerySyncOptions) {
  const queryClient = useQueryClient();
  const [queuedMutationCount, setQueuedMutationCount] = useState(0);
  const [conflicts, setConflicts] = useState<GroceryConflict[]>([]);
  const [isSyncingQueuedChanges, setIsSyncingQueuedChanges] = useState(false);
  const [syncFailed, setSyncFailed] = useState(false);
  const [legacyQueueNotice, setLegacyQueueNotice] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);
  const retrySync = useCallback(() => setRetryCount((count) => count + 1), []);

  const refreshQueuedMutationCount = useCallback(() => {
    if (!familyId || !userId) {
      setQueuedMutationCount(0);
      setConflicts(previous => previous.length ? [] : previous);
      return;
    }

    const snapshot = inspectGroceryQueue(familyId, userId);
    setQueuedMutationCount(snapshot.ready.length);
    setConflicts(previous => previous.length === snapshot.conflicts.length && previous.every((conflict, index) => {
      const current = snapshot.conflicts[index];
      return current.id === conflict.id && current.entries.length === conflict.entries.length &&
        current.entries.every((entry, i) => entry.clientMutationId === conflict.entries[i].clientMutationId);
    }) ? previous : snapshot.conflicts);
  }, [familyId, userId]);

  const resolveConflict = useCallback(async (
    conflict: GroceryConflict, action: ConflictAction, server?: GroceryItem,
  ) => {
    const first = conflict.entries[0];
    if (!familyId || !isOnline || isOfflineData || !canReplay || first.familyId !== familyId ||
        first.userId !== userId || getActiveUserId() !== userId) return false;
    const resolved = await resolveGroceryConflict(conflict, action, server);
    if (getActiveUserId() !== userId) return false;
    refreshQueuedMutationCount();
    if (!resolved || action === "discard") void refetch();
    return resolved;
  }, [familyId, userId, canReplay, isOnline, isOfflineData, refreshQueuedMutationCount, refetch]);

  useEffect(() => {
    if (!familyId || !userId || !canReplay || isOfflineData || !isOnline || getActiveUserId() !== userId) {
      setLegacyQueueNotice(null);
      return;
    }
    const { recovered, needsReview } = recoverLegacyGroceryQueue(familyId, userId);
    setLegacyQueueNotice(needsReview
      ? "Sommige oudere wijzigingen op dit apparaat konden niet veilig worden gekoppeld of opnieuw verzonden. Controleer je lijst en vul ontbrekende items zelf aan."
      : null);
    if (recovered) {
      refreshQueuedMutationCount();
      queryClient.setQueryData(groceryItemsQueryKey(familyId), (old: GroceryItemsQueryCache) =>
        old && mapGroceryItemsQueryData(old, items => applyQueuedGroceryMutations(familyId, items, userId)));
    }
  }, [familyId, userId, canReplay, isOnline, isOfflineData, queryClient, refreshQueuedMutationCount]);

  useEffect(() => {
    refreshQueuedMutationCount();
    if (!familyId || !userId) return;
    const prefix = queuePrefix(familyId, userId);
    const onStorage = (event: StorageEvent) => {
      if (event.key && !event.key.startsWith(prefix)) return;
      if (getActiveUserId() !== userId) return;
      refreshQueuedMutationCount();
      if (!isOnline || isOfflineData) {
        const snapshot = getCachedGroceryItems(familyId, userId);
        if (snapshot) {
          queryClient.setQueryData(groceryItemsQueryKey(familyId), (old: GroceryItemsQueryCache) =>
            old && mapGroceryItemsQueryData(old, () => applyQueuedGroceryMutations(familyId, snapshot, userId)));
        }
      }
      if (isOnline && canReplay && (!event.newValue || event.newValue.includes('"conflict":')) &&
          inspectGroceryQueue(familyId, userId).ready.length === 0) void refetch();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [refreshQueuedMutationCount, familyId, userId, canReplay, isOnline, isOfflineData, queryClient, refetch]);

  const hasPending = queuedMutationCount > 0;
  useEffect(() => {
    if (!familyId || !userId || !canReplay || !isOnline || isOfflineData || !hasPending) {
      setIsSyncingQueuedChanges(false);
      setSyncFailed(false);
      return;
    }

    let isActive = true;

    const syncQueuedChanges = async () => {
      setIsSyncingQueuedChanges(true);
      setSyncFailed(false);

      const request = (method: string, url: string, data?: unknown) => {
        if (!isActive || getActiveUserId() !== userId) throw new Error("Sync cancelled");
        return apiRequest(method, url, data, AbortSignal.timeout(CHANGE_TIMEOUT_MS));
      };
      try {
        // Replay another batch if new edits arrived while awaiting a response.
        while (isActive && getActiveUserId() === userId) {
          const result = await replayGroceryMutationQueue(familyId, request, userId);
          if (!isActive || getActiveUserId() !== userId) return;
          if (result.failed || !result.remaining) {
            setSyncFailed(result.failed);
            await refetch();
            if (isActive && getActiveUserId() === userId) {
              const { ready } = inspectGroceryQueue(familyId, userId);
              refreshQueuedMutationCount();
              if (!result.failed && ready.length) continue;
            }
            break;
          }
        }
      } catch {
        if (isActive) setSyncFailed(true);
      } finally {
        if (isActive) setIsSyncingQueuedChanges(false);
      }
    };

    void syncQueuedChanges();

    return () => {
      isActive = false;
    };
  }, [familyId, userId, canReplay, isOfflineData, isOnline, hasPending, refetch, retryCount, refreshQueuedMutationCount]);

  const shouldQueue = !isOnline || isOfflineData || hasPending;

  // Each function skips the queue while online. Callers force it when a request
  // could not reach the server. `sentAs` is the ID that add was sent with.
  const queueAddItem = useCallback(
    (name: string, options?: AddItemOptions & { listId?: string | null }, sentAs?: string): boolean => {
      if ((!shouldQueue && !sentAs) || !familyId) {
        return false;
      }

      // Avoid collisions when two tabs add an item in the same millisecond.
      const tempId = newTemporaryId();
      enqueueGroceryMutation(familyId, {
        type: "add",
        payload: {
          tempId,
          name,
          ...options,
          quantity: options?.quantity ?? null,
          unit: options?.unit ?? null,
          notes: options?.notes ?? null,
          addedBy: userId,
          addedByName: userLabel,
          completed: false,
        },
      }, userId, undefined, sentAs);
      queryClient.setQueryData(groceryItemsQueryKey(familyId), (old: GroceryItemsQueryCache) => {
        return mapGroceryItemsQueryData(old, items => applyQueuedGroceryMutations(familyId, items, userId));
      });
      refreshQueuedMutationCount();
      return true;
    },
    [familyId, queryClient, refreshQueuedMutationCount, shouldQueue, userId, userLabel],
  );

  const queueChange = useCallback(
    (id: number, force: boolean, mutation: OfflineGroceryMutationInput, mapItems: (items: GroceryItem[]) => GroceryItem[]): boolean => {
      if ((!shouldQueue && !force && id >= 0) || !familyId) {
        return false;
      }

      // This throws when storage is full. Only show changes that were saved.
      enqueueGroceryMutation(familyId, mutation, userId);
      queryClient.setQueryData(groceryItemsQueryKey(familyId), (old: GroceryItemsQueryCache) =>
        mapGroceryItemsQueryData(old, mapItems));
      refreshQueuedMutationCount();
      return true;
    },
    [familyId, queryClient, refreshQueuedMutationCount, shouldQueue, userId],
  );

  const queueToggleItem = useCallback((item: GroceryItem, force = false): boolean => {
    const { id } = item;
    const completed = !item.completed;
    return queueChange(id, force, { type: "toggle", before: groceryValues(item), payload: { id, completed } },
      items => items.map(entry => entry.id === id ? { ...entry, completed } : entry));
  }, [queueChange]);

  const queueUpdateItem = useCallback((
    id: number, updates: Partial<GroceryValues>, before: GroceryValues, force = false,
  ): boolean => queueChange(id, force, { type: "edit", before, payload: { id, updates } },
    items => items.map(entry => entry.id === id ? { ...entry, ...updates } : entry)), [queueChange]);

  const queueDeleteItem = useCallback((item: GroceryItem, force = false): boolean => {
    const { id } = item;
    return queueChange(id, force, { type: "delete", before: groceryValues(item), payload: { id } },
      items => items.filter(entry => entry.id !== id));
  }, [queueChange]);

  return {
    conflicts,
    resolveConflict,
    legacyQueueNotice,
    queuedMutationCount,
    isSyncingQueuedChanges,
    syncFailed,
    retrySync,
    queueAddItem,
    queueToggleItem,
    queueUpdateItem,
    queueDeleteItem,
  };
}
