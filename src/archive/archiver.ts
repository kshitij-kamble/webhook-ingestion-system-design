import { promisify } from 'node:util';
import { gunzip, gzip } from 'node:zlib';
import type { Pool } from 'pg';
import { fromLine, toLine, type WebhookEvent } from '../event.ts';
import type { ObjectStore } from '../storage/objects.ts';
import {
  advance,
  FencedError,
  type LogRecord,
  transaction,
  UnavailableError,
} from '../worker/apply.ts';
import type { Processor } from '../worker/worker.ts';

interface Chunk {
  records: LogRecord[];
  bytes: number;
  startedAt: number;
}

export interface ArchiveOptions {
  maxBytes?: number;
  maxAgeMs?: number;
  /** Body bytes held in memory over all partitions. Past this, objects are stored early. */
  maxTotalBytes?: number;
}

const digits = (n: number): string => String(n).padStart(15, '0');
const folder = (topic: string, partition: number): string => `archive/${topic}/${partition}/`;

/**
 * Copies the log to object storage, one object per partition for each 64 MB or 5
 * minutes, or sooner if memory is short. The position moves only after the object is stored, so a crash can
 * repeat records but never skip them. Readers drop repeats by offset.
 */
export function archiveProcessor(
  pool: Pool,
  consumer: string,
  topic: string,
  objects: ObjectStore,
  { maxBytes = 64_000_000, maxAgeMs = 300_000, maxTotalBytes = 256_000_000 }: ArchiveOptions = {},
): Processor {
  const chunks = new Map<number, Chunk>();

  const store = async (partition: number, { records }: Chunk): Promise<void> => {
    const first = records[0] as LogRecord;
    const last = records.at(-1) as LogRecord;
    const lines = records.map((r) => toLine(r.event)).join('\n');
    const name = `${folder(topic, partition)}${digits(first.offset)}-${digits(last.offset)}.ndjson.gz`;
    try {
      await objects.put(name, await promisify(gzip)(lines), 30_000);
    } catch (error) {
      throw new UnavailableError(`archive not stored: ${(error as Error).message}`);
    }
    await transaction(pool, (tx) => advance(tx, consumer, partition, first.offset, last));
  };

  return {
    async apply(partition, expected, records) {
      let chunk = chunks.get(partition);
      const next = (chunk?.records.at(-1)?.offset ?? -1) + 1;
      // The position was reloaded, so what we hold is out of date.
      if (!chunk || next !== expected) chunk = { records: [], bytes: 0, startedAt: Date.now() };
      chunks.set(partition, chunk);
      chunk.records.push(...records);
      chunk.bytes += records.reduce((sum, r) => sum + r.event.body.length, 0);
      const total = [...chunks.values()].reduce((sum, c) => sum + c.bytes, 0);
      // When memory is short, chunks of at least average size go first, to avoid tiny objects.
      const early = total >= maxTotalBytes && chunk.bytes >= total / chunks.size;
      if (chunk.bytes < maxBytes && !early) return;
      chunks.delete(partition);
      await store(partition, chunk);
    },

    async tick(reload) {
      const old = [...chunks].filter(([, c]) => Date.now() - c.startedAt >= maxAgeMs);
      for (const [partition, chunk] of old) {
        // Taken out first: records arriving during the write start a new chunk.
        if (chunks.get(partition) !== chunk) continue;
        chunks.delete(partition);
        try {
          await store(partition, chunk);
        } catch (error) {
          if (!(error instanceof FencedError)) {
            console.warn(JSON.stringify({ msg: 'archive will retry', error: String(error) }));
          }
          reload(partition);
        }
      }
    },
  };
}

/** Reads one partition back in log order, each record once. */
export async function readArchive(
  objects: ObjectStore,
  topic: string,
  partition: number,
): Promise<WebhookEvent[]> {
  const byOffset = new Map<number, WebhookEvent>();
  const prefix = folder(topic, partition);
  for (const name of await objects.list(prefix)) {
    const first = Number(name.slice(prefix.length, prefix.length + 15));
    const text = (await promisify(gunzip)(await objects.get(name))).toString();
    text.split('\n').forEach((line, i) => {
      byOffset.set(first + i, fromLine(line));
    });
  }
  return [...byOffset].sort(([a], [b]) => a - b).map(([, event]) => event);
}
