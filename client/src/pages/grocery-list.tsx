import { useState, useCallback, useMemo, useEffect, useRef, lazy, Suspense } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocation, useParams } from "wouter";
import { apiRequest, getActiveUserId } from "@/lib/queryClient";
import { trackUsage } from "@/lib/usage";
import { getCachedGroceryItems, setCachedGroceryItems } from "@/lib/offline-grocery-cache";
import { applyQueuedGroceryMutations } from "@/lib/offline-grocery-pending";
import { changedValues, expectedValues, groceryValues, newMutationId, type GroceryValues } from "@/lib/offline-grocery-queue";
import { GroceryConflictReview } from "@/components/grocery-conflict-review";
import { GroceryItem, InsertGroceryItem } from "@shared/schema";
import { useGroceryItems } from "@/hooks/use-grocery-items";
import { useGroceryHistory } from "@/hooks/use-grocery-history";
import { useFamilyMemberNames } from "@/hooks/use-family-member-names";
import { applyMemberNamesToGroceryItems, looksLikeAuthUserId } from "@/lib/family-member-names";
import { GroceryItemComponent, GroceryItemDeleteSource, GroceryItemEditValues } from "@/components/grocery-item";
import { AddItemForm, ADD_ITEM_INPUT_ID } from "@/components/add-item-form";
import { ListPicker, familyIcons } from "@/components/list-picker";
import { ShoppingModeControls, useShoppingMode } from "@/components/shopping-mode";
import { useShopping } from "@/hooks/use-shopping";
import { usePresence } from "@/hooks/use-presence";
import { buildPriceHints, PriceHints } from "@/lib/price-hints";
import { brusselsDate } from "@shared/product";
import { formatEuro } from "@/lib/euro";
import { listEstimate, categoryFor } from "@/lib/shopping-insights";
const ShoppingTools = lazy(() => import("@/components/shopping-tools"));
const SortableGroceryList = lazy(() =>
  import("@/components/sortable-grocery-list").then((module) => ({
    default: module.SortableGroceryList,
  })),
);
import { sortGroceryItems } from "@/lib/grocery-item-sort";
import { DeleteAllConfirmationDialog } from "@/components/delete-all-confirmation-dialog";
import { DeleteConfirmationDialog } from "@/components/delete-confirmation-dialog";
import { recordSwipeDeleteWarningShown, shouldShowSwipeDeleteWarning } from "@/lib/swipe-delete-warning";
import { UserMenu } from "@/components/user-menu";
import { FamilySwitcher } from "@/components/family-switcher";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useWebSocket } from "@/hooks/use-websocket";
import { useAuth } from "@/hooks/use-auth";
import { useFamilyStatus } from "@/hooks/use-family-status";
import { useCurrentFamily } from "@/hooks/use-current-family";
import { useToast } from "@/hooks/use-toast";
import { toastApiError } from "@/lib/api-error";
import { ConnectionError, sendListChange } from "@/lib/list-change";
import { playCheckoffFeedback } from "@/lib/checkoff-feedback";
import { usePullToRefresh } from "@/hooks/use-pull-to-refresh";
import { useRefetchOnVisibility } from "@/hooks/use-refetch-on-visibility";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { useOfflineGrocerySync } from "@/hooks/use-offline-grocery-sync";
import { Search, ShoppingCart, Trash2, RefreshCw, Users, CheckCircle, Circle, GripVertical, MoreVertical, Plus, X, ChevronDown, Undo2 } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";

type GroceryChange = GroceryItem | number;

const newBatch = () => ({ changes: [] as GroceryChange[], insertsOnly: true });

const deleteUrl = (item: GroceryItem) => `/api/grocery-items/${item.id}?familyId=${encodeURIComponent(item.familyId)}`;
const deleteBody = (item: GroceryItem) => ({ expected: expectedValues(groceryValues(item)) });
const offlineWriteError = "Wijziging niet opgeslagen. Controleer of er ruimte is op je apparaat en probeer het opnieuw.";

function mergeChanges(items: GroceryItem[], changes: GroceryChange[], familyId: string) {
  const byId = new Map(items.map((item) => [item.id, item]));
  for (const change of changes) {
    if (typeof change === "number") byId.delete(change);
    else if (change.familyId === familyId) {
      if (change.archivedAt) byId.delete(change.id);
      else byId.set(change.id, change);
    }
  }
  return Array.from(byId.values());
}

export default function GroceryList() {
  const [searchQuery, setSearchQuery] = useState("");
  const [showDeleteAllDialog, setShowDeleteAllDialog] = useState(false);
  const [swipeDeleteCandidate, setSwipeDeleteCandidate] = useState<GroceryItem | null>(null);
  const [historySuggestionsActive, setHistorySuggestionsActive] = useState(false);
  const [isReorderMode, setIsReorderMode] = useState(false);
  const [, setLocation] = useLocation();
  const params = useParams();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { user } = useAuth();
  const { allFamilies, isOfflineMembership, refetchFamilies } = useFamilyStatus();
  const { currentFamilyId, updateCurrentFamily } = useCurrentFamily();
  const currentFamily = allFamilies.find((family) => family.familyId === params.familyId);
  const familyId = currentFamily?.familyId;
  const isConnected = useOnlineStatus();
  const isOnline = isConnected && !isOfflineMembership;
  const [searchOpen, setSearchOpen] = useState(false);
  const searchButton = useRef<HTMLButtonElement>(null);
  const [showCompleted, setShowCompleted] = useState(true);
  const [pendingDeletes, setPendingDeletes] = useState<GroceryItem[]>([]);

  // The validated route drives every action. Storage is only a launch preference.
  useEffect(() => {
    if (familyId && currentFamilyId !== familyId) updateCurrentFamily(familyId);
  }, [familyId, currentFamilyId, updateCurrentFamily]);

  const {
    data: sourceItems, isLoading, refetch, isOfflineData, isError, isAccessDenied, hasData,
  } = useGroceryItems(familyId);
  const groceryError = isAccessDenied || isError || (hasData === false && !isLoading);
  const online = isOnline && !isOfflineData && !groceryError;
  const mode = useShoppingMode();
  const lists = useShopping(user?.id ?? "", familyId ?? "", online);
  const readFailed = groceryError || lists.revoked;
  const { shopping, listId } = lists;
  const listQuery = listId ? "?listId=" + encodeURIComponent(listId) : "";
  const FamilyIcon = familyIcons[shopping.icon] ?? ShoppingCart;
  const others = usePresence(online && !lists.revoked ? familyId : undefined, listId);
  const [activeTool, setActiveTool] = useState<string>();
  const openTool = (tool?: string) => {
    if (tool === "Scan") trackUsage("barcode_open");
    if (tool === "Budget") trackUsage("budget_open");
    if (tool === "Tips") trackUsage("tips_open");
    if (tool === "Prijzen") trackUsage("prices_open");
    setActiveTool(tool);
  };
  useEffect(() => setActiveTool(undefined), [familyId, listId]);
  const priceDay = brusselsDate();
  const hints = useMemo(() => buildPriceHints(shopping, priceDay), [shopping, priceDay]);
  const needsMemberNames = useMemo(() => sourceItems.some(
    (item) => !item.addedByName?.trim() && looksLikeAuthUserId(item.addedBy),
  ), [sourceItems]);
  const { memberNames } = useFamilyMemberNames(isOnline && !readFailed && needsMemberNames ? familyId : null);
  const { data: historyItems = [] } = useGroceryHistory(familyId, {
    enabled: (activeTool === "Tips" || activeTool === "Scan" || historySuggestionsActive) && online,
  });
  const items = useMemo(() => {
    const seen = new Set(pendingDeletes.map((entry) => entry.id));
    const visible = sourceItems.filter((item) => {
      if (item.familyId !== familyId || (item.listId ?? null) !== listId || item.archivedAt || seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    });
    return sortGroceryItems(applyMemberNamesToGroceryItems(visible, memberNames));
  }, [sourceItems, familyId, listId, pendingDeletes, memberNames]);

  const itemsRef = useRef(items);
  const historyItemsRef = useRef(historyItems);
  itemsRef.current = items;
  historyItemsRef.current = historyItems;

  // Visibility, network and Realtime often recover together. Share the same read.
  const resumeRequest = useRef<Promise<unknown> | null>(null);
  const resume = useCallback(async () => {
    if (!isOnline || !familyId || isAccessDenied) return;
    if (resumeRequest.current) return resumeRequest.current;
    const request = refetch({ cancelRefetch: false });
    resumeRequest.current = request;
    try {
      await request;
    } finally {
      resumeRequest.current = null;
    }
  }, [isOnline, familyId, isAccessDenied, refetch]);
  useRefetchOnVisibility(resume);
  useEffect(() => {
    if (isOfflineData && isOnline) void resume();
  }, [isOnline, isOfflineData, resume]);

  const {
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
  } = useOfflineGrocerySync({
    familyId,
    isOfflineData: isOfflineData || isOfflineMembership,
    isOnline,
    canReplay: !isOfflineMembership && !readFailed && !pendingDeletes.length,
    refetch,
    userId: user?.id || "",
    userLabel: user?.user_metadata?.name || user?.email || "Offline",
  });

  // A weak signal fires no "online" event when it recovers. Keep trying while
  // the list is open, so waiting changes don't depend on a tap.
  useEffect(() => {
    if (!isConnected || !(isOfflineMembership || isOfflineData || syncFailed)) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      if (isOfflineMembership) void refetchFamilies();
      else if (isOfflineData) void resume();
      else retrySync();
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [isConnected, isOfflineMembership, isOfflineData, syncFailed, refetchFamilies, resume, retrySync]);

  const isBlocked = useCallback((id: number) => {
    if (!conflicts.some(conflict => conflict.id === id)) return false;
    toast({ title: "Controleer eerst je offline wijziging bovenaan de lijst." });
    return true;
  }, [conflicts, toast]);

  const { isRefreshing, pullDistance, shouldShowIndicator } = usePullToRefresh({
    onRefresh: async () => { await resume(); },
    threshold: 80,
  });

  // Reorders and bulk edits can deliver many row events together. Reconcile
  // them in arrival order with a single storage write and at most one history refresh.
  const realtimeBatch = useRef(newBatch());
  const flushTimer = useRef<number>();
  useEffect(() => () => {
    window.clearTimeout(flushTimer.current);
    flushTimer.current = undefined;
    realtimeBatch.current = newBatch();
  }, [familyId, user?.id]);

  const saveConfirmed = (incoming?: GroceryChange[], isInsert = false) => {
    window.clearTimeout(flushTimer.current);
    flushTimer.current = undefined;
    const batch = realtimeBatch.current;
    const changes = incoming ? batch.changes.concat(incoming) : batch.changes;
    realtimeBatch.current = newBatch();
    if (!familyId || !user || getActiveUserId() !== user.id || isAccessDenied) return;
    const key = ["/api/grocery-items", familyId];
    const state = queryClient.getQueryState(key);
    if (!state || state.error) return;
    const cached = getCachedGroceryItems(familyId, user.id);
    // A single event cannot stand in for the initial full server snapshot.
    if (cached) {
      setCachedGroceryItems(familyId, mergeChanges(cached, changes, familyId), user.id);
    }
    queryClient.setQueryData<GroceryItem[] & { isOfflineData?: boolean }>(key, (old) => {
      if (!old) return undefined;
      const merged = mergeChanges(old, changes, familyId);
      return Object.assign(applyQueuedGroceryMutations(familyId, merged, user.id), {
        isOfflineData: old.isOfflineData ?? false,
      });
    });
    // Only new pending rows are safe to skip. An update can reopen an uncached purchase.
    if (batch.insertsOnly && (!incoming || isInsert) &&
      changes.every(change => typeof change !== "number" && change.completed === false && change.archivedAt == null)) {
      return;
    }
    void queryClient.invalidateQueries({ queryKey: ["/api/grocery-items", familyId, "history"] });
    // Unpriced edits do not change the spending ledger. A price removal
    // still needs to refresh it, even when the new price is null.
    const priced = new Set(cached?.filter(row => row.priceCents != null).map(row => row.id));
    if (changes.some(change => typeof change === "number" ? priced.has(change)
      : change.priceCents != null || priced.has(change.id))) {
      void queryClient.invalidateQueries({ queryKey: ["/api/shopping", familyId] });
    }
  };

  const bufferChange = (change: GroceryChange, isInsert = false) => {
    if (typeof change !== "number" && change.familyId !== familyId) return;
    realtimeBatch.current.changes.push(change);
    realtimeBatch.current.insertsOnly &&= isInsert;
    flushTimer.current ??= window.setTimeout(() => saveConfirmed(), 16);
  };
  const confirmItem = (item: GroceryItem) => saveConfirmed([item]);
  useWebSocket({
    familyId: isAccessDenied || lists.revoked || isOfflineMembership ? null : familyId,
    onResync: resume,
    onItemAdded: item => bufferChange(item, true),
    onItemUpdated: bufferChange,
    onItemDeleted: bufferChange,
  });

  // TanStack retains references to unchanged rows. Restore only rows still carrying
  // this optimistic update, so a failed request cannot erase a later edit or insert.
  const optimisticallyUpdate = async (update: (rows: GroceryItem[]) => GroceryItem[]) => {
    const key = ["/api/grocery-items", familyId];
    await queryClient.cancelQueries({ queryKey: key, exact: true });
    const before = queryClient.getQueryData<GroceryItem[]>(key);
    if (!before) return;
    const after = queryClient.setQueryData<GroceryItem[]>(key, update(before));
    if (!after) return;
    return () => {
      if (!user || getActiveUserId() !== user.id || queryClient.getQueryState(key)?.error) return;
      queryClient.setQueryData<GroceryItem[]>(key, (current) => {
        if (!current) return undefined;
        const optimistic = new Map(after.map(row => [row.id, row]));
        const latest = new Map(current.map(row => [row.id, row]));
        for (const row of before) {
          if (optimistic.get(row.id) !== row && latest.get(row.id) === optimistic.get(row.id)) {
            latest.set(row.id, row);
          }
        }
        return Array.from(latest.values());
      });
    };
  };

  const notifyWriteError = (error: Error, fallback: string) => {
    const status = (error as Error & { status?: number }).status;
    if (status === 404 || status === 409) {
      void refetch();
      toast({
        title: "De lijst is intussen gewijzigd",
        description: "Je wijziging is niet opgeslagen. Controleer het item en probeer het opnieuw.",
      });
      return;
    }
    toastApiError(toast, error, fallback);
  };

  // Send one change now, or save it for later when the server can't be reached.
  // The server recognises repeats, also when only its answer got lost.
  const sendOrQueue = async <T,>(send: () => Promise<T>, queue: () => boolean) => {
    try {
      return await send();
    } catch (error) {
      if (!(error instanceof ConnectionError)) throw error;
      let queued;
      try {
        queued = queue();
      } catch {
        throw new Error(offlineWriteError);
      }
      if (!queued) throw error;
      return undefined;
    }
  };

  // Add item mutation
  const addItemMutation = useMutation({
    mutationFn: async (data: InsertGroceryItem) => {
      const clientMutationId = newMutationId();
      const { name, listId, priceCents, barcode, quantity, unit, notes } = data;
      return sendOrQueue(
        () => sendListChange<GroceryItem | { id: number; deleted: true }>("POST", "/api/grocery-items", { ...data, familyId, clientMutationId }),
        () => queueAddItem(name, {
          ...(listId && { listId }), ...(priceCents != null && { priceCents }), ...(barcode && { barcode }),
          quantity: quantity ?? undefined, unit: unit ?? undefined, notes: notes ?? undefined,
        }, clientMutationId),
      );
    },
    onSuccess: item => {
      if (!item || "deleted" in item) return;
      saveConfirmed([item], true);
      trackUsage("item_added");
    },
    onError: (error) => {
      toastApiError(toast, error, "Kon item niet toevoegen. Probeer het opnieuw.");
    },
  });

  // Toggle item mutation
  const toggleItemMutation = useMutation({
    // Without `item` this reopens an archived purchase, which can't wait in the queue.
    mutationFn: ({ id, completed, item }: { id: number; completed: boolean; item?: GroceryItem }) => sendOrQueue(
      () => sendListChange<GroceryItem>("PATCH", `/api/grocery-items/${id}`, {
        completed, familyId, ...(item && { expected: { completed: !completed, archivedAt: null } }),
      }),
      () => !!item && queueToggleItem(item, true),
    ),
    onMutate: ({ id, completed }) => optimisticallyUpdate(rows =>
      rows.map(row => row.id === id ? { ...row, completed } : row)
    ),
    onSuccess: (item, { completed }) => {
      if (!item) return;
      confirmItem(item);
      if (completed) trackUsage("item_checked");
    },
    onError: (err, _variables, rollback) => {
      rollback?.();
      notifyWriteError(err, "Kon item niet bijwerken. Probeer het opnieuw.");
    },
  });

  // Edit item mutation
  const editItemMutation = useMutation({
    mutationFn: ({ id, updates, before }: { id: number; updates: Partial<GroceryValues>; before: GroceryValues }) => sendOrQueue(
      () => sendListChange<GroceryItem>("PATCH", `/api/grocery-items/${id}`, {
        ...updates, familyId, expected: expectedValues(before, updates),
      }),
      () => queueUpdateItem(id, updates, before, true),
    ),
    onMutate: ({ id, updates }) => optimisticallyUpdate(rows =>
      rows.map(row => row.id === id ? { ...row, ...updates } : row)
    ),
    onSuccess: item => { if (item) confirmItem(item); },
    onError: (err, _variables, rollback) => {
      rollback?.();
      notifyWriteError(err, "Kon item niet bewerken. Probeer het opnieuw.");
    },
  });

  // Delete item mutation
  const deleteItemMutation = useMutation({
    mutationFn: (item: GroceryItem) => sendOrQueue(
      () => sendListChange("DELETE", deleteUrl(item), deleteBody(item)).then(() => item.id),
      () => queueDeleteItem(item, true),
    ),
    onMutate: ({ id }) => optimisticallyUpdate(rows => rows.filter(row => row.id !== id)),
    onSuccess: (id) => { if (id !== undefined) saveConfirmed([id]); },
    onError: (err, _variables, rollback) => {
      rollback?.();
      notifyWriteError(err, "Kon item niet verwijderen. Probeer het opnieuw.");
    },
  });

  // Delete all items mutation
  const deleteAllItemsMutation = useMutation({
    mutationFn: async () => {
      const response = await apiRequest("DELETE", `/api/grocery-items/delete-all/${familyId}${listQuery}`);
      return response.json();
    },
    onMutate: () => optimisticallyUpdate(rows => rows.filter(row => (row.listId ?? null) !== listId)),
    onSuccess: (response) => {
      setShowDeleteAllDialog(false);
      if (familyId && user && getActiveUserId() === user.id) {
        const cached = getCachedGroceryItems(familyId, user.id) ?? [];
        setCachedGroceryItems(familyId, cached.filter(row => (row.listId ?? null) !== listId), user.id);
        void refetch();
      }
      void queryClient.invalidateQueries({ queryKey: ["/api/grocery-items", familyId, "history"] });
      const archivedCount = response.archivedCount ?? 0;
      const deletedCount = response.deletedCount ?? 0;
      const description = archivedCount > 0
        ? `${deletedCount} openstaande items verwijderd. ${archivedCount} afgevinkte items bewaard in je geschiedenis.`
        : `${deletedCount} items verwijderd van de lijst`;
      toast({
        title: "Lijst gewist",
        description,
      });
    },
    onError: (err, _variables, rollback) => {
      rollback?.();
      setShowDeleteAllDialog(false);
      toastApiError(toast, err, "Kon lijst niet wissen. Probeer het opnieuw.");
    },
  });

  // Mark all items as completed mutation
  const markAllCompletedMutation = useMutation({
    mutationFn: async () => {
      const response = await apiRequest("PATCH", `/api/grocery-items/mark-all-completed/${familyId}${listQuery}`);
      return response.json();
    },
    onMutate: () => optimisticallyUpdate(rows => rows.map(row => (row.listId ?? null) === listId ? { ...row, completed: true } : row)),
    onSuccess: (response) => saveConfirmed(response.items),
    onError: (err, _variables, rollback) => {
      rollback?.();
      toastApiError(toast, err, "Kon items niet markeren. Probeer het opnieuw.");
    },
  });

  // Mark all items as pending mutation
  const markAllPendingMutation = useMutation({
    mutationFn: async () => {
      const response = await apiRequest("PATCH", `/api/grocery-items/mark-all-pending/${familyId}${listQuery}`);
      return response.json();
    },
    onMutate: () => optimisticallyUpdate(rows => rows.map(row => (row.listId ?? null) === listId ? { ...row, completed: false } : row)),
    onSuccess: (response) => saveConfirmed(response.items),
    onError: (err, _variables, rollback) => {
      rollback?.();
      toastApiError(toast, err, "Kon items niet markeren. Probeer het opnieuw.");
    },
  });

  // Reorder items mutation
  const reorderItemsMutation = useMutation({
    mutationFn: async (orderedIds: number[]) => {
      const response = await apiRequest("PATCH", "/api/grocery-items/reorder", { familyId, orderedIds, ...(listId && { listId }) });
      return response.json() as Promise<{ items: GroceryItem[] }>;
    },
    onMutate: (orderedIds) => optimisticallyUpdate(rows => {
      const order = new Map(orderedIds.map((id, index) => [id, index]));
      return rows.map(row => order.has(row.id) ? { ...row, sortOrder: order.get(row.id)! } : row);
    }),
    onSuccess: (response) => {
      saveConfirmed(response.items);
    },
    onError: (err, _variables, rollback) => {
      rollback?.();
      toastApiError(toast, err, "Kon volgorde niet opslaan. Probeer het opnieuw.");
    },
  });

  const filteredItems = useMemo(() => {
    const query = searchQuery.trim().toLocaleLowerCase("nl");
    const pending: GroceryItem[] = [];
    const completed: GroceryItem[] = [];
    for (const item of items) {
      if (query && !item.name.toLocaleLowerCase("nl").includes(query)) continue;
      (item.completed ? completed : pending).push(item);
    }
    return { pending, completed };
  }, [items, searchQuery]);

  // Stats
  const stats = useMemo(() => {
    const total = items.length;
    const completed = items.filter((item) => item.completed).length;
    const remaining = total - completed;
    const completionPercent = total > 0 ? Math.round((completed / total) * 100) : 0;
    
    return { total, completed, remaining, completionPercent };
  }, [items]);

  const { mutate: toggle, mutateAsync: reactivate } = toggleItemMutation;
  const { mutateAsync: edit } = editItemMutation;
  const { mutate: remove } = deleteItemMutation;

  const notifyOfflineWriteError = useCallback(() => {
    toast({ title: "Offline opslaan mislukt", description: offlineWriteError, variant: "destructive" });
  }, [toast]);

  const handleAddItem = useCallback(async (
    name: string,
    addedBy: string,
    options?: { notes?: string; quantity?: string; unit?: string; priceCents?: number | null; barcode?: string | null },
  ) => {
    try {
      if (queueAddItem(name, listId ? { ...options, listId } : options)) return;
    } catch {
      // The form shows the message and retains the user's draft.
      throw new Error(offlineWriteError);
    }

    await addItemMutation.mutateAsync({ 
      name, 
      ...(listId && { listId }),
      ...(options?.priceCents != null && { priceCents: options.priceCents }),
      ...(options?.barcode && { barcode: options.barcode }),
      quantity: options?.quantity ?? null,
      unit: options?.unit ?? null,
      notes: options?.notes ?? null,
      completed: false,
      addedBy: user?.id || "" // Use current user's ID
    });
  }, [addItemMutation, queueAddItem, user?.id, listId]);

  const handleReactivateItem = useCallback(async (id: number) => {
    const activeItem = itemsRef.current.find((entry) => entry.id === id);
    const historyItem = historyItemsRef.current.find((entry) => entry.id === id);

    if (isBlocked(id) || (!activeItem && !historyItem)) {
      return;
    }

    const previous = activeItem ?? historyItem;
    if (previous && (activeItem || hints.label(previous))) {
      if (activeItem && !activeItem.completed) return;
      // Selecting a previous purchase creates a fresh line. Unchecking the
      // original instead would also remove its entry from monthly spending.
      return handleAddItem(previous.name, "Familie", {
        quantity: previous.quantity ?? undefined, unit: previous.unit ?? undefined,
        notes: previous.notes ?? undefined, barcode: previous.barcode,
      });
    }
    if ((historyItem?.listId ?? null) === listId) await reactivate({ id, completed: false });
  }, [handleAddItem, listId, reactivate, isBlocked, hints]);

  const handleToggleItem = useCallback((id: number) => {
    const item = itemsRef.current.find((entry) => entry.id === id);
    if (item && !isBlocked(id)) {
      let queued;
      try {
        queued = queueToggleItem(item);
      } catch {
        notifyOfflineWriteError();
        return;
      }

      if (!item.completed) {
        playCheckoffFeedback();
      }
      if (!queued) toggle({ id, completed: !item.completed, item });
    }
  }, [queueToggleItem, toggle, notifyOfflineWriteError, isBlocked]);

  const handleUpdateItem = useCallback(async (id: number, values: GroceryItemEditValues, original: GroceryItem) => {
    if (isBlocked(id)) throw new Error("Conflict");
    const before = groceryValues(original);
    const updates = changedValues(before, values);
    if (!Object.keys(updates).length) return;
    try {
      if (queueUpdateItem(id, updates, before)) return;
    } catch (error) {
      notifyOfflineWriteError();
      throw error;
    }

    await edit({ id, updates, before });
  }, [edit, queueUpdateItem, notifyOfflineWriteError, isBlocked]);

  // Hide pending rows locally. Undo never needs to recreate a deleted server row.
  // Explicit navigation commits for this family. Account changes and loss of
  // access only unmount the list, so they never initiate writes.
  const performDeleteItem = useCallback((item: GroceryItem) => {
    setPendingDeletes((previous) => [...previous, item]);
  }, []);
  const commitDeletes = useRef((_leaving?: boolean) => {});
  commitDeletes.current = (leaving = false) => {
    if (readFailed || !pendingDeletes.length) return;
    try {
      for (const item of pendingDeletes) {
        if (item.familyId !== familyId || !sourceItems.some((row) => row.id === item.id)) continue;
        // The app may be gone before a request finishes. Save the delete first,
        // then let the browser finish sending it so others see it right away.
        if (queueDeleteItem(item, leaving)) {
          if (leaving && isOnline && item.id > 0) {
            void apiRequest("DELETE", deleteUrl(item), deleteBody(item), undefined, { keepalive: true }).catch(() => undefined);
          }
        } else if (item.id > 0) remove(item);
      }
    } catch {
      notifyOfflineWriteError();
    }
    setPendingDeletes([]);
  };
  const finishDeletes = useCallback(() => commitDeletes.current(), []);
  useEffect(() => {
    if (!pendingDeletes.length || readFailed) return;
    const timer = window.setTimeout(finishDeletes, 6_000);
    const leave = () => commitDeletes.current(true);
    // Phones often close a hidden app without firing "pagehide".
    const onVisibility = () => { if (document.visibilityState === "hidden") leave(); };
    window.addEventListener("popstate", finishDeletes, true);
    window.addEventListener("pagehide", leave);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pagehide", leave);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("popstate", finishDeletes, true);
    };
  }, [pendingDeletes, readFailed, finishDeletes]);

  const handleDeleteItem = useCallback((item: GroceryItem, source: GroceryItemDeleteSource) => {
    if (isBlocked(item.id)) return;
    // Swipe deletes are easy to trigger by accident: warn once per 60 minutes.
    if (source === "swipe" && shouldShowSwipeDeleteWarning(user?.id || "")) {
      setSwipeDeleteCandidate(item);
      return;
    }

    performDeleteItem(item);
  }, [performDeleteItem, user?.id, isBlocked]);

  const handleConfirmSwipeDelete = useCallback(() => {
    if (!swipeDeleteCandidate) {
      return;
    }

    recordSwipeDeleteWarningShown(user?.id || "");
    performDeleteItem(swipeDeleteCandidate);
    setSwipeDeleteCandidate(null);
  }, [performDeleteItem, swipeDeleteCandidate, user?.id]);

  const handleDeleteAll = useCallback(() => {
    setShowDeleteAllDialog(true);
  }, []);

  const handleConfirmDeleteAll = useCallback(() => {
    deleteAllItemsMutation.mutate();
  }, [deleteAllItemsMutation]);

  const handleMarkAllCompleted = useCallback(() => {
    if (itemsRef.current.some((item) => !item.completed)) {
      playCheckoffFeedback();
    }
    markAllCompletedMutation.mutate();
  }, [markAllCompletedMutation]);

  const handleMarkAllPending = useCallback(() => {
    markAllPendingMutation.mutate();
  }, [markAllPendingMutation]);

  const handleSwitchFamily = useCallback((newFamilyId: string) => {
    if (newFamilyId === familyId) {
      return;
    }

    finishDeletes();
    updateCurrentFamily(newFamilyId);
    setLocation(`/grocery-list/${newFamilyId}`);
  }, [familyId, finishDeletes, updateCurrentFamily, setLocation]);

  const focusAddItemInput = useCallback(() => {
    document.getElementById(ADD_ITEM_INPUT_ID)?.focus();
  }, []);

  const handleReorderItems = useCallback((orderedIds: number[]) => {
    if (!isOnline || isOfflineData || reorderItemsMutation.isPending) {
      return;
    }

    reorderItemsMutation.mutate(orderedIds);
  }, [isOfflineData, isOnline, reorderItemsMutation]);

  const canBulkEdit = isOnline && !isOfflineData && !pendingDeletes.length && !queuedMutationCount && !conflicts.length;
  const estimate = useMemo(() => listEstimate(items, hints.estimate), [items, hints]);
  const canReorderItems = canBulkEdit && !searchQuery && !mode.shoppingMode;
  const departments = useMemo(() => {
    const groups = new Map<string, GroceryItem[]>();
    if (mode.shoppingMode) for (const item of filteredItems.pending) {
      const label = categoryFor(item.name);
      if (!groups.has(label)) groups.set(label, []);
      groups.get(label)!.push(item);
    }
    return Array.from(groups);
  }, [filteredItems.pending, mode.shoppingMode]);

  useEffect(() => {
    if (!canReorderItems) {
      setIsReorderMode(false);
    }
  }, [canReorderItems]);

  if (isLoading) {
    return (
      <div className="max-w-md mx-auto bg-background min-h-screen shadow-lg">
        <div className="bg-primary text-white p-6 sticky top-0 z-50 shadow-md">
          <div className="flex items-center justify-between">
            <div className="flex items-center space-x-3">
              <ShoppingCart className="text-2xl" />
              <div>
                <h1 className="text-xl font-semibold">
                  {currentFamily?.familyName || 'Familie Boodschappenlijst'}
                </h1>
              </div>
            </div>
          </div>
        </div>
        <div className="p-6 space-y-6">
          <Skeleton className="h-14 w-full rounded-xl" />
          <Skeleton className="h-8 w-full" />
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-20 w-full rounded-xl" />
          ))}
        </div>
      </div>
    );
  }

  // Show families page if no family selected
  if (!familyId) {
    return (
      <div className="max-w-md mx-auto bg-background min-h-screen shadow-lg">
        <div className="bg-primary text-white p-6 sticky top-0 z-50 shadow-md">
          <h1 className="text-xl font-semibold">Geen familie geselecteerd</h1>
        </div>
        <div className="p-6 text-center">
          <Users className="w-12 h-12 mx-auto text-muted-foreground mb-4" />
          <p className="text-muted-foreground mb-4">Selecteer een familie om de boodschappenlijst te bekijken.</p>
          <Button onClick={() => setLocation("/families")}>
            Ga naar Families
          </Button>
        </div>
      </div>
    );
  }

  if (readFailed) {
    return (
      <main className="mx-auto max-w-md space-y-4 p-6 text-center">
        <h1 className="text-xl font-semibold">{currentFamily?.familyName}</h1>
        <p role="alert">
          {isAccessDenied || lists.revoked
            ? "Je hebt geen toegang meer tot deze lijst."
            : !isOnline
              ? "Je bent offline. Er is nog geen opgeslagen lijst voor deze familie."
              : "De boodschappenlijst kon niet worden geladen."}
        </p>
        <div className="flex flex-wrap justify-center gap-2">
          {!isAccessDenied && !lists.revoked && (
            <Button className="min-h-11" onClick={() => void (isOnline ? resume() : refetchFamilies())}>Opnieuw proberen</Button>
          )}
          <Button className="min-h-11" variant="outline" onClick={() => setLocation("/families")}>
            Alle families
          </Button>
        </div>
      </main>
    );
  }

  return (
    <PriceHints.Provider value={hints}>
    <div data-family-color={shopping.color} className="max-w-md mx-auto bg-background min-h-screen min-h-[100dvh] shadow-lg relative">
      {/* Pull to refresh indicator */}
      {shouldShowIndicator && (
        <div 
          className="absolute top-0 left-0 right-0 z-40 flex items-center justify-center pt-4 transition-all duration-300"
          style={{
            transform: `translateY(${isRefreshing ? '0px' : `-${Math.max(0, 60 - pullDistance)}px`})`,
            opacity: isRefreshing ? 1 : Math.min(1, pullDistance / 40),
          }}
        >
          <div className="bg-card rounded-full p-3 shadow-lg border border-border">
            <RefreshCw className={`w-5 h-5 text-primary ${isRefreshing ? 'animate-spin' : ''}`} />
          </div>
        </div>
      )}

      {/* Header with better mobile spacing */}
      <header 
        className="bg-primary text-white px-4 pb-2 sticky top-0 z-30 shadow-md sm:px-6"
        style={{ paddingTop: 'max(8px, env(safe-area-inset-top))' }}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3 sm:gap-4">
            <FamilyIcon aria-hidden className="h-6 w-6 shrink-0" />
            <div className="min-w-0">
              <h1 className="line-clamp-2 break-words text-lg font-semibold leading-tight sm:text-xl">
                {currentFamily?.familyName || 'Familie Boodschappenlijst'}
              </h1>
              <FamilySwitcher
                families={allFamilies}
                currentFamilyId={familyId}
                onSwitch={handleSwitchFamily}
              />
            </div>
          </div>
          <div className="flex shrink-0">
            <Button
              ref={searchButton}
              variant="ghost"
              size="icon"
              className="h-11 w-11 hover:bg-white/20 hover:text-white"
              aria-expanded={searchOpen}
              aria-label={searchOpen ? "Zoeken sluiten" : "Zoeken"}
              onClick={() => {
                setSearchOpen(!searchOpen);
                setSearchQuery("");
              }}
            >
              {searchOpen ? <X /> : <Search />}
            </Button>
            <UserMenu openTool={openTool} currentFamily={currentFamily} isOfflineMembership={isOfflineMembership} beforeNavigate={finishDeletes} />
          </div>
        </div>
        {searchOpen && (
          <div className="relative mt-2 text-foreground">
            <Input
              autoFocus
              type="text"
              placeholder="Zoek in boodschappenlijst..."
              aria-label="Zoek in boodschappenlijst"
              value={searchQuery}
              onChange={(e) => { setSearchQuery(e.target.value); setShowCompleted(true); }}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setSearchQuery("");
                  setSearchOpen(false);
                  searchButton.current?.focus();
                }
              }}
              className="h-11 rounded-xl bg-background pr-12 text-base"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                aria-label="Zoekopdracht wissen"
                className="absolute right-0 top-0 flex h-11 w-11 items-center justify-center rounded-xl text-muted-foreground hover:text-foreground"
              >
                <X className="h-5 w-5" />
              </button>
            )}
          </div>
        )}
        {pendingDeletes.length > 0 && (
          <div role="status" className="mt-2 flex items-center justify-between gap-2 rounded-lg bg-background pl-3 text-sm text-foreground">
            <span className="truncate">
              {pendingDeletes.length === 1 ? pendingDeletes[0].name : `${pendingDeletes.length} items`} verwijderd
            </span>
            <Button variant="ghost" className="min-h-11 shrink-0 px-3" onClick={() => setPendingDeletes([])}>
              <Undo2 className="h-4 w-4" />
              Ongedaan maken
            </Button>
          </div>
        )}
      </header>

      <section aria-label="Lijst en winkelmodus" className="space-y-1 px-3 py-2 sm:px-5">
        <div className="flex flex-wrap items-center justify-between gap-1">
          {!mode.shoppingMode && <div className="min-w-0 flex-1">
            <ListPicker shopping={shopping} listId={listId} admin={currentFamily?.role === "admin"}
              online={online && !lists.error} act={lists.act} select={id => {
                finishDeletes();
                setSearchQuery(""); setIsReorderMode(false);
                lists.select(id);
              }} />
          </div>}
          <ShoppingModeControls {...mode} />
        </div>
        {others > 0 && <p role="status" className="px-2 text-xs font-medium text-muted-foreground">
          {others === 1 ? "1 ander gezinslid winkelt mee" : others + " andere gezinsleden winkelen mee"}
        </p>}
        {lists.error && online && <button className="min-h-11 text-sm underline" onClick={() => void lists.retry()}>
          Lijsten opnieuw laden
        </button>}
        {items.length > 0 && (mode.shoppingMode || estimate.unknown < items.length) && <div className="flex flex-wrap items-baseline justify-between gap-x-2 px-2 py-1 text-sm">
          <span className="font-semibold">{estimate.unknown === items.length
            ? "Nog geen prijzen" : "Geschat totaal " + formatEuro(estimate.total)}</span>
          {estimate.unknown > 0 && <span className="text-xs text-muted-foreground">{estimate.unknown} zonder prijs</span>}
        </div>}
        <div>
          <Suspense fallback={<Skeleton className="h-12 w-full rounded-xl" />}>
            <ShoppingTools active={activeTool} setActive={openTool} shoppingMode={mode.shoppingMode}
              key={user?.id + "/" + familyId + "/" + (listId ?? "default")} userId={user?.id}
              familyId={familyId ?? undefined} items={items} history={historyItems} listId={listId} shopping={shopping}
              admin={currentFamily?.role === "admin" && !lists.loading}
              onAdd={input => handleAddItem(input.name, "Familie", {
                quantity: input.quantity ?? undefined, unit: input.unit ?? undefined, notes: input.notes ?? undefined,
                priceCents: input.priceCents, barcode: input.barcode,
              })} onAction={lists.act} online={online && !lists.error} />
          </Suspense>
        </div>
      </section>
      {legacyQueueNotice && (
        <p role="status" className="border-b bg-muted px-4 py-3 text-sm sm:px-6">{legacyQueueNotice}</p>
      )}
      {conflicts.map(conflict => (
        <GroceryConflictReview
          key={conflict.entries[0].clientMutationId}
          conflict={conflict}
          server={sourceItems.find(row => row.id === conflict.id && row.familyId === familyId && !row.archivedAt)}
          disabled={!isOnline || isOfflineData || isSyncingQueuedChanges || !!pendingDeletes.length}
          resolve={resolveConflict}
        />
      ))}
      {(!isOnline || isOfflineData || queuedMutationCount > 0 || isSyncingQueuedChanges || syncFailed) ? (
        <div role={syncFailed ? "alert" : "status"} className="px-4 py-3 border-b border-amber-500/30 bg-amber-500/10 text-sm text-amber-800 dark:text-amber-200 sm:px-6">
          {isSyncingQueuedChanges ? "Wij synchroniseren je wijzigingen..." : null}
          {!isSyncingQueuedChanges && syncFailed && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>Sommige wijzigingen konden nog niet worden gesynchroniseerd.</span>
              <Button variant="outline" className="min-h-11" onClick={retrySync}>Opnieuw proberen</Button>
            </div>
          )}
          {!isSyncingQueuedChanges && !syncFailed && !isOnline
            ? "Je bent offline. Wij synchroniseren je wijzigingen zodra je weer online bent."
            : null}
          {!isSyncingQueuedChanges && !syncFailed && isOnline && isOfflineData
            ? "We kunnen de server niet bereiken. Je ziet opgeslagen gegevens; wijzigingen worden later gesynchroniseerd."
            : null}
          {!isSyncingQueuedChanges && !syncFailed && isOnline && !isOfflineData && queuedMutationCount > 0
            ? "Er staan wijzigingen klaar om te synchroniseren."
            : null}
          {isOfflineMembership && (
            <button type="button" className="block min-h-11 font-medium underline" onClick={() => void refetchFamilies()}>
              Verbinding controleren
            </button>
          )}
        </div>
      ) : null}

      {items.length > 0 && (
        <div className="flex items-center gap-3 border-b border-primary/20 bg-primary/10 px-4 py-2 sm:px-6">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center justify-between gap-x-2 text-sm">
              <span className="font-semibold text-foreground">
                {stats.completed} van {stats.total} klaar
              </span>
              <span className={stats.remaining === 0 ? "font-semibold text-primary dark:text-green-400" : "font-medium text-orange-800 dark:text-orange-300"}>
                {stats.remaining === 0 ? "Alles afgevinkt" : `${stats.remaining} te gaan`}
              </span>
            </div>
            <div
              className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-background"
              role="progressbar"
              aria-label="Voortgang boodschappen"
              aria-valuemin={0}
              aria-valuemax={stats.total}
              aria-valuenow={stats.completed}
            >
              <div
                className="h-full rounded-full bg-primary transition-all duration-300"
                style={{ width: `${stats.completionPercent}%` }}
              />
            </div>
          </div>
          {!mode.shoppingMode && <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm" className="min-h-11 rounded-lg px-3">
                <MoreVertical className="w-4 h-4 mr-2" />
                Acties
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-56">
              <DropdownMenuItem
                onSelect={handleMarkAllCompleted}
                disabled={markAllCompletedMutation.isPending || !canBulkEdit}
              >
                <CheckCircle className="w-4 h-4 mr-2 text-green-600" />
                Alles afvinken
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={handleMarkAllPending}
                disabled={markAllPendingMutation.isPending || !canBulkEdit}
              >
                <Circle className="w-4 h-4 mr-2 text-orange-600" />
                Nog te kopen
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onSelect={handleDeleteAll}
                disabled={!canBulkEdit}
                className="text-red-600 focus:text-red-600"
              >
                <Trash2 className="w-4 h-4 mr-2" />
                Wis alles
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>}
        </div>
      )}

      <main className={mode.shoppingMode ? "pb-8" : undefined}>
        {items.length === 0 && pendingDeletes.length ? null : items.length === 0 ? (
          <div className="p-8 text-center text-muted-foreground sm:p-12">
            <ShoppingCart className="w-20 h-20 mx-auto mb-6 text-muted-foreground/60" />
            <h2 className="text-xl font-semibold mb-3 text-foreground">Geen boodschappen</h2>
            <p className="text-base mb-6">Voeg je eerste item toe om te beginnen. Iedereen in je familie ziet de lijst meteen.</p>
            <Button onClick={() => {
              if (!mode.shoppingMode) return focusAddItemInput();
              mode.setShoppingMode(false);
              requestAnimationFrame(focusAddItemInput);
            }}>
              <Plus className="w-4 h-4 mr-2" />
              Voeg je eerste item toe
            </Button>
          </div>
        ) : (
          <>
            {/* Pending Items */}
            {filteredItems.pending.length > 0 && (
              <div className="px-4 py-2 sm:px-6">
                <div className="mb-2 flex items-center justify-between gap-3">
                  <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider">
                    Nog te kopen ({filteredItems.pending.length})
                  </h2>
                  {filteredItems.pending.length > 1 && !searchQuery && !mode.shoppingMode ? (
                    <Button
                      type="button"
                      variant={isReorderMode ? "secondary" : "ghost"}
                      size="sm"
                      className="min-h-11 shrink-0 px-3"
                      onClick={() => setIsReorderMode((active) => !active)}
                      disabled={!canReorderItems || reorderItemsMutation.isPending}
                      aria-pressed={isReorderMode}
                    >
                      <GripVertical className="h-4 w-4" />
                      {isReorderMode ? "Klaar" : "Volgorde"}
                    </Button>
                  ) : null}
                </div>
                {mode.shoppingMode ? departments.map(([label, rows]) => (
                  <section key={label} className="mb-5 space-y-2">
                    <h3 className="family-ink font-semibold">{label}</h3>
                    {rows.map(item => <GroceryItemComponent key={item.id} item={item} shoppingMode
                      onToggle={handleToggleItem} onDelete={handleDeleteItem} onUpdate={handleUpdateItem} />)}
                  </section>
                )) : isReorderMode && canReorderItems ? (
                  <Suspense
                    fallback={
                      // Reserve the full height (4rem rows with 0.5rem gaps), but only
                      // animate a screenful while the drag controls load.
                      <div
                        className="space-y-2"
                        aria-busy="true"
                        aria-label="Lijst laden"
                        style={{ minHeight: `${filteredItems.pending.length * 4.5 - 0.5}rem` }}
                      >
                        {filteredItems.pending.slice(0, 12).map((item) => (
                          <Skeleton key={item.id} className="h-16 w-full rounded-xl" />
                        ))}
                      </div>
                    }
                  >
                    <SortableGroceryList
                      items={filteredItems.pending}
                      onReorder={handleReorderItems}
                      onToggle={handleToggleItem}
                      onDelete={handleDeleteItem}
                      onUpdate={handleUpdateItem}
                      disabled={reorderItemsMutation.isPending}
                    />
                  </Suspense>
                ) : (
                  <div className="space-y-2">
                    {filteredItems.pending.map((item) => (
                      <GroceryItemComponent
                        key={item.id}
                        item={item}
                        onToggle={handleToggleItem}
                        onDelete={handleDeleteItem}
                        onUpdate={handleUpdateItem}
                      />
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Completed Items */}
            {filteredItems.completed.length > 0 && (
              <div className="border-t border-border px-4 py-2 sm:px-6">
                <h2>
                  <button
                    className="flex min-h-11 w-full items-center justify-between text-sm font-semibold uppercase tracking-wider text-muted-foreground"
                    aria-expanded={showCompleted}
                    onClick={() => setShowCompleted((shown) => !shown)}
                  >
                    Afgevinkt ({filteredItems.completed.length})
                    <ChevronDown className={`h-5 w-5 transition-transform ${showCompleted ? "rotate-180" : ""}`} />
                  </button>
                </h2>
                {showCompleted && (
                  <div className="space-y-2">
                    {filteredItems.completed.map((item) => (
                      <GroceryItemComponent
                        shoppingMode={mode.shoppingMode}
                        key={item.id}
                        item={item}
                        onToggle={handleToggleItem}
                        onDelete={handleDeleteItem}
                        onUpdate={handleUpdateItem}
                      />
                    ))}
                  </div>
                )}
              </div>
            )}

            {searchQuery && filteredItems.pending.length === 0 && filteredItems.completed.length === 0 && (
              <div className="p-8 text-center text-muted-foreground sm:p-12">
                <Search className="w-20 h-20 mx-auto mb-6 text-muted-foreground/60" />
                <h3 className="text-xl font-medium mb-3">Geen resultaten</h3>
                <p role="status" className="break-words text-base mb-6">Geen items gevonden voor "{searchQuery}"</p>
                <Button variant="outline" onClick={() => setSearchQuery("")}>
                  <X className="w-4 h-4 mr-2" />
                  Wis zoekopdracht
                </Button>
              </div>
            )}
          </>
        )}
      </main>

      {/* Add Item Form */}
      {!mode.shoppingMode && <AddItemForm key={listId ?? "default"}
        onScan={() => openTool("Scan")}
        onWeekly={id => lists.act({ action: "added", id })}
        shopping={shopping} listId={listId}
        onAddItem={handleAddItem}
        onReactivateItem={handleReactivateItem}
        isLoading={addItemMutation.isPending}
        existingItems={items}
        historyItems={online && !pendingDeletes.length ? historyItems.filter(item => (item.listId ?? null) === listId) : []}
        onSuggestionsActiveChange={setHistorySuggestionsActive}
      />}

      {/* Swipe Delete Confirmation Dialog */}
      <DeleteConfirmationDialog
        item={swipeDeleteCandidate}
        isOpen={swipeDeleteCandidate !== null}
        onClose={() => setSwipeDeleteCandidate(null)}
        onConfirm={handleConfirmSwipeDelete}
        isLoading={deleteItemMutation.isPending}
      />

      {/* Delete All Confirmation Dialog */}
      <DeleteAllConfirmationDialog
        isOpen={showDeleteAllDialog}
        onClose={() => setShowDeleteAllDialog(false)}
        onConfirm={handleConfirmDeleteAll}
        isLoading={deleteAllItemsMutation.isPending}
        itemCount={items.length}
      />
    </div>
    </PriceHints.Provider>
  );
}
