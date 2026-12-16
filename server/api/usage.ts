import { sql } from "drizzle-orm";
import { z } from "zod";
import { usageBatchLimit, usageEvents, type UsageRow } from "../../shared/usage.js";
import { authenticateUser } from "./auth.js";
import { getDatabase } from "./database.js";
import { HttpError, type ApiRequest, type ApiResponse } from "./http.js";

const batch = z.strictObject({ events: z.array(z.enum(usageEvents)).min(1).max(usageBatchLimit) });
const today = sql`(CURRENT_TIMESTAMP AT TIME ZONE 'Europe/Brussels')::date`;
// A small, per-instance burst limit. No persistent per-person counters.
const limits = new Map<string, { until: number; used: number }>();

export async function recordUsage(req: ApiRequest, res: ApiResponse) {
  const { id } = await authenticateUser(req);
  const parsed = batch.safeParse(req.body);
  if (!parsed.success) throw new HttpError(400, "Ongeldige gebruiksgegevens");
  const now = Date.now();
  const current = limits.get(id);
  const limit = current && current.until > now ? current : { until: now + 60_000, used: 0 };
  if (limit.used >= 30) throw new HttpError(429, "Te veel aanvragen");
  if (!current && limits.size >= 1000) limits.delete(limits.keys().next().value!);
  limit.used++;
  limits.set(id, limit);
  const db = await getDatabase();
  await db.execute(sql`
    INSERT INTO shopping_private.usage_totals AS totals (day, event, total)
    SELECT ${today}, event, count(*) FROM unnest(${sql.param(parsed.data.events)}::text[]) AS names(event)
    GROUP BY event ORDER BY event
    ON CONFLICT (day, event) DO UPDATE SET total = totals.total + excluded.total
  `);
  return res.status(204).end();
}

export async function readUsage(req: ApiRequest, res: ApiResponse) {
  const { id } = await authenticateUser(req);
  // Family admins manage their own family. Only the configured app owner
  // may see cross-family counts. An unset owner leaves the report private.
  if (!id || id !== process.env.SHOPY_USAGE_OWNER_ID) return res.status(200).json({ report: null });
  const db = await getDatabase();
  const { rows } = await db.execute<UsageRow>(sql`
    SELECT event, ${today} - day AS "daysAgo", total::float8 AS count
    FROM shopping_private.usage_totals WHERE day BETWEEN ${today} - 59 AND ${today}
  `);
  return res.status(200).json({ report: { rows } });
}
