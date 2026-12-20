import { z } from "zod";
import { colors, icons } from "./shopping.js";
import { barcodePattern, brusselsDate } from "./product.js";
import { branchChain, maxBranches, storePattern } from "./store-prices.js";
import { retailers } from "./retailers.js";

const FAMILY_ID = z.string().trim().min(1, "Familie-ID is verplicht").max(64);
export const listIdSchema = z.uuid("Ongeldige lijst");
const listId = listIdSchema.nullable().optional();
const priceCents = z.int().min(0).max(999999).nullable().optional();
const barcode = z.string().regex(barcodePattern, "Ongeldige barcode").nullable().optional();

const storePriceLine = z.strictObject({
  name: z.string().trim().min(1).max(100), barcode: z.string().regex(barcodePattern).nullable(),
  cents: z.int().positive().max(999999), discounted: z.boolean(),
});
const branch = z.string().max(95).refine(key => !!branchChain(key));
export const storeSchema = z.union([z.enum(retailers), branch]);
const observation = {
  store: storeSchema,
  day: z.iso.date().refine(value => value >= "1900-01-01" && value <= brusselsDate()),
};

export const shoppingActionSchema = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("correctReceipt"), id: z.uuid(), revision: z.int().nonnegative(),
    totalCents: z.int().positive().max(99_999_999),
    lines: z.array(z.strictObject({
      quantity: z.int().min(1).max(999), cents: z.int().positive().max(999999), discounted: z.boolean(),
    })).max(100),
  }),
  z.strictObject({
    action: z.literal("favoriteStores"),
    sparStore: z.string().regex(storePattern).nullish(),
    branches: z.array(branch).max(maxBranches).optional(),
    expectedStoreKeys: z.array(storeSchema).max(maxBranches + retailers.length).optional(),
    stores: z.array(z.enum(retailers)).max(retailers.length)
      .refine(stores => new Set(stores).size === stores.length, "Kies elke winkel maar één keer"),
  }).refine(({ stores, branches, sparStore }) => branches
    ? sparStore === undefined && new Set(branches).size === branches.length &&
      branches.every(key => stores.some(chain => chain === branchChain(key)))
    : !sparStore || stores.includes("SPAR")),
  storePriceLine.extend({
    ...observation, action: z.literal("recordStorePrice"), source: z.enum(["receipt", "shelf"]),
  }),
  z.strictObject({ ...observation, action: z.literal("recordReceipt"), listId,
    totalCents: z.int().positive().max(99_999_999).optional(),
    confirmedReceiptCount: z.int().positive().optional(),
    lines: z.array(storePriceLine.extend({
      quantity: z.int().min(1).max(999).optional(), matchId: z.int().positive().max(2147483647).nullish(),
      expectedItem: z.strictObject({
        name: z.string().min(1).max(200), quantity: z.string().max(20).nullable(),
        unit: z.string().max(20).nullable(), barcode: z.string().regex(barcodePattern).nullable(),
      }).optional(),
      skipMatch: z.boolean().optional(), variableWeight: z.boolean().optional(),
    }).refine(line => (!line.expectedItem || !!line.matchId) && !(line.skipMatch && line.matchId))).min(1).max(100),
  }).refine(input => !input.confirmedReceiptCount || !!input.totalCents)
    .refine(input => input.lines.every(line => !line.variableWeight || (!!input.totalCents && (line.quantity ?? 1) === 1))),
  z.strictObject({ action: z.literal("removeStorePrice"), id: z.uuid() }),
  z.strictObject({ action: z.literal("createList"), name: z.string().trim().min(1).max(60)
    .refine(name => name.toLowerCase() !== "boodschappen", "De standaardlijst heet al Boodschappen") }),
  z.strictObject({
    action: z.literal("preferences"),
    color: z.enum(colors),
    icon: z.enum(icons),
    budgetCents: z.int().min(0).max(99999999).nullable(),
  }),
  z.strictObject({ action: z.literal("subscribe"), itemId: z.int().positive().max(2147483647) }),
  z.strictObject({ action: z.literal("unsubscribe"), id: z.uuid() }),
  z.strictObject({ action: z.literal("added"), id: z.uuid() }),
]);

export const bulkListRequestSchema = z.object({ listId });

function maxLengthMessage(maxLength: number) {
  return `Maximaal ${maxLength} tekens toegestaan`;
}

function requiredTrimmedString(maxLength: number, message: string) {
  return z.string().trim().min(1, message).max(maxLength, maxLengthMessage(maxLength));
}

function optionalTrimmedString(maxLength: number) {
  return z
    .union([z.string(), z.null(), z.undefined()])
    .transform((value) => {
      if (value === null || value === undefined) {
        return value;
      }

      const trimmed = String(value).trim();
      if (trimmed.length === 0) {
        return null;
      }

      return trimmed;
    })
    .pipe(
      z.union([
        z.string().max(maxLength, maxLengthMessage(maxLength)),
        z.null(),
      ]).optional(),
    );
}

export const createFamilyRequestSchema = z.object({
  name: requiredTrimmedString(100, "Familienaam is verplicht"),
});

export const joinFamilyRequestSchema = z.object({
  code: z
    .string({ error: "Familiecode is verplicht" })
    .trim()
    .regex(/^\d{6}$/, "Ongeldige familiecode"),
});

export const familyIdRequestSchema = z.object({
  familyId: FAMILY_ID,
});

export const createGroceryItemRequestSchema = z.object({
  listId, priceCents, barcode,
  clientMutationId: z.string().trim().min(1).max(128).optional(),
  completed: z.boolean().optional(),
  name: requiredTrimmedString(200, "Itemnaam is verplicht"),
  quantity: optionalTrimmedString(20).optional(),
  unit: optionalTrimmedString(20).optional(),
  notes: optionalTrimmedString(200).optional(),
  familyId: FAMILY_ID.optional(),
}).refine((data) => !data.clientMutationId || data.familyId, {
  message: "Familie-ID is verplicht bij synchronisatie",
});

export const reorderGroceryItemsRequestSchema = z.object({
  listId,
  familyId: FAMILY_ID,
  orderedIds: z
    .array(z.number().int().positive())
    .min(1, "Minstens één item is vereist"),
});

// Compare exact values sent by a previous read. Trimming here could mask a
// concurrent edit, especially for older records with unnormalized whitespace.
export const expectedGroceryItemSchema = z.object({
  listId, priceCents, barcode,
  archivedAt: z.null(),
  name: z.string().max(200).optional(),
  quantity: z.string().max(20).nullable().optional(),
  unit: z.string().max(20).nullable().optional(),
  notes: z.string().max(200).nullable().optional(),
  completed: z.boolean().optional(),
}).strict();

export const deleteGroceryItemRequestSchema = z.object({
  familyId: FAMILY_ID.optional(),
  expected: expectedGroceryItemSchema.optional(),
});

export const updateGroceryItemRequestSchema = z
  .object({
    priceCents, barcode,
    expected: expectedGroceryItemSchema.optional(),
    name: requiredTrimmedString(200, "Itemnaam is verplicht").optional(),
    completed: z.boolean().optional(),
    quantity: optionalTrimmedString(20).optional(),
    unit: optionalTrimmedString(20).optional(),
    notes: optionalTrimmedString(200).optional(),
    familyId: FAMILY_ID.optional(),
  })
  .refine(
    (data) =>
      data.name !== undefined ||
      data.completed !== undefined ||
      data.quantity !== undefined ||
      data.unit !== undefined ||
      data.priceCents !== undefined ||
      data.barcode !== undefined ||
      data.notes !== undefined,
    { message: "Geen geldige velden om bij te werken" },
  );

export const renameFamilyRequestSchema = z.object({
  name: requiredTrimmedString(100, "Familienaam is verplicht"),
});

export const transferAdminRequestSchema = z.object({
  familyId: FAMILY_ID,
  memberId: z
    .string({ error: "Lid-ID is verplicht" })
    .trim()
    .min(1, "Lid-ID is verplicht")
    .max(64),
});

export const cleanupDuplicatesRequestSchema = z.object({
  listId,
  familyId: z
    .string({ error: "familyId is verplicht" })
    .trim()
    .min(1, "familyId is verplicht")
    .max(64),
});

export function formatValidationError(error: z.ZodError) {
  return error.issues[0]?.message ?? "Ongeldige invoer";
}
