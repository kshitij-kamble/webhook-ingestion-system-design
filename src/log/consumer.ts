import { setTimeout as sleep } from 'node:timers/promises';
import kafka, { type Message } from '@confluentinc/kafka-javascript';
import { eventKey } from '../event.ts';
import { isUnavailable, type LogRecord, UnavailableError } from '../worker/apply.ts';

/** Returns where to start reading. `logStart` is the oldest offset the log still has. */
export type LoadPosition = (partition: number, logStart: number) => Promise<number>;

/**
 * Reads batches from the log. Positions come from the database, not from the
 * consumer group: the group only shares out partitions.
 */
export class LogConsumer {
  #topic: string;
  #consumer: InstanceType<typeof kafka.KafkaConsumer>;
  #loadPosition: LoadPosition;
  #fatal: Error | null = null;
  #assignment = 0;

  constructor(brokers: string, topic: string, group: string, loadPosition: LoadPosition) {
    this.#topic = topic;
    this.#loadPosition = loadPosition;
    this.#consumer = new kafka.KafkaConsumer(
      {
        'bootstrap.servers': brokers,
        'group.id': group,
        'enable.auto.commit': false,
        'session.timeout.ms': 10_000,
        'reconnect.backoff.max.ms': 1_000,
        rebalance_cb: (error: { code: number }, assignment: { partition: number }[]) => {
          this.#assignment++;
          if (error.code === kafka.CODES.ERRORS.ERR__ASSIGN_PARTITIONS) {
            void this.#assign(assignment.map((a) => a.partition));
          } else {
            this.#consumer.unassign();
          }
        },
      } as never,
      // Never skip ahead silently if the log no longer has our position.
      { 'auto.offset.reset': 'error' },
    );
    this.#consumer.setDefaultConsumeTimeout(200);
    this.#consumer.on('event.error', (error) => {
      if (error.code === kafka.CODES.ERRORS.ERR__AUTO_OFFSET_RESET)
        this.#fatal = new Error(error.message);
    });
  }

  async connect(): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      this.#consumer.connect({ timeout: 10_000 }, (e) => (e ? reject(e) : resolve()));
    });
    this.#consumer.subscribe([this.#topic]);
  }

  /** Loads the positions, waiting as long as needed, then starts reading. */
  async #assign(partitions: number[]): Promise<void> {
    const current = this.#assignment;
    while (current === this.#assignment) {
      try {
        const assignment = await Promise.all(
          partitions.map(async (partition) => ({
            topic: this.#topic,
            partition,
            offset: await this.position(partition),
          })),
        );
        // The partitions may have been taken away again while we were loading.
        if (current !== this.#assignment) return;
        this.#consumer.assign(assignment);
        for (const partition of partitions) this.resume(partition);
        return;
      } catch (error) {
        if (!isUnavailable(error)) {
          this.#fatal = error as Error;
          return;
        }
        await sleep(1_000);
      }
    }
  }

  assigned(): number[] {
    return this.#consumer.assignments().map((a) => a.partition);
  }

  pause(partition: number): void {
    this.#consumer.pause([{ topic: this.#topic, partition }]);
  }

  resume(partition: number): void {
    this.#consumer.resume([{ topic: this.#topic, partition }]);
  }

  async position(partition: number): Promise<number> {
    const logStart = await new Promise<number>((resolve, reject) => {
      this.#consumer.queryWatermarkOffsets(this.#topic, partition, 5_000, (e, o) =>
        e ? reject(new UnavailableError(e.message)) : resolve(o.lowOffset),
      );
    });
    return this.#loadPosition(partition, logStart);
  }

  async seek(partition: number, offset: number): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      this.#consumer.seek({ topic: this.#topic, partition, offset }, 5_000, (e) =>
        e ? reject(new UnavailableError(e.message)) : resolve(),
      );
    });
  }

  /** Up to `max` records, grouped by partition and in log order. */
  async poll(max: number): Promise<Map<number, LogRecord[]>> {
    if (this.#fatal) throw this.#fatal;
    const messages = await new Promise<Message[]>((resolve, reject) => {
      this.#consumer.consume(max, (e, m) => {
        if (!e) resolve(m);
        else if (e.isFatal || e.code === kafka.CODES.ERRORS.ERR__AUTO_OFFSET_RESET) reject(e);
        else reject(new UnavailableError(e.message));
      });
    });
    const byPartition = Map.groupBy(messages, (m) => m.partition);
    return new Map([...byPartition].map(([partition, group]) => [partition, group.map(decode)]));
  }

  async close(): Promise<void> {
    this.#assignment++; // stops a pending assignment
    await new Promise<void>((resolve) => this.#consumer.disconnect(() => resolve()));
  }
}

function decode(m: Message): LogRecord {
  const headers = Object.assign({}, ...(m.headers ?? [])) as Record<string, Buffer | string>;
  const text = (name: string): string => String(headers[name] ?? '');
  const source = text('source');
  const eventId = text('event_id');
  return {
    offset: m.offset,
    appendedAt: m.timestamp ?? Date.now(),
    event: {
      key: eventKey(source, eventId),
      source,
      provider: text('provider'),
      eventId,
      eventType: text('event_type'),
      receivedAt: Number(text('received_at')),
      contentType: text('content_type'),
      body: m.value ?? Buffer.alloc(0),
    },
  };
}
