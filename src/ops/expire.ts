import { setTimeout as sleep } from 'node:timers/promises';
import type { Pool } from 'pg';

const DAY_MS = 86_400_000;
export const WINDOW_DAYS = 7;
/** Covers clock differences and events still on their way into the log. */
const MARGIN_MS = 3_600_000;

export interface ExpiryDeps {
  pool: Pool;
  /** Receive time of the oldest event in the spill store, or null. */
  oldestSpilled: () => Promise<number | null>;
  /** The next offset of every log partition that has ever held a record. */
  logEnds: () => Promise<Map<number, number>>;
  /** How long to wait for consumers to reach the end of the log. */
  waitMs?: number;
  now?: number;
}

/**
 * Drops inbox days that can no longer be needed. A day goes only once every event
 * received within 7 days of it has been processed by every consumer, however long
 * that takes (ADR 0006). Returns the days dropped and, if it held back, why.
 */
export async function expireInbox(
  deps: ExpiryDeps,
): Promise<{ dropped: string[]; heldBack?: string }> {
  const { pool, waitMs = 60_000, now = Date.now() } = deps;
  const { rows } = await pool.query<{ name: string }>(
    `SELECT c.relname AS name FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid
     WHERE i.inhparent = 'inbox'::regclass ORDER BY 1`,
  );
  const due = rows
    .map(({ name }) => ({ name, cutoff: cutoffOf(name) }))
    .filter(({ cutoff }) => cutoff <= now);
  const latest = due.at(-1);
  if (!latest) return { dropped: [] };

  // The order matters. An event leaves the spill store only after it is in the log, so
  // looking at the spill store first cannot miss one that is moving.
  const spilled = await deps.oldestSpilled();
  if (spilled !== null && spilled < latest.cutoff) {
    return { dropped: [], heldBack: 'old events are still in the spill store' };
  }
  const ends = await deps.logEnds();
  const deadline = Date.now() + waitMs;
  for (;;) {
    const behind = await consumersBehind(pool, ends);
    if (behind.length === 0) break;
    if (Date.now() >= deadline) {
      return { dropped: [], heldBack: `still catching up: ${behind.join(', ')}` };
    }
    await sleep(1_000);
  }
  for (const { name } of due) await pool.query(`DROP TABLE ${name}`);
  return { dropped: due.map((d) => d.name) };
}

/** When everything that could duplicate an event of this day has been received. */
function cutoffOf(name: string): number {
  const [, y, m, d] = /^inbox_(\d{4})(\d\d)(\d\d)$/.exec(name) ?? [];
  if (!d) throw new Error(`unexpected inbox partition ${name}`);
  return Date.UTC(Number(y), Number(m) - 1, Number(d)) + (1 + WINDOW_DAYS) * DAY_MS + MARGIN_MS;
}

/** Consumers that have not yet processed everything before the given log ends. */
async function consumersBehind(pool: Pool, ends: Map<number, number>): Promise<string[]> {
  const { rows } = await pool.query<{ consumer: string }>(
    `SELECT c.consumer
     FROM (SELECT DISTINCT consumer FROM consumer_partition) c
     CROSS JOIN unnest($1::int[], $2::bigint[]) AS e(partition, log_end)
     LEFT JOIN consumer_partition p ON p.consumer = c.consumer AND p.partition = e.partition
     WHERE p.next_offset IS NULL OR p.next_offset < e.log_end
     GROUP BY 1 ORDER BY 1`,
    [[...ends.keys()], [...ends.values()]],
  );
  return rows.map((r) => r.consumer);
}
