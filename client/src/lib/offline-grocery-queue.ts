import type { GroceryItem, InsertGroceryItem } from "@shared/schema";

export type GroceryValues = Pick<GroceryItem, "name" | "quantity" | "unit" | "notes" | "completed" | "priceCents" | "barcode" | "listId">;

export function groceryValues({ name, quantity, unit, notes, completed, priceCents, barcode, listId }: GroceryValues): GroceryValues {
  return { name, quantity, unit, notes, completed, priceCents, barcode, listId };
}

export function changedValues(before: GroceryValues, after: Partial<GroceryValues>): Partial<GroceryValues> {
  return Object.fromEntries(Object.entries(after).filter(([field, value]) =>
    before[field as keyof GroceryValues] !== value));
}

export function expectedValues(before: GroceryValues, updates?: Partial<GroceryValues>) {
  return {
    archivedAt: null,
    ...Object.fromEntries(Object.entries(before).filter(([key]) => key !== "listId" && (!updates || key in updates))),
  };
}

type QueuedAdd = Pick<InsertGroceryItem, "name" | "quantity" | "unit" | "notes" | "addedBy" | "listId" | "priceCents" | "barcode"> & {
  tempId: number;
  completed: boolean;
  addedByName?: string | null;
};

export type OfflineGroceryMutationInput = (
  | { type: "add"; payload: QueuedAdd }
  | { type: "toggle"; payload: { id: number; completed: boolean } }
  | {
      type: "edit";
      payload: {
        id: number;
        updates: Partial<GroceryValues>;
      };
    }
  | { type: "delete"; payload: { id: number } }
) & { before?: GroceryValues };

export type OfflineGroceryMutation = OfflineGroceryMutationInput & {
  clientMutationId: string;
  familyId: string;
  userId: string;
  createdAt: string;
  attempts: number;
  conflict?: "missing" | "changed" | "invalid" | "legacy";
  replaces?: string[];
};

export interface GroceryConflict {
  id: number;
  entries: OfflineGroceryMutation[];
}

export type ConflictAction = "discard" | "retry" | "copy";

export interface ReplayResult {
  replayed: number;
  remaining: number;
  failed: boolean;
}

type ApiRequestFn = (method: string, url: string, data?: unknown) => Promise<unknown>;
const legacyPrefix = "grocery-mutation-queue:v1:";

// Each operation has its own key. An acknowledgement can never clear another
// operation that arrived during a request. Unowned v1 queues stay isolated.
function ownerPrefix(userId: string) {
  return `grocery-mutation-queue:v2:${encodeURIComponent(userId)}:`;
}

export function queuePrefix(familyId: string, userId: string) {
  return ownerPrefix(userId) + encodeURIComponent(familyId) + ":";
}

function mutationKey(mutation: OfflineGroceryMutation) {
  return queuePrefix(mutation.familyId, mutation.userId) + mutation.clientMutationId;
}

function readMutation(key: string, familyId: string, userId: string): OfflineGroceryMutation | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const mutation = JSON.parse(raw) as OfflineGroceryMutation;
    if (mutation?.familyId !== familyId || mutation.userId !== userId ||
        typeof mutation.clientMutationId !== "string" || mutationKey(mutation) !== key ||
        typeof mutation.createdAt !== "string" || !Number.isFinite(Date.parse(mutation.createdAt)) ||
        !Number.isSafeInteger(mutation.attempts) || mutation.attempts < 0 ||
        !["add", "toggle", "edit", "delete"].includes(mutation.type) || !mutation.payload) {
      return null;
    }
    const id = mutation.type === "add" ? mutation.payload.tempId : mutation.payload.id;
    return Number.isSafeInteger(id) && id !== 0 ? mutation : null;
  } catch {
    return null;
  }
}

function keysWithPrefix(prefix: string): string[] {
  const keys: string[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(prefix)) keys.push(key);
    }
  } catch {
    // Private browsing may disable storage. Online lists can still work.
    return [];
  }
  return keys;
}

// Only v1 adds retained their author's account ID. An attempted v1 POST
// may already have succeeded without a receipt, so never retry it blindly.
function processLegacyQueue(familyId: string, userId: string, purge: boolean) {
  const key = legacyPrefix + familyId;
  let recovered = false;
  let needsReview = false;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return { recovered, needsReview };
    const entries = JSON.parse(raw);
    if (!Array.isArray(entries)) return { recovered, needsReview: true };
    const remaining = entries.filter((entry) => {
      if (entry?.type !== "add" || !entry.payload?.addedBy) {
        needsReview = true;
        return true;
      }
      if (entry.payload.addedBy !== userId || (entry.userId && entry.userId !== userId)) return true;
      if (purge) return false;
      const { tempId, name, completed, quantity, unit, notes } = entry.payload;
      if (entry.familyId !== familyId || entry.attempts !== 0 ||
          typeof entry.clientMutationId !== "string" || !/^[\w-]{1,128}$/.test(entry.clientMutationId) ||
          typeof entry.createdAt !== "string" || !Number.isFinite(Date.parse(entry.createdAt)) ||
          !Number.isSafeInteger(tempId) || tempId >= 0 ||
          typeof name !== "string" || !name.trim() || name.length > 200 || typeof completed !== "boolean" ||
          [quantity, unit].some(value => value != null && (typeof value !== "string" || value.length > 20)) ||
          (notes != null && (typeof notes !== "string" || notes.length > 200))) {
        needsReview = true;
        return true;
      }
      const owned: OfflineGroceryMutation = { ...entry, userId };
      const destination = mutationKey(owned);
      // Copy before removing, and never reset a previously claimed retry.
      if (!localStorage.getItem(destination)) localStorage.setItem(destination, JSON.stringify(owned));
      recovered = true;
      return false;
    });
    if (remaining.length !== entries.length && localStorage.getItem(key) === raw) {
      if (remaining.length) localStorage.setItem(key, JSON.stringify(remaining));
      else localStorage.removeItem(key);
    }
  } catch {
    // Keep the original data if storage is full or the old queue is invalid.
    needsReview = true;
  }
  return { recovered, needsReview };
}

export function recoverLegacyGroceryQueue(familyId: string, userId: string) {
  return processLegacyQueue(familyId, userId, false);
}

export function queuedGroceryFamilies(userId: string): Set<string> {
  const prefix = ownerPrefix(userId);
  const families = new Set<string>();
  for (const key of keysWithPrefix(prefix)) {
    try {
      families.add(decodeURIComponent(key.slice(prefix.length).split(":")[0]));
    } catch {
      // An invalid key must not interfere with membership revalidation.
    }
  }
  for (const key of keysWithPrefix(legacyPrefix)) families.add(key.slice(legacyPrefix.length));
  return families;
}

export function purgeQueuedGroceryMutations(familyId: string | null, userId: string) {
  if (familyId === null) {
    for (const key of keysWithPrefix(legacyPrefix)) processLegacyQueue(key.slice(legacyPrefix.length), userId, true);
  } else {
    processLegacyQueue(familyId, userId, true);
  }
  const prefix = familyId === null ? ownerPrefix(userId) : queuePrefix(familyId, userId);
  for (const key of keysWithPrefix(prefix)) {
    try {
      localStorage.removeItem(key);
    } catch {
      // Continue clearing the remaining keys if one cannot be removed.
    }
  }
}

export function getQueuedGroceryMutations(familyId: string, userId: string): OfflineGroceryMutation[] {
  if (!familyId || !userId) return [];
  const queue: OfflineGroceryMutation[] = [];
  const prefix = queuePrefix(familyId, userId);
  for (const key of keysWithPrefix(prefix)) {
    if (key.startsWith(prefix + "alias:")) continue;
    const mutation = readMutation(key, familyId, userId);
    if (mutation) queue.push(mutation);
  }
  const replaced = new Set(queue.flatMap(entry => entry.replaces ?? []));
  return queue.filter(entry => !replaced.has(entry.clientMutationId)).sort((a, b) => a.createdAt.localeCompare(b.createdAt) ||
    a.clientMutationId.localeCompare(b.clientMutationId));
}

// A delayed action (e.g. after the Undo period) can still refer to a temporary
// ID after the POST completed. Never send a temporary ID to the API.
function aliasKey(familyId: string, userId: string, tempId: number) {
  return queuePrefix(familyId, userId) + "alias:" + tempId;
}

export function resolveItemId(familyId: string, userId: string, id: number): number {
  if (id > 0) return id;
  const alias = localStorage.getItem(aliasKey(familyId, userId, id));
  const remoteId = Number(alias?.split(":")[0]);
  return Number.isSafeInteger(remoteId) && remoteId > 0 ? remoteId : id;
}

function rowId(entry: OfflineGroceryMutation) {
  return resolveItemId(entry.familyId, entry.userId,
    entry.type === "add" ? entry.payload.tempId : entry.payload.id);
}

// Keep dependent changes together, including changes written while another
// tab was waiting for a create response. A blocked delete must not hide the
// server row the shopper needs to compare with their local version.
export function inspectGroceryQueue(familyId: string, userId: string) {
  const queue = getQueuedGroceryMutations(familyId, userId);
  const blocked = new Map<number, GroceryConflict>();
  for (const entry of queue) {
    if (!entry.conflict) continue;
    const id = rowId(entry);
    blocked.set(id, { id, entries: [] });
  }
  const ready = queue.filter(entry => {
    const group = blocked.get(rowId(entry));
    if (!group) return true;
    group.entries.push(entry);
    return false;
  });
  return { ready, conflicts: Array.from(blocked.values()) };
}

export function describeConflict({ entries }: GroceryConflict) {
  const first = entries[0];
  const changes: Partial<GroceryValues> = {};
  for (const entry of entries) {
    if (entry.type === "add") Object.assign(changes, groceryValues({
      quantity: null, unit: null, notes: null, ...entry.payload,
    }));
    if (entry.type === "edit") Object.assign(changes, entry.payload.updates);
    if (entry.type === "toggle") changes.completed = entry.payload.completed;
  }
  return {
    changes,
    local: { ...first.before, ...changes },
    deleting: entries.some(entry => entry.type === "delete"),
    reason: first.conflict,
  };
}

function pruneAliases(familyId: string, userId: string, queue: OfflineGroceryMutation[]) {
  const referenced = new Set(queue.map((entry) =>
    entry.type === "add" ? entry.payload.tempId : entry.payload.id,
  ));
  const prefix = queuePrefix(familyId, userId) + "alias:";
  for (const key of keysWithPrefix(prefix)) {
    const expires = Number(localStorage.getItem(key)?.split(":")[1]);
    if (expires < Date.now() && !referenced.has(Number(key.slice(prefix.length)))) {
      localStorage.removeItem(key);
    }
  }
}

export function newMutationId() {
  return crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function enqueueGroceryMutation(
  familyId: string,
  input: OfflineGroceryMutationInput,
  userId: string,
  replaces?: string[],
  sentAs?: string,
): OfflineGroceryMutation {
  if (!familyId || !userId) throw new Error("Missing offline grocery owner");
  const existing = getQueuedGroceryMutations(familyId, userId);
  const last = existing.at(-1);
  const timestamp = Math.max(Date.now(), last ? Date.parse(last.createdAt) + 1 : 0);
  const mutation: OfflineGroceryMutation = {
    ...input,
    // The server may already know an add that was sent before. Keep its ID and
    // count that attempt, so a retry cannot create the item twice.
    clientMutationId: sentAs ?? newMutationId(),
    familyId,
    userId,
    createdAt: new Date(timestamp).toISOString(),
    attempts: sentAs ? 1 : 0,
    ...(replaces && { replaces }),
  };
  if (mutation.type !== "add") {
    mutation.payload = { ...mutation.payload, id: resolveItemId(familyId, userId, mutation.payload.id) };
  }
  localStorage.setItem(mutationKey(mutation), JSON.stringify(mutation));
  return mutation;
}

export function newTemporaryId() {
  return -(Date.now() * 1024 + Math.floor(Math.random() * 1024));
}

// Resolve only what the shopper actually reviewed. Rebase their field changes
// onto the displayed row and protect that new baseline on the next replay.
// A missing/archived item is never reactivated; a copy needs an explicit choice.
export async function resolveGroceryConflict(
  conflict: GroceryConflict, action: ConflictAction, server?: GroceryItem,
) {
  const { familyId, userId } = conflict.entries[0];
  return withQueueLock(queuePrefix(familyId, userId), async () => {
    const latest = inspectGroceryQueue(familyId, userId).conflicts.find(row => row.id === conflict.id);
    if (!latest || latest.entries.length !== conflict.entries.length ||
        latest.entries.some((entry, i) => entry.clientMutationId !== conflict.entries[i].clientMutationId)) {
      return false;
    }
    const { changes, local, deleting } = describeConflict(latest);
    let replacement: OfflineGroceryMutationInput | undefined;
    if (action === "retry") {
      if (!server || server.id !== latest.id || server.familyId !== familyId || server.archivedAt) return false;
      const before = groceryValues(server);
      const updates = changedValues(before, changes);
      if (deleting) replacement = { type: "delete", payload: { id: server.id }, before };
      else if (Object.keys(updates).length) replacement = { type: "edit", payload: { id: server.id, updates }, before };
    } else if (action === "copy") {
      if (deleting || !local.name || server) return false;
      replacement = { type: "add", payload: {
        ...local, name: local.name, completed: local.completed ?? false,
        tempId: newTemporaryId(), addedBy: userId,
      } };
    }
    // Persist first. A quota error leaves the original conflict intact, while a
    // crash during cleanup cannot make both versions eligible for replay.
    if (replacement) {
      enqueueGroceryMutation(familyId, replacement, userId, latest.entries.map(entry => entry.clientMutationId));
    }
    for (const entry of latest.entries.reverse()) localStorage.removeItem(mutationKey(entry));
    return true;
  });
}

// Writers always append. Only the replay lock holder may fold edits into an
// unsent add, and only from this batch. New writes keep their own keys.
function compactUnsentAdd(
  add: Extract<OfflineGroceryMutation, { type: "add" }>, queue: OfflineGroceryMutation[],
): boolean {
  const changes = queue.filter(entry => entry.type !== "add" && entry.payload.id === add.payload.tempId);
  if (!changes.length) return false;
  const cancelled = changes.some(entry => entry.type === "delete");
  if (!cancelled) {
    for (const change of changes) {
      if (change.type === "toggle") add.payload.completed = change.payload.completed;
      if (change.type === "edit") Object.assign(add.payload, change.payload.updates);
    }
    // Persist the folded payload before acknowledging any of its inputs.
    localStorage.setItem(mutationKey(add), JSON.stringify(add));
  } else {
    // A tab may still have the temporary row visible. Remember cancellation
    // until delayed actions (or a crash during cleanup) have been reconciled.
    localStorage.setItem(aliasKey(add.familyId, add.userId, add.payload.tempId), `cancelled:${Date.now() + 86_400_000}`);
    localStorage.removeItem(mutationKey(add));
  }
  for (const change of changes) localStorage.removeItem(mutationKey(change));
  return cancelled;
}

async function replayMutation(mutation: OfflineGroceryMutation, apiRequest: ApiRequestFn) {
  const { familyId, userId, clientMutationId } = mutation;
  if (mutation.type === "add") {
    const { tempId, ...payload } = mutation.payload;
    const response = await apiRequest("POST", "/api/grocery-items", {
      ...payload, familyId, clientMutationId,
    }) as Response;
    const created = await response.json();
    if (!Number.isSafeInteger(created?.id) || created.id <= 0) throw new Error("Missing grocery ID");
    if (localStorage.getItem(mutationKey(mutation))) {
      localStorage.setItem(aliasKey(familyId, userId, tempId), `${created.id}:${Date.now() + 86_400_000}`);
    }
    return;
  }

  const id = resolveItemId(familyId, userId, mutation.payload.id);
  if (id <= 0) throw Object.assign(new Error("Missing grocery ID"), { status: 404 });
  const url = `/api/grocery-items/${id}`;
  if (mutation.type === "delete") {
    try {
      await apiRequest("DELETE", `${url}?familyId=${encodeURIComponent(familyId)}`, {
        expected: expectedValues(mutation.before!),
      });
    } catch (error) {
      // Retrying a delete after losing its response can find the item already gone.
      if ((error as { status?: number })?.status !== 404) throw error;
    }
    return;
  }
  const updates = mutation.type === "toggle"
    ? { completed: mutation.payload.completed }
    : mutation.payload.updates;
  const expected = mutation.before
    ? expectedValues(mutation.before, updates)
    : { archivedAt: null, completed: !updates.completed };
  await apiRequest("PATCH", url, { ...updates, familyId, expected });
}

const inFlight = new Map<string, Promise<unknown>>();

async function withQueueLock<T>(lock: string, run: () => Promise<T>): Promise<T> {
  if (navigator.locks) return await navigator.locks.request(lock, run);
  const replay = Promise.resolve(inFlight.get(lock)).then(run, run).finally(() => {
    if (inFlight.get(lock) === replay) inFlight.delete(lock);
  });
  inFlight.set(lock, replay);
  return replay;
}

export async function replayGroceryMutationQueue(
  familyId: string, apiRequest: ApiRequestFn, userId: string,
): Promise<ReplayResult> {
  const lock = queuePrefix(familyId, userId);
  const run = async () => {
    let replayed = 0;
    let failed = false;
    const { ready: queue, conflicts } = inspectGroceryQueue(familyId, userId);
    pruneAliases(familyId, userId, queue.concat(conflicts.flatMap(group => group.entries)));
    const blocked = new Set<number>();
    for (const entry of queue) {
      const key = mutationKey(entry);
      const current = readMutation(key, familyId, userId);
      if (!current || current.conflict || blocked.has(rowId(current))) continue;
      try {
        for (const replaced of current.replaces ?? []) {
          localStorage.removeItem(lock + replaced);
        }
        delete current.replaces;
        const id = current.type === "add" ? current.payload.tempId : current.payload.id;
        if (id < 0 && localStorage.getItem(aliasKey(familyId, userId, id))?.startsWith("cancelled:")) {
          localStorage.removeItem(key);
          continue;
        }
        if (current.type === "add" && !current.attempts && navigator.locks &&
            compactUnsentAdd(current, queue)) continue;
        // v1.12 edits and deletes did not record what the shopper saw.
        // Legacy toggles still have an unambiguous inverse.
        if ((current.type === "edit" || current.type === "delete") && !current.before) {
          current.conflict = "legacy";
          localStorage.setItem(key, JSON.stringify(current));
          blocked.add(rowId(current));
          continue;
        }
        current.attempts++;
        localStorage.setItem(key, JSON.stringify(current));
        await replayMutation(current, apiRequest);
        localStorage.removeItem(key);
        replayed++;
      } catch (error) {
        const status = (error as { status?: number })?.status;
        if (status === 404 || status === 409 || status === 400 || status === 422) {
          if (localStorage.getItem(key)) {
            current.conflict = status === 404 ? "missing" : status === 409 ? "changed" : "invalid";
            localStorage.setItem(key, JSON.stringify(current));
          }
          blocked.add(rowId(current));
          continue;
        }
        failed = true;
        break;
      }
    }
    return { replayed, remaining: inspectGroceryQueue(familyId, userId).ready.length, failed };
  };

  // Web Locks serialize tabs. Browsers without them still serialize this page,
  // and the server deduplicates creates even across interrupted sessions.
  return withQueueLock(lock, run);
}
