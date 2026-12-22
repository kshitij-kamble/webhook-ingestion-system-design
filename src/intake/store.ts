import type { WebhookEvent } from '../event.ts';

export type Append = (event: WebhookEvent) => Promise<void>;

const FAILURES_TO_OPEN = 5;
const PROBE_EVERY_MS = 2_000;

/**
 * Stores an event durably: in the log, or in the spill store if the log does not
 * confirm. Resolves only once one of them has. Rejects if neither did.
 */
export class DurableStore {
  readonly counts = { log: 0, spill: 0 };
  #log: Append;
  #spill: Append;
  #failures = 0;
  #nextProbe = 0;

  constructor(log: Append, spill: Append) {
    this.#log = log;
    this.#spill = spill;
  }

  async put(event: WebhookEvent): Promise<'log' | 'spill'> {
    if (this.#shouldTryLog()) {
      try {
        await this.#log(event);
        this.#failures = 0;
        this.counts.log++;
        return 'log';
      } catch {
        // The append may still have succeeded. The inbox absorbs the duplicate.
        this.#failures++;
      }
    }
    await this.#spill(event);
    this.counts.spill++;
    return 'spill';
  }

  /** After repeated failures, go straight to the spill store and only probe the log. */
  #shouldTryLog(): boolean {
    if (this.#failures < FAILURES_TO_OPEN) return true;
    const now = Date.now();
    if (now < this.#nextProbe) return false;
    this.#nextProbe = now + PROBE_EVERY_MS;
    return true;
  }
}
