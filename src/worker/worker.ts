import { setTimeout as sleep } from 'node:timers/promises';
import type { Pool } from 'pg';
import { LogConsumer } from '../log/consumer.ts';
import { FencedError, isUnavailable, type LogRecord } from './apply.ts';

/** What a consumer does with its records. */
export interface Processor {
  /**
   * Handles consecutive records of one partition and moves its stored position from
   * `expected` past them. If it throws FencedError or an "unavailable" error, the
   * worker reloads the position and reads the records again.
   */
  apply(partition: number, expected: number, records: LogRecord[]): Promise<void>;
  /** Runs about once a second. Calls `reload` for a partition whose records must be read again. */
  tick?(reload: (partition: number) => void): Promise<void>;
  /** False while reading more records would be pointless. */
  ready?(): boolean;
}

export interface WorkerOptions {
  pool: Pool;
  brokers: string;
  topic: string;
  consumer: string;
  processor: Processor;
  batchSize?: number;
}

const RETRY_MS = 1_000;

/** Reads the log and hands records to the processor. Runs until `signal` is aborted. */
export async function runWorker(options: WorkerOptions, signal: AbortSignal): Promise<void> {
  const { pool, brokers, topic, consumer, processor, batchSize = 500 } = options;
  const log = new LogConsumer(brokers, topic, `${topic}.${consumer}`, (partition, logStart) =>
    loadPosition(pool, consumer, partition, logStart),
  );

  // Partitions waiting for something to recover. They are paused, not abandoned: the worker
  // must keep polling, or the log would think it dead and give its partitions away.
  const stalled = new Set<number>();
  let nextReload = 0;
  const stall = (partition: number, error: unknown): void => {
    if (!stalled.has(partition)) {
      console.warn(JSON.stringify({ msg: 'pausing partition', partition, error: String(error) }));
    }
    stalled.add(partition);
    log.pause(partition);
  };

  const reload = async (): Promise<void> => {
    if (stalled.size === 0 || Date.now() < nextReload || processor.ready?.() === false) return;
    await Promise.all(
      [...stalled].map(async (partition) => {
        try {
          if (log.assigned().includes(partition)) {
            await log.seek(partition, await log.position(partition));
            log.resume(partition);
          }
          stalled.delete(partition);
        } catch (error) {
          if (!isUnavailable(error)) throw error;
          nextReload = Date.now() + RETRY_MS;
        }
      }),
    );
  };

  const handle = async (partition: number, records: LogRecord[]): Promise<void> => {
    try {
      // The first record's offset is the position we believe in. The database decides.
      await processor.apply(partition, records[0]?.offset ?? 0, records);
    } catch (error) {
      if (!(error instanceof FencedError) && !isUnavailable(error)) throw error;
      stall(partition, error);
    }
  };

  const ticks = async (): Promise<void> => {
    while (!signal.aborted) {
      try {
        await processor.tick?.((partition) => stall(partition, 'requested'));
      } catch (error) {
        console.warn(JSON.stringify({ msg: 'background work will resume', error: String(error) }));
      }
      await sleep(1_000, undefined, { signal }).catch(() => {});
    }
  };

  await log.connect();
  const background = ticks();
  try {
    while (!signal.aborted) {
      await reload();
      let batches: Map<number, LogRecord[]>;
      try {
        batches = await log.poll(batchSize);
      } catch (error) {
        if (!isUnavailable(error)) throw error;
        // Records read before the error are gone from the client, so read them again.
        for (const partition of log.assigned()) stall(partition, error);
        continue;
      }
      await Promise.all([...batches].map(([partition, records]) => handle(partition, records)));
    }
  } finally {
    await log.close();
  }
  await background;
}

/** Runs a worker process until it is asked to stop. */
export async function runUntilStopped(options: WorkerOptions): Promise<void> {
  const stop = new AbortController();
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => stop.abort());
  await runWorker(options, stop.signal);
  await options.pool.end();
}

async function loadPosition(
  pool: Pool,
  consumer: string,
  partition: number,
  logStart: number,
): Promise<number> {
  await pool.query(
    `INSERT INTO consumer_partition (consumer, partition, next_offset)
     VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
    [consumer, partition, logStart],
  );
  const { rows } = await pool.query<{ next_offset: string }>(
    'SELECT next_offset FROM consumer_partition WHERE consumer = $1 AND partition = $2',
    [consumer, partition],
  );
  const position = Number(rows[0]?.next_offset);
  if (position < logStart) {
    throw new Error(`events lost from the log: partition ${partition}, ${position}–${logStart}`);
  }
  return position;
}
