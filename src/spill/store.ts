import { randomUUID } from 'node:crypto';
import { fromLine, toLine, type WebhookEvent } from '../event.ts';
import type { ObjectStore } from '../storage/objects.ts';

const WAIT_MS = 100;
const MAX_BATCH_BYTES = 4_000_000;
const WRITE_TIMEOUT_MS = 2_800;
const PREFIX = 'spill/';

interface Batch {
  events: WebhookEvent[];
  bytes: number;
  written: Promise<void>;
  flush: () => void;
}

/** Object storage used while the log is unavailable. Groups events to limit the write rate. */
export class SpillStore {
  #objects: ObjectStore;
  #open: Batch | null = null;

  constructor(objects: ObjectStore) {
    this.#objects = objects;
  }

  /** Resolves once the object holding this event is stored. */
  append(event: WebhookEvent): Promise<void> {
    this.#open ??= this.#newBatch();
    const batch = this.#open;
    batch.events.push(event);
    batch.bytes += event.body.length;
    if (batch.bytes >= MAX_BATCH_BYTES) batch.flush();
    return batch.written;
  }

  #newBatch(): Batch {
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    const batch: Batch = {
      events: [],
      bytes: 0,
      written: promise,
      flush: () => {
        clearTimeout(timer);
        if (this.#open === batch) this.#open = null;
        this.#write(batch.events).then(resolve, reject);
      },
    };
    const timer = setTimeout(batch.flush, WAIT_MS);
    return batch;
  }

  async #write(events: WebhookEvent[]): Promise<void> {
    // The name starts with the oldest receive time, so listing finds the oldest first.
    const oldest = Math.min(...events.map((e) => e.receivedAt));
    await this.#objects.put(
      `${PREFIX}${String(oldest).padStart(15, '0')}-${randomUUID()}.ndjson`,
      events.map(toLine).join('\n'),
      WRITE_TIMEOUT_MS,
    );
  }

  /** Oldest first. */
  list(limit = 100): Promise<string[]> {
    return this.#objects.list(PREFIX, limit);
  }

  /** Receive time of the oldest event still waiting here, or null if there is none. */
  async oldest(): Promise<number | null> {
    const [name] = await this.list(1);
    return name ? Number(name.slice(PREFIX.length, PREFIX.length + 15)) : null;
  }

  async read(name: string): Promise<WebhookEvent[]> {
    const text = (await this.#objects.get(name)).toString();
    return text.split('\n').filter(Boolean).map(fromLine);
  }

  remove(name: string): Promise<void> {
    return this.#objects.remove(name);
  }
}
