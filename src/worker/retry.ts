import type { Pool } from 'pg';
import type { EventMeta, WebhookEvent } from '../event.ts';
import {
  applyNew,
  applyRecords,
  type Effect,
  errorText,
  isUnavailable,
  lockPosition,
  retryDelayMs,
  transaction,
} from './apply.ts';
import type { Processor } from './worker.ts';

/** A consumer whose effect lives in the same database as its progress. */
export const transactionalProcessor = (
  pool: Pool,
  consumer: string,
  effect: Effect,
): Processor => ({
  apply: (partition, expected, records) =>
    applyRecords(pool, consumer, partition, expected, records, effect),
  tick: async () => void (await retryDue(pool, consumer, effect)),
});

/** Failed events whose next attempt is due, oldest first. */
export async function dueEvents(
  pool: Pool,
  consumer: string,
): Promise<{ partition: number; event: WebhookEvent }[]> {
  const { rows } = await pool.query<{
    event_key: Buffer;
    partition: number;
    headers: EventMeta;
    body: Buffer;
  }>(
    `SELECT event_key, partition, headers, body FROM failed_event
     WHERE consumer = $1 AND state = 'retrying' AND next_attempt_at <= now()
     ORDER BY next_attempt_at LIMIT 100`,
    [consumer],
  );
  return rows.map((r) => ({
    partition: r.partition,
    event: { ...r.headers, key: r.event_key, body: r.body },
  }));
}

/** Retries every event that is due. Returns how many it attempted. */
export async function retryDue(pool: Pool, consumer: string, effect: Effect): Promise<number> {
  const due = await dueEvents(pool, consumer);
  for (const { partition, event } of due) {
    await retryOne(pool, consumer, partition, event.key, effect);
  }
  return due.length;
}

/** Tries one due event again, unless another worker has dealt with it meanwhile. */
export async function retryOne(
  pool: Pool,
  consumer: string,
  partition: number,
  key: Buffer,
  effect: Effect,
): Promise<void> {
  await transaction(pool, async (tx) => {
    // Same lock order as the main worker: position first, then the failed event.
    await lockPosition(tx, consumer, partition);
    const { rows } = await tx.query<{ headers: EventMeta; body: Buffer; attempts: number }>(
      `SELECT headers, body, attempts FROM failed_event
       WHERE consumer = $1 AND event_key = $2 AND state = 'retrying' AND next_attempt_at <= now()
       FOR UPDATE`,
      [consumer, key],
    );
    const row = rows[0];
    if (!row) return; // resolved, or taken by another retry worker, since we chose it

    const event: WebhookEvent = { ...row.headers, key, body: row.body };
    await tx.query('SAVEPOINT attempt');
    try {
      await applyNew(tx, consumer, [event], effect);
      // Covers an event that turned out to have taken effect already.
      await tx.query(
        `UPDATE failed_event SET state = 'resolved', next_attempt_at = NULL, body = NULL
         WHERE consumer = $1 AND event_key = $2`,
        [consumer, key],
      );
    } catch (error) {
      if (isUnavailable(error)) throw error;
      await tx.query('ROLLBACK TO SAVEPOINT attempt');
      const attempts = row.attempts + 1;
      const delay = retryDelayMs(attempts);
      await tx.query(
        `UPDATE failed_event SET attempts = $3, last_error = $4, state = $5,
           next_attempt_at = now() + $6::float8 * interval '1 ms'
         WHERE consumer = $1 AND event_key = $2`,
        [consumer, key, attempts, errorText(error), delay === null ? 'dead' : 'retrying', delay],
      );
    }
  });
}

/** Makes a dead event due now. It takes the same path, with the same protection. */
export async function replayDead(pool: Pool, consumer: string, key: Buffer): Promise<boolean> {
  const { rowCount } = await pool.query(
    `UPDATE failed_event SET state = 'retrying', attempts = 0, next_attempt_at = now()
     WHERE consumer = $1 AND event_key = $2 AND state = 'dead'`,
    [consumer, key],
  );
  return rowCount === 1;
}
