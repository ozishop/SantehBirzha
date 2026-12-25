import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from './schema.ts';

const globalForDb = globalThis as unknown as {
  _postgresPool: pg.Pool | undefined;
  _postgresPoolErrorAttached?: boolean;
};

export const pool =
  globalForDb._postgresPool ??
  new pg.Pool({
    host: process.env.SQL_HOST,
    user: process.env.SQL_USER,
    password: process.env.SQL_PASSWORD,
    database: process.env.SQL_DB_NAME,
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 15000,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10000,
  });

if (!globalForDb._postgresPoolErrorAttached) {
  pool.on('error', (err) => {
    console.error(
      'Postgres pool idle connection error:',
      err instanceof Error ? err.message : String(err)
    );
  });
  globalForDb._postgresPoolErrorAttached = true;
}

if (process.env.NODE_ENV !== 'production') {
  globalForDb._postgresPool = pool;
}

export const db = drizzle(pool, { schema });

export function isCloudSqlConfigured(): boolean {
  return Boolean(
    process.env.SQL_HOST?.trim() &&
      process.env.SQL_DB_NAME?.trim() &&
      process.env.SQL_USER?.trim()
  );
}
