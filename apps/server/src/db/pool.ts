import pg from 'pg';
import { env } from '../config/env.js';

const { Pool } = pg;

let poolInstance: pg.Pool | null = null;

export function getPool(): pg.Pool {
  if (!env.databaseUrl) {
    throw new Error(
      'DATABASE_URL is not configured. Copy .env.example to .env and set your Supabase Postgres URI.'
    );
  }
  if (!poolInstance) {
    poolInstance = new Pool({
      connectionString: env.databaseUrl,
      ssl: env.databaseSsl ? { rejectUnauthorized: false } : undefined,
      max: 10,
      idleTimeoutMillis: 20_000,
      connectionTimeoutMillis: 10_000,
      keepAlive: true,
      keepAliveInitialDelayMillis: 10_000,
    });
    poolInstance.on('error', (err) => {
      console.error('[pg pool idle error]', err.message);
    });
  }
  return poolInstance;
}

export async function closePool(): Promise<void> {
  if (poolInstance) {
    await poolInstance.end();
    poolInstance = null;
  }
}
