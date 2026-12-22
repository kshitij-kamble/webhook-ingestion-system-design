import { readFileSync } from 'node:fs';
import pg from 'pg';

export function createPool(connectionString: string, schema?: string): pg.Pool {
  const options = schema && `-c search_path=${schema}`;
  const pool = new pg.Pool({ connectionString, max: 10, connectionTimeoutMillis: 3_000, options });
  // An idle connection dropped by the server must not crash the process.
  pool.on('error', () => {});
  return pool;
}

export async function migrate(pool: pg.Pool): Promise<void> {
  await pool.query(readFileSync(new URL('../../db/schema.sql', import.meta.url), 'utf8'));
}

/** Creates the inbox partitions from today up to `daysAhead` days from now (UTC). */
export async function createInboxDays(pool: pg.Pool, daysAhead = 7): Promise<void> {
  const today = Math.floor(Date.now() / 86_400_000);
  const iso = (day: number): string => new Date(day * 86_400_000).toISOString().slice(0, 10);
  for (let day = today; day <= today + daysAhead; day++) {
    await pool.query(
      `CREATE TABLE IF NOT EXISTS inbox_${iso(day).replaceAll('-', '')} PARTITION OF inbox
       FOR VALUES FROM ('${iso(day)}') TO ('${iso(day + 1)}')`,
    );
  }
}
