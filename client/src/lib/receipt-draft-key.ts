const prefix = "shopy:receipt:v1:";

function receiptPrefix(userId: string, familyId?: string) {
  return prefix + encodeURIComponent(userId) + ":" + (familyId ? encodeURIComponent(familyId) + ":" : "");
}

export function receiptKey(userId?: string, familyId?: string, listId?: string | null) {
  if (userId && familyId) return receiptPrefix(userId, familyId) + encodeURIComponent(listId ?? "");
}

function draftKeys(scope: string) {
  // Collect before deleting, as Storage.key() order can change on removal.
  const keys: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key?.startsWith(scope)) keys.push(key);
  }
  return keys;
}

export function purgeReceiptDrafts(userId: string, familyId?: string) {
  try {
    for (const key of draftKeys(receiptPrefix(userId, familyId))) localStorage.removeItem(key);
  } catch { /* Storage restrictions must not prevent signing out. */ }
}

// Also collect expired drafts from lists the shopper hasn't revisited.
export function expireReceiptDrafts() {
  try {
    for (const key of draftKeys(prefix)) {
      try {
        const expires = JSON.parse(localStorage.getItem(key) ?? "null")?.expires;
        if (typeof expires === "number" && expires > Date.now()) continue;
      } catch { /* Corrupt draft. */ }
      localStorage.removeItem(key);
    }
  } catch { /* Storage can be disabled. */ }
}
