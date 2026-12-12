import { useCallback, useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { GroceryItem } from "@shared/schema";
import type { GroceryItemEditValues } from "@/components/grocery-item";
import { apiRequest, getActiveUserId } from "@/lib/queryClient";
import {
  enqueueGroceryMutation,
  getQueuedGroceryMutations,
  queuePrefix,
  removeQueuedAddMutation,
  replayGroceryMutationQueue,
  updateQueuedAddMutation,
} from "@/lib/offline-grocery-queue";

type GroceryItemsQueryCache = (GroceryItem[] & { isOfflineData?: boolean }) | undefined;

interface AddItemOptions {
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
  const [isSyncingQueuedChanges, setIsSyncingQueuedChanges] = useState(false);
  const [syncFailed, setSyncFailed] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const retrySync = useCallback(() => setRetryCount((count) => count + 1), []);

  const refreshQueuedMutationCount = useCallback(() => {
    if (!familyId || !userId) {
      setQueuedMutationCount(0);
      return;
    }

    setQueuedMutationCount(getQueuedGroceryMutations(familyId, userId).length);
  }, [familyId, userId]);

  useEffect(() => {
    refreshQueuedMutationCount();
    if (!familyId || !userId) return;
    const prefix = queuePrefix(familyId, userId);
    const onStorage = (event: StorageEvent) => {
      if (event.key && !event.key.startsWith(prefix)) return;
      refreshQueuedMutationCount();
      if (!event.newValue && isOnline && canReplay && getActiveUserId() === userId &&
          getQueuedGroceryMutations(familyId, userId).length === 0) void refetch();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [refreshQueuedMutationCount, familyId, userId, canReplay, isOnline, refetch]);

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

      const request: typeof apiRequest = (...args) => {
        if (!isActive || getActiveUserId() !== userId) throw new Error("Sync cancelled");
        return apiRequest(...args);
      };
      try {
        // Replay another batch if new edits arrived while awaiting a response.
        while (isActive && getActiveUserId() === userId) {
          const result = await replayGroceryMutationQueue(familyId, request, userId);
          if (!isActive || getActiveUserId() !== userId) return;
          setQueuedMutationCount(result.remaining);
          if (result.failed || !result.remaining) {
            setSyncFailed(result.failed);
            void refetch();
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
  }, [familyId, userId, canReplay, isOfflineData, isOnline, hasPending, refetch, retryCount]);

  const shouldQueue = !isOnline || isOfflineData || hasPending;

  const queueAddItem = useCallback(
    (name: string, options?: AddItemOptions): boolean => {
      if (!shouldQueue || !familyId) {
        return false;
      }

      // Avoid collisions when two tabs add an item in the same millisecond.
      const tempId = -(Date.now() * 1024 + Math.floor(Math.random() * 1024));
      const offlineItem: GroceryItem = {
        id: tempId,
        name,
        quantity: options?.quantity ?? null,
        unit: options?.unit ?? null,
        notes: options?.notes ?? null,
        completed: false,
        addedBy: userLabel,
        addedByName: userLabel,
        familyId,
        addedAt: new Date(),
        sortOrder: 0,
        completedAt: null,
        archivedAt: null,
        createdAt: new Date(),
      };

      enqueueGroceryMutation(familyId, {
        type: "add",
        payload: {
          tempId,
          name,
          quantity: options?.quantity ?? null,
          unit: options?.unit ?? null,
          notes: options?.notes ?? null,
          addedBy: userId,
          addedByName: userLabel,
          completed: false,
        },
      }, userId);
      queryClient.setQueryData(groceryItemsQueryKey(familyId), (old: GroceryItemsQueryCache) => {
        return mapGroceryItemsQueryData(old, (oldItems) => [...oldItems, offlineItem]);
      });
      refreshQueuedMutationCount();
      return true;
    },
    [familyId, queryClient, refreshQueuedMutationCount, shouldQueue, userId, userLabel],
  );

  const queueToggleItem = useCallback(
    (item: GroceryItem): boolean => {
      if ((!shouldQueue && item.id >= 0) || !familyId) {
        return false;
      }

      const completed = !item.completed;
      const updatedQueuedAdd =
        item.id < 0 && updateQueuedAddMutation(familyId, item.id, { completed }, userId);

      if (!updatedQueuedAdd) {
        enqueueGroceryMutation(familyId, {
          type: "toggle",
          payload: { id: item.id, completed },
        }, userId);
      }

      queryClient.setQueryData(groceryItemsQueryKey(familyId), (old: GroceryItemsQueryCache) => {
        return mapGroceryItemsQueryData(old, (oldItems) =>
          oldItems.map((entry) => (entry.id === item.id ? { ...entry, completed } : entry)),
        );
      });

      refreshQueuedMutationCount();
      return true;
    },
    [familyId, queryClient, refreshQueuedMutationCount, shouldQueue, userId],
  );

  const queueUpdateItem = useCallback(
    (id: number, updates: GroceryItemEditValues): boolean => {
      if ((!shouldQueue && id >= 0) || !familyId) {
        return false;
      }

      const updatedQueuedAdd = id < 0 && updateQueuedAddMutation(familyId, id, updates, userId);

      if (!updatedQueuedAdd) {
        enqueueGroceryMutation(familyId, {
          type: "edit",
          payload: { id, updates },
        }, userId);
      }

      queryClient.setQueryData(groceryItemsQueryKey(familyId), (old: GroceryItemsQueryCache) => {
        return mapGroceryItemsQueryData(old, (oldItems) =>
          oldItems.map((entry) => (entry.id === id ? { ...entry, ...updates } : entry)),
        );
      });

      refreshQueuedMutationCount();
      return true;
    },
    [familyId, queryClient, refreshQueuedMutationCount, shouldQueue, userId],
  );

  const queueDeleteItem = useCallback(
    (item: GroceryItem): boolean => {
      if ((!shouldQueue && item.id >= 0) || !familyId) {
        return false;
      }

      const removedQueuedAdd =
        item.id < 0 && removeQueuedAddMutation(familyId, item.id, userId);

      if (!removedQueuedAdd) {
        enqueueGroceryMutation(familyId, {
          type: "delete",
          payload: { id: item.id },
        }, userId);
      }

      queryClient.setQueryData(groceryItemsQueryKey(familyId), (old: GroceryItemsQueryCache) => {
        return mapGroceryItemsQueryData(old, (oldItems) =>
          oldItems.filter((entry) => entry.id !== item.id),
        );
      });

      refreshQueuedMutationCount();
      return true;
    },
    [familyId, queryClient, refreshQueuedMutationCount, shouldQueue, userId],
  );

  return {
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
