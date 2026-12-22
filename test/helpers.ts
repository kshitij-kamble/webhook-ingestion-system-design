import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Pool } from 'pg';
import { config } from '../src/config.ts';
import { eventKey, type WebhookEvent } from '../src/event.ts';
import { createInboxDays, createPool, migrate } from '../src/ops/database.ts';
import { createTopic, deleteTopic } from '../src/ops/topic.ts';
import { ObjectStore } from '../src/storage/objects.ts';
import type { LogRecord } from '../src/worker/apply.ts';

export interface Lab {
  name: string;
  pool: Pool;
  objects: ObjectStore;
  close(): Promise<void>;
}

/** A schema, and if asked a topic and a bucket, that belong to one test only. */
export async function createLab({ log = false } = {}): Promise<Lab> {
  const name = `test_${randomUUID().slice(0, 8)}`;
  const admin = createPool(config.databaseUrl);
  await admin.query(`CREATE SCHEMA ${name}`);
  const pool = createPool(config.databaseUrl, name);
  await migrate(pool);
  await createInboxDays(pool);
  const objects = new ObjectStore({ ...config.s3, bucket: name.replace('_', '-') });
  if (log) await Promise.all([createTopic(config.brokers, name), objects.createBucket()]);
  return {
    name,
    pool,
    objects,
    async close() {
      await pool.end();
      await admin.query(`DROP SCHEMA ${name} CASCADE`);
      await admin.end();
      if (log) await deleteTopic(config.brokers, name);
    },
  };
}

export async function until(done: () => Promise<boolean> | boolean, timeoutMs: number) {
  const deadline = Date.now() + timeoutMs;
  while (!(await done())) {
    if (Date.now() > deadline) throw new Error(`not done within ${timeoutMs} ms`);
    await sleep(100);
  }
}

export function makeEvent(
  source: string,
  eventId: string = randomUUID(),
  body = '{}',
): WebhookEvent {
  return {
    key: eventKey(source, eventId),
    source,
    provider: 'test',
    eventId,
    eventType: '',
    receivedAt: Date.now(),
    contentType: 'application/json',
    body: Buffer.from(body),
  };
}

export const toRecords = (events: WebhookEvent[], firstOffset = 0): LogRecord[] =>
  events.map((event, i) => ({ offset: firstOffset + i, appendedAt: Date.now(), event }));

/** Times each event of a source took effect, by event ID. */
export async function effects(pool: Pool, source: string): Promise<Map<string, number>> {
  const { rows } = await pool.query<{ event_id: string; n: number }>(
    'SELECT event_id, count(*)::int AS n FROM ledger WHERE source = $1 GROUP BY 1',
    [source],
  );
  return new Map(rows.map((r) => [r.event_id, r.n]));
}

export async function startAt(pool: Pool, consumer: string, partition: number, offset = 0) {
  await pool.query('INSERT INTO consumer_partition VALUES ($1, $2, $3)', [
    consumer,
    partition,
    offset,
  ]);
}

export const position = async (pool: Pool, consumer: string, partition: number): Promise<number> =>
  Number(
    (
      await pool.query(
        'SELECT next_offset FROM consumer_partition WHERE consumer = $1 AND partition = $2',
        [consumer, partition],
      )
    ).rows[0]?.next_offset,
  );
