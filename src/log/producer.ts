import kafka from '@confluentinc/kafka-javascript';
import { partitionFor, type WebhookEvent } from '../event.ts';

const APPEND_TIMEOUT_MS = 3_000;

/** Appends events to the log. An append resolves once a majority of replicas have fsynced it. */
export class LogProducer {
  #topic: string;
  #ready = false;
  #producer: InstanceType<typeof kafka.HighLevelProducer>;

  constructor(brokers: string, topic: string) {
    this.#topic = topic;
    this.#producer = new kafka.HighLevelProducer(
      {
        'bootstrap.servers': brokers,
        'linger.ms': 5,
        'reconnect.backoff.max.ms': 1_000,
      },
      { 'request.required.acks': -1, 'message.timeout.ms': APPEND_TIMEOUT_MS },
    );
    this.#producer.setPollInterval(5);
    this.#producer.on('event.error', () => {}); // delivery errors reach each append
    this.#connect();
  }

  #connect(): void {
    this.#producer.connect({ timeout: 5_000 }, (error) => {
      if (error) setTimeout(() => this.#connect(), 1_000).unref();
      else this.#ready = true;
    });
  }

  async append(e: WebhookEvent): Promise<void> {
    if (!this.#ready) throw new Error('log not connected');
    const headers = [
      { v: '1' },
      { source: e.source },
      { provider: e.provider },
      { event_id: e.eventId },
      { event_type: e.eventType },
      { received_at: String(e.receivedAt) },
      { content_type: e.contentType },
    ];
    await new Promise<void>((resolve, reject) => {
      this.#producer.produce(
        this.#topic,
        partitionFor(e.key),
        e.body,
        e.key,
        null,
        headers as never,
        (error: unknown) => (error ? reject(error) : resolve()),
      );
    });
  }

  async close(): Promise<void> {
    if (!this.#ready) return;
    await new Promise<void>((resolve) => this.#producer.flush(5_000, () => resolve()));
    await new Promise<void>((resolve) => this.#producer.disconnect(() => resolve()));
  }
}
