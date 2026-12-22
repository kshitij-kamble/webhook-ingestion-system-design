import type { Pool, PoolClient } from 'pg';
import { type EventMeta, metaOf, type WebhookEvent } from '../event.ts';

/** One event at its place in the log. */
export interface LogRecord {
  offset: number;
  /** When the record entered the log, in ms since the epoch. */
  appendedAt: number;
  event: WebhookEvent;
}

/** The outside service refused one event. Never mistaken for a database problem. */
export class DeliveryError extends Error {}

/** Applies events inside the given transaction. It must not touch anything outside it. */
export type Effect = (tx: PoolClient, events: WebhookEvent[]) => Promise<void>;

/** Another worker has moved this partition's position, so our view of it is stale. */
export class FencedError extends Error {}

/** Something the work depends on is down. The work should wait; no event is to blame. */
export class UnavailableError extends Error {}

/** Waits before each retry. After the last one fails, the event is dead. */
export const RETRY_MINUTES = [1, 5, 30, 120, 480, 1440];

/** Up to 20% longer than planned, so events that failed together do not retry together. */
export function retryDelayMs(attempts: number, random = Math.random()): number | null {
  const minutes = RETRY_MINUTES[attempts];
  return minutes === undefined ? null : Math.round(minutes * 60_000 * (1 + 0.2 * random));
}

export async function transaction<T>(pool: Pool, run: (tx: PoolClient) => Promise<T>): Promise<T> {
  const tx = await pool.connect();
  let failure: Error | undefined;
  // A connection lost mid-transaction also emits an event, which would crash the process if
  // unhandled. The failing query reports the same loss.
  const ignore = () => {};
  tx.on('error', ignore);
  try {
    await tx.query('BEGIN');
    const result = await run(tx);
    await tx.query('COMMIT');
    return result;
  } catch (error) {
    failure = error as Error;
    await tx.query('ROLLBACK').then(
      () => {
        failure = undefined; // the connection is still good
      },
      () => {},
    );
    throw error;
  } finally {
    tx.off('error', ignore);
    tx.release(failure);
  }
}

/**
 * Applies consecutive records of one partition and moves its position from
 * `expected` to just after the last record. Throws FencedError if the position is
 * not `expected`, or the database error if the database is unavailable.
 *
 * If the batch fails because of its data, it is split in half until the failing
 * event is alone. That event goes to `failed_event` and the rest are applied.
 */
export async function applyRecords(
  pool: Pool,
  consumer: string,
  partition: number,
  expected: number,
  records: LogRecord[],
  effect: Effect,
): Promise<void> {
  const last = records.at(-1);
  if (!last) return;
  try {
    await transaction(pool, async (tx) => {
      await advance(tx, consumer, partition, expected, last);
      await applyNew(
        tx,
        consumer,
        records.map((r) => r.event),
        effect,
      );
    });
  } catch (error) {
    if (error instanceof FencedError || isUnavailable(error)) throw error;
    if (records.length === 1) {
      await transaction(pool, async (tx) => {
        await advance(tx, consumer, partition, expected, last);
        await recordFailure(tx, consumer, partition, last.event, error);
      });
      return;
    }
    const half = records.length >> 1;
    const first = records.slice(0, half);
    await applyRecords(pool, consumer, partition, expected, first, effect);
    const middle = (first.at(-1) as LogRecord).offset + 1;
    await applyRecords(pool, consumer, partition, middle, records.slice(half), effect);
  }
}

/** Takes the lock that serialises all work on this partition's keys, without moving the position. */
export async function lockPosition(
  tx: PoolClient,
  consumer: string,
  partition: number,
): Promise<void> {
  await tx.query(
    'SELECT 1 FROM consumer_partition WHERE consumer = $1 AND partition = $2 FOR UPDATE',
    [consumer, partition],
  );
}

/** Moves the position. The row lock it takes also serialises all work on this partition's keys. */
export async function advance(
  tx: PoolClient,
  consumer: string,
  partition: number,
  expected: number,
  last: LogRecord,
): Promise<void> {
  const { rowCount } = await tx.query(
    `UPDATE consumer_partition SET next_offset = $4, appended_upto = to_timestamp($5 / 1000.0)
     WHERE consumer = $1 AND partition = $2 AND next_offset = $3`,
    [consumer, partition, expected, last.offset + 1, last.appendedAt],
  );
  if (rowCount !== 1) throw new FencedError(`partition ${partition} is no longer at ${expected}`);
}

/** The events that have not taken effect yet, one copy of each. */
export async function unseen(
  db: Pool | PoolClient,
  consumer: string,
  events: WebhookEvent[],
): Promise<WebhookEvent[]> {
  const byKey = new Map(events.map((e) => [e.key.toString('hex'), e]));
  const { rows } = await db.query<{ event_key: Buffer }>(
    'SELECT event_key FROM inbox WHERE consumer = $1 AND event_key = ANY($2::bytea[])',
    [consumer, [...byKey.values()].map((e) => e.key)],
  );
  for (const row of rows) byKey.delete(row.event_key.toString('hex'));
  return [...byKey.values()];
}

/**
 * Applies the events that have not taken effect yet and records their keys.
 * The caller must hold the `consumer_partition` row lock, taken by an earlier
 * statement: only then does the lookup see everything committed before the lock.
 */
export async function applyNew(
  tx: PoolClient,
  consumer: string,
  events: WebhookEvent[],
  effect: Effect,
): Promise<void> {
  const fresh = await unseen(tx, consumer, events);
  if (fresh.length === 0) return;
  const keys = fresh.map((e) => e.key);
  await effect(tx, fresh);
  await tx.query(
    `INSERT INTO inbox (consumer, event_key, day)
     SELECT $1, key, (now() AT TIME ZONE 'UTC')::date FROM unnest($2::bytea[]) AS key`,
    [consumer, keys],
  );
  await tx.query(
    `UPDATE failed_event SET state = 'resolved', next_attempt_at = NULL, body = NULL
     WHERE consumer = $1 AND event_key = ANY($2::bytea[]) AND state <> 'resolved'`,
    [consumer, keys],
  );
}

export async function recordFailure(
  tx: PoolClient,
  consumer: string,
  partition: number,
  event: WebhookEvent,
  error: unknown,
): Promise<void> {
  const meta: EventMeta = metaOf(event);
  // A repeated delivery of an event that is already waiting must not reset its retries.
  await tx.query(
    `INSERT INTO failed_event AS f
       (consumer, event_key, partition, headers, body, state, attempts, next_attempt_at, last_error)
     VALUES ($1, $2, $3, $4, $5, 'retrying', 0, now() + $6 * interval '1 ms', $7)
     ON CONFLICT (consumer, event_key) DO UPDATE SET
       headers = excluded.headers, body = excluded.body, state = 'retrying', attempts = 0,
       next_attempt_at = excluded.next_attempt_at, last_error = excluded.last_error,
       first_failed_at = now()
     WHERE f.state = 'resolved'`,
    [consumer, event.key, partition, meta, event.body, retryDelayMs(0), errorText(error)],
  );
}

export const errorText = (error: unknown): string =>
  String(error).replaceAll('\0', '').slice(0, 1_000);

/** True if the database, not the event, is the problem: the work should wait, not be recorded as failed. */
export function isUnavailable(error: unknown): boolean {
  if (error instanceof UnavailableError) return true;
  if (error instanceof DeliveryError) return false;
  const { code = '', message = '' } = error as { code?: string; message?: string };
  // SQLSTATE classes: connection, rollback (deadlock), resources, operator, system.
  if (/^(08|40|53|57|58)[0-9A-Z]{3}$/.test(code)) return true;
  if (/^(ECONN|ETIMEDOUT|EPIPE|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH)/.test(code)) return true;
  return /Connection terminated|connection timeout|timeout exceeded when trying|not queryable/i.test(
    message,
  );
}
