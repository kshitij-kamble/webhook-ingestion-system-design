import type { Pool } from 'pg';
import type { WebhookEvent } from '../event.ts';
import {
  advance,
  applyNew,
  DeliveryError,
  type Effect,
  lockPosition,
  recordFailure,
  transaction,
  UnavailableError,
  unseen,
} from './apply.ts';
import type { Breaker } from './breaker.ts';
import { dueEvents, retryOne } from './retry.ts';
import type { Processor } from './worker.ts';

/** Calls an outside service. It must send the event key as the idempotency key. */
export type Call = (event: WebhookEvent) => Promise<void>;

const nothing: Effect = async () => {};

/**
 * Sends each event to an outside service, then records it. The call cannot join the
 * transaction, so a crash between the two repeats the call with the same key.
 */
export function externalProcessor(
  pool: Pool,
  consumer: string,
  call: Call,
  breaker: Breaker,
  concurrency = 50,
): Processor {
  const limited = limit(concurrency);

  /** Returns the failure, null for success, or undefined if the breaker forbade the call. */
  const attempt = (event: WebhookEvent): Promise<DeliveryError | null | undefined> =>
    limited(async () => {
      const report = breaker.start();
      if (!report) return undefined;
      try {
        await call(event);
        report(true);
        return null;
      } catch (error) {
        report(false);
        return new DeliveryError(error instanceof Error ? error.message : String(error));
      }
    });

  return {
    ready: () => breaker.ready,

    async apply(partition, expected, records) {
      const last = records.at(-1);
      if (!last) return;
      const events = await unseen(
        pool,
        consumer,
        records.map((r) => r.event),
      );
      const done: WebhookEvent[] = [];
      const failed: { event: WebhookEvent; error: Error }[] = [];
      let interrupted = false;
      await Promise.all(
        events.map(async (event) => {
          const error = await attempt(event);
          if (error === undefined) interrupted = true;
          else if (error === null) done.push(event);
          else failed.push({ event, error });
        }),
      );

      if (interrupted || (failed.length > 0 && !breaker.closed)) {
        // The service is bad, not these events. Remember what worked, blame no event,
        // and leave the position where it is.
        await transaction(pool, async (tx) => {
          await lockPosition(tx, consumer, partition);
          await applyNew(tx, consumer, done, nothing);
        });
        throw new UnavailableError('the outside service is failing');
      }

      await transaction(pool, async (tx) => {
        await advance(tx, consumer, partition, expected, last);
        await applyNew(tx, consumer, done, nothing);
        // A retry may have succeeded since we looked.
        const stillFailed = new Set(
          await unseen(
            tx,
            consumer,
            failed.map((f) => f.event),
          ),
        );
        for (const { event, error } of failed) {
          if (stillFailed.has(event)) await recordFailure(tx, consumer, partition, event, error);
        }
      });
    },

    async tick() {
      for (const { partition, event } of await dueEvents(pool, consumer)) {
        const [fresh] = await unseen(pool, consumer, [event]);
        const error = fresh ? await attempt(fresh) : null;
        if (error === undefined) return; // the service is down: retries wait, and are not used up
        if (error && !breaker.closed) return;
        await retryOne(pool, consumer, partition, event.key, async () => {
          if (error) throw error;
        });
      }
    },
  };
}

/** Delivers by HTTP POST. Any status outside 2xx is a failure. */
export const httpCall =
  (url: string, timeoutMs = 5_000): Call =>
  async (event) => {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': event.contentType || 'application/octet-stream',
        'idempotency-key': event.key.toString('hex'),
        'webhook-event-type': event.eventType,
      },
      body: new Uint8Array(event.body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    await response.arrayBuffer(); // frees the connection
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
  };

/** Runs at most `max` tasks at once. */
function limit(max: number): <T>(task: () => Promise<T>) => Promise<T> {
  let running = 0;
  const waiting: (() => void)[] = [];
  return async (task) => {
    if (running >= max) await new Promise<void>((resolve) => waiting.push(resolve));
    else running++;
    try {
      return await task();
    } finally {
      const next = waiting.shift();
      if (next)
        next(); // hands its slot over
      else running--;
    }
  };
}
