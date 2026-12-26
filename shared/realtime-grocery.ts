import type { GroceryItem } from "./schema";

// The database columns are `timestamp` in UTC. Realtime sends them without an
// offset, which Date would otherwise read as the shopper's local time.
function parseTimestamp(value: unknown): Date {
  if (value instanceof Date) {
    return value;
  }

  const text = String(value);
  return new Date(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(text) ? text : `${text}Z`);
}

function parseOptionalTimestamp(value: unknown): Date | null {
  return value == null ? null : parseTimestamp(value);
}

/** Map Supabase Realtime row (snake_case) to app GroceryItem (camelCase). */
export function mapRealtimeGroceryRow(row: Record<string, unknown>): GroceryItem {
  const createRef = row.create_ref ?? row.createRef;
  const createdAtRaw = row.created_at ?? row.createdAt;
  const createdAt = parseOptionalTimestamp(createdAtRaw) ?? new Date();

  const addedAtRaw = row.added_at ?? row.addedAt ?? createdAtRaw;
  const addedAt = parseOptionalTimestamp(addedAtRaw) ?? new Date();

  return {
    id: Number(row.id),
    ...(typeof createRef === "string" && { createRef }),
    listId: typeof row.list_id === "string" ? row.list_id : null,
    priceCents: typeof row.price_cents === "number" ? row.price_cents : null,
    barcode: typeof row.barcode === "string" ? row.barcode : null,
    name: String(row.name ?? ""),
    quantity: row.quantity == null ? null : String(row.quantity),
    unit: row.unit == null ? null : String(row.unit),
    notes: row.notes == null ? null : String(row.notes),
    completed: Boolean(row.completed),
    addedBy: String(row.added_by ?? row.addedBy ?? ""),
    addedByName:
      row.added_by_name == null && row.addedByName == null
        ? null
        : String(row.added_by_name ?? row.addedByName ?? ""),
    familyId: String(row.family_id ?? row.familyId ?? ""),
    addedAt,
    sortOrder: Number(row.sort_order ?? row.sortOrder ?? 0),
    completedAt: parseOptionalTimestamp(row.completed_at ?? row.completedAt),
    archivedAt: parseOptionalTimestamp(row.archived_at ?? row.archivedAt),
    createdAt,
  };
}
