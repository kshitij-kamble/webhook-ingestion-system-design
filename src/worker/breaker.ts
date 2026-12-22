export interface BreakerOptions {
  /** How many recent calls to judge by. Fewer calls than this never open it. */
  window?: number;
  /** How many trial calls to allow after the pause. */
  probes?: number;
  cooldownMs?: number;
}

/**
 * Tells a bad service from a bad event. It opens when at least half of the recent
 * calls failed, waits, then lets a few trial calls through. The majority of the
 * trials decides, so one bad event cannot keep a healthy service cut off.
 */
export class Breaker {
  #state: 'closed' | 'open' | 'probing' = 'closed';
  #results: boolean[] = [];
  #started = 0;
  #openedAt = 0;
  #period = 0;
  #window: number;
  #probes: number;
  #cooldownMs: number;

  constructor({ window = 20, probes = 5, cooldownMs = 5_000 }: BreakerOptions = {}) {
    this.#window = window;
    this.#probes = probes;
    this.#cooldownMs = cooldownMs;
  }

  get closed(): boolean {
    return this.#state === 'closed';
  }

  /** True if a call may start now. */
  get ready(): boolean {
    if (this.#state === 'open') return Date.now() - this.#openedAt >= this.#cooldownMs;
    return this.#state === 'closed' || this.#started < this.#probes;
  }

  /** Asks to make a call. Returns a function to report its result, or null if it must not start. */
  start(): ((ok: boolean) => void) | null {
    if (!this.ready) return null;
    if (this.#state === 'open') this.#enter('probing');
    this.#started++;
    const period = this.#period;
    // A call that started before the last change of state says nothing about the present.
    return (ok) => {
      if (period === this.#period) this.#record(ok);
    };
  }

  #record(ok: boolean): void {
    const size = this.#state === 'probing' ? this.#probes : this.#window;
    this.#results.push(ok);
    if (this.#results.length > size) this.#results.shift();
    if (this.#results.length < size) return;
    const failed = this.#results.filter((r) => !r).length;
    if (failed * 2 >= size) this.#enter('open');
    else if (this.#state === 'probing') this.#enter('closed');
  }

  #enter(state: 'closed' | 'open' | 'probing'): void {
    this.#state = state;
    this.#results = [];
    this.#started = 0;
    this.#period++;
    if (state === 'open') this.#openedAt = Date.now();
  }
}
