import { getConnectionString } from '@netlify/database';
import pg, { type PoolClient, type QueryResultRow } from 'pg';

let pool: pg.Pool | undefined;

export function databaseConfigured() {
  if (process.env.DATABASE_URL) return true;
  try { return Boolean(getConnectionString()); } catch { return false; }
}

export function database() {
  pool ??= new pg.Pool({
    connectionString: process.env.DATABASE_URL || getConnectionString(),
    max: process.env.COOKIN_LOCAL_DEV === '1' ? 4 : 3,
    connectionTimeoutMillis: 5000,
    statement_timeout: 8000,
  });
  return pool;
}

export async function rows<T extends QueryResultRow>(sql: string, params: unknown[] = []) {
  return (await database().query<T>(sql, params)).rows;
}

export async function first<T extends QueryResultRow>(sql: string, params: unknown[] = []) {
  return (await rows<T>(sql, params))[0];
}

export async function transaction<T>(fn: (client: PoolClient) => Promise<T>) {
  const client = await database().connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
