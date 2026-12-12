import { z } from "zod";

const FAMILY_ID = z.string().trim().min(1, "Familie-ID is verplicht").max(64);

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
  familyId: FAMILY_ID,
  orderedIds: z
    .array(z.number().int().positive())
    .min(1, "Minstens één item is vereist"),
});

// Compare exact values sent by a previous read. Trimming here could mask a
// concurrent edit, especially for older records with unnormalized whitespace.
export const expectedGroceryItemSchema = z.object({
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
  familyId: z
    .string({ error: "familyId is verplicht" })
    .trim()
    .min(1, "familyId is verplicht")
    .max(64),
});

export function formatValidationError(error: z.ZodError) {
  return error.issues[0]?.message ?? "Ongeldige invoer";
}
