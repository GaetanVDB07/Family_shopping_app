import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { safeErrorCode } from './http.js';

export type Database = NodePgDatabase;
export type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

// Database setup for serverless environment
let db: Database | undefined;
let pool: Pool | undefined;

export async function getDatabase() {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is required");
  }

  if (!db) {
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: 3,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 5_000,
      allowExitOnIdle: true,
    });
    pool.on('error', (error) => {
      console.error(JSON.stringify({
        level: 'error',
        message: 'database_pool_error',
        code: safeErrorCode(error),
        region: process.env.VERCEL_REGION || null,
      }));
    });
    db = drizzle(pool);
  }

  return db;
}

export async function pingDatabase() {
  const database = await getDatabase();
  await pool!.query('select 1');
  return database;
}
