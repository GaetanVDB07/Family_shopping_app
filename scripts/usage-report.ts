import { pathToFileURL } from "node:url";
import pg from "pg";
import { usageEvents, type UsageEvent } from "../shared/usage.ts";

type Total = { event: UsageEvent; daysAgo: number; count: number };

export function summarize(rows: Total[], days: 7 | 30) {
  const counts = Object.fromEntries(usageEvents.map(event => [event, { current: 0, previous: 0 }]));
  for (const { event, daysAgo, count } of rows) {
    if (!Object.hasOwn(counts, event) || daysAgo < 0 || daysAgo >= 2 * days) continue;
    counts[event][daysAgo < days ? "current" : "previous"] += count;
  }
  return usageEvents.map(action => {
    const { current, previous } = counts[action];
    return { action, current, previous, change: current - previous };
  });
}

async function main() {
  const [period = "7", extra] = process.argv.slice(2);
  if ((period !== "7" && period !== "30") || extra !== undefined) {
    throw new Error("Run npm run usage:report -- 7 or npm run usage:report -- 30.");
  }
  const days = period === "7" ? 7 : 30;
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("Set DATABASE_URL explicitly for the reporting database.");
  const db = new pg.Client({ connectionString, connectionTimeoutMillis: 10000 });
  try {
    await db.connect();
    const { rows } = await db.query<Total>(`
      WITH calendar AS (SELECT (CURRENT_TIMESTAMP AT TIME ZONE 'Europe/Brussels')::date AS today)
      SELECT event, today - day AS "daysAgo", total::float8 AS count
      FROM shopping_private.usage_totals CROSS JOIN calendar
      WHERE day BETWEEN today - $1::int AND today
    `, [2 * days - 1]);
    console.log(`Shopy actions over ${days} days including today (Brussels time) compared with the previous ${days} days.`);
    if (!rows.length) console.log("No activity recorded in either period.");
    else console.table(summarize(rows, days));
  } catch {
    throw new Error("Could not read usage totals. Check the database connection, permissions and 1.24 migration.");
  } finally {
    await db.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
