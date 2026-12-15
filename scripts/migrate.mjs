import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import pg from 'pg';

export function readMigrations(dir = join(dirname(fileURLToPath(import.meta.url)), '../migrations')) {
  return readdirSync(dir).filter(name => name.endsWith('.sql')).sort().map(name => {
    if (!/^\d{14}_[a-z0-9_]+\.sql$/.test(name)) throw new Error('Invalid migration filename: ' + name);
    const sql = readFileSync(join(dir, name), 'utf8').replace(/\r\n/g, '\n');
    if (!sql.trim() || /^\s*(BEGIN|COMMIT|ROLLBACK)\s*;/im.test(sql)) {
      throw new Error('Expected non-empty SQL without transaction wrappers in ' + name);
    }
    return { name, sql, checksum: createHash('sha256').update(sql).digest('hex') };
  });
}

export async function migrate(client, { dryRun = false, migrations = readMigrations() } = {}) {
  await client.query('BEGIN');
  try {
    await client.query(`
      SET LOCAL lock_timeout = '10s';
      SET LOCAL statement_timeout = '2min';
      SET LOCAL search_path = public, pg_catalog;
      SELECT pg_advisory_xact_lock(73302, 113);
      CREATE SCHEMA IF NOT EXISTS shopping_private;
      REVOKE ALL ON SCHEMA shopping_private FROM PUBLIC, anon, authenticated;
      CREATE TABLE IF NOT EXISTS shopping_private.schema_migrations (
        name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now()
      );
      REVOKE ALL ON shopping_private.schema_migrations FROM PUBLIC, anon, authenticated;
    `);
    const { rows } = await client.query('SELECT name, checksum FROM shopping_private.schema_migrations ORDER BY name');
    rows.forEach(({ name, checksum }, i) => {
      if (migrations[i]?.name !== name || migrations[i]?.checksum !== checksum) {
        throw new Error('Migration history mismatch at ' + name + '. Restore the original file before continuing.');
      }
    });
    const pending = migrations.slice(rows.length);
    for (const { name, sql, checksum } of pending) {
      await client.query(sql);
      await client.query('INSERT INTO shopping_private.schema_migrations (name, checksum) VALUES ($1, $2)', [name, checksum]);
    }
    if (pending.length) await client.query("NOTIFY pgrst, 'reload schema'");
    await client.query(dryRun ? 'ROLLBACK' : 'COMMIT');
    return pending.map(({ name }) => name);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dryRun = process.argv.includes('--dry-run');
  if (!process.env.DATABASE_URL || process.argv.slice(2).some(arg => arg !== '--dry-run')) {
    throw new Error('Set DATABASE_URL explicitly, then run npm run db:migrate [-- --dry-run].');
  }
  const database = new pg.Client({ connectionString: process.env.DATABASE_URL });
  try {
    await database.connect();
    const changes = await migrate(database, { dryRun });
    console.log(JSON.stringify({ dryRun, changes }));
  } catch (error) {
    console.error(error.message.startsWith('Migration history mismatch') ? error.message :
      'Migration failed. Check database connectivity and SQL. Code ' + (error.code ?? 'unknown'));
    process.exitCode = 1;
  } finally {
    await database.end();
  }
}
