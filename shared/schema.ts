import { pgTable, text, serial, boolean, timestamp, uuid, unique, integer, index } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const families = pgTable("families", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  code: text("code").notNull().unique(), // 6-digit family code
  codeExpiresAt: timestamp("code_expires_at", { withTimezone: true }).notNull().default(sql`now() + interval '30 days'`),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  createdBy: uuid("created_by").notNull(), // user id from auth.users
});

export const familyMembers = pgTable("family_members", {
  id: uuid("id").primaryKey().defaultRandom(),
  familyId: uuid("family_id").notNull().references(() => families.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull(), // from auth.users
  userEmail: text("user_email").notNull(),
  userName: text("user_name"), // display name
  joinedAt: timestamp("joined_at").notNull().defaultNow(),
  role: text("role").notNull().default("member"), // 'admin' or 'member'
}, (table) => ({
  familyUserUnique: unique("family_members_family_user_unique").on(table.familyId, table.userId),
  userFamilyIndex: index("family_members_user_family_idx").on(table.userId, table.familyId),
}));

export const groceryItems = pgTable("grocery_items", {
  id: serial("id").primaryKey(),
  createRef: text("create_ref"),
  name: text("name").notNull(),
  quantity: text("quantity"),
  unit: text("unit"),
  notes: text("notes"),
  listId: text("list_id"),
  priceCents: integer("price_cents"),
  barcode: text("barcode"),
  completed: boolean("completed").notNull().default(false),
  addedBy: uuid("added_by").notNull(), // user id from auth.users
  addedByName: text("added_by_name"), // display-name snapshot at write time for Realtime
  familyId: uuid("family_id").notNull().references(() => families.id, { onDelete: "cascade" }),
  addedAt: timestamp("added_at").notNull().defaultNow(), // last time item was put on the list
  sortOrder: integer("sort_order").notNull().default(0), // manual order for shopping route
  completedAt: timestamp("completed_at"), // when item was last checked off
  archivedAt: timestamp("archived_at"), // soft-removed from active list, kept for history
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  activeListIndex: index("grocery_items_active_list_idx").on(
    table.familyId,
    table.archivedAt,
    table.sortOrder,
    table.addedAt,
  ),
  familyListIndex: index("grocery_items_family_list_idx").on(
    table.familyId, table.listId, table.archivedAt, table.sortOrder,
  ),
  historyIndex: index("grocery_items_history_idx").on(
    table.familyId,
    table.completedAt,
    table.archivedAt,
    table.addedAt,
  ),
}));

export type FamilyMember = typeof familyMembers.$inferSelect;
// Older offline snapshots predate these optional shopping fields.
type GroceryRow = typeof groceryItems.$inferSelect;
type ShoppingFields = "createRef" | "listId" | "priceCents" | "barcode";
export type GroceryItem = Omit<GroceryRow, ShoppingFields> & Partial<Pick<GroceryRow, ShoppingFields>>;
type NewGroceryRow = typeof groceryItems.$inferInsert;
// The server fills in the omitted and optional fields.
export type InsertGroceryItem =
  Omit<NewGroceryRow, "createRef" | "id" | "createdAt" | "addedAt" | "addedBy" | "familyId">
  & Partial<Pick<NewGroceryRow, "addedBy" | "familyId">>;

// Extended types for multi-family support
export interface UserFamilyMembership {
  familyId: string;
  familyName: string;
  familyCode: string;
  codeExpiresAt?: string;
  role: string;
  joinedAt: string;
  memberCount: number;
  id: string;
  name: string;
  code: string;
  createdAt: string;
  createdBy: string;
}

export interface AppBootstrapData {
  families: UserFamilyMembership[];
  primaryFamilyId: string | null;
  groceryItems: GroceryItem[];
}
