import { sql } from "drizzle-orm";
import type { Database } from "./database.js";
import { HttpError } from "./http.js";

// Integer microdollars. Reserve before any network call. For Terra, allow up to 8,000
// input tokens at the higher cache-write rate and 8,000 output tokens at $5/M.
// The only input is the fixed prompt/schema and one high-detail image.
export const maxReceiptOutput = 8000;
const hold = 60_000;

export function monthlyLimit() {
  const cents = process.env.SHOPY_RECEIPT_MONTHLY_USD_CENTS ?? "";
  return /^\d{1,7}$/.test(cents) ? Number(cents) * 10_000 : 0;
}

export async function reserveScan(db: Database) {
  const limit = monthlyLimit();
  const exhausted = () => new HttpError(402, "Maandbudget voor AI-scans bereikt.");
  if (limit < hold) throw exhausted();
  // One atomic statement serializes reservations across all families and instances.
  const { rows } = await db.execute<{ month: string }>(sql`
    INSERT INTO shopping_private.receipt_ai_budget AS b (month_start, used_micro_usd)
    VALUES (date_trunc('month', now() AT TIME ZONE 'Europe/Brussels')::date, ${hold})
    ON CONFLICT (month_start) DO UPDATE
    SET used_micro_usd = b.used_micro_usd + excluded.used_micro_usd
    WHERE b.used_micro_usd + excluded.used_micro_usd <= ${limit}
    RETURNING month_start::text AS month
  `);
  if (!rows.length) throw exhausted();
  const month = rows[0].month;
  let settled = false;
  // Settle once against the original month, even across midnight or concurrent scans.
  async function settle(cost: number) {
    if (settled) return;
    settled = true;
    if (!Number.isSafeInteger(cost) || cost === hold) return;
    await db.execute(sql`
      UPDATE shopping_private.receipt_ai_budget SET used_micro_usd = used_micro_usd + ${cost - hold}
      WHERE month_start = ${month}::date
    `);
  }
  return {
    releaseRejected: () => settle(0),
    async recordUsage(usage?: { input_tokens?: number; output_tokens?: number }) {
      const input = usage?.input_tokens;
      const output = usage?.output_tokens;
      // Missing usage, timeouts and failed settlements keep the reservation.
      if (!input || !Number.isSafeInteger(input) || input < 0 ||
          output == null || !Number.isSafeInteger(output) || output < 0) return;
      await settle(Math.ceil(input * 2.5) + output * 5);
    },
  };
}
