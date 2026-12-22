import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { Agent, request } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';

export interface LoadOptions {
  /** Full URL of a source that uses GitHub signatures. */
  url: string;
  secret: string;
  /** Requests in flight at any time. */
  concurrency: number;
  bodyBytes?: number;
  /** Share of requests that repeat an event already accepted. */
  duplicates?: number;
}

export interface LoadResult {
  /** IDs that got a 202. These must never be lost. */
  accepted: Set<string>;
  /** How many requests ended with each status. 0 means no answer. */
  statuses: Record<number, number>;
  repeats: number;
  latenciesMs: number[];
  seconds: number;
}

/** Sends signed webhooks until `signal` is aborted. */
export async function runLoad(options: LoadOptions, signal: AbortSignal): Promise<LoadResult> {
  const { url, secret, concurrency, bodyBytes = 5_000, duplicates = 0.1 } = options;
  const agent = new Agent({ keepAlive: true, maxSockets: concurrency });
  const padding = randomBytes(Math.ceil(bodyBytes / 2)).toString('hex');
  const accepted = new Set<string>();
  const recent: string[] = [];
  const result = {
    statuses: {} as Record<number, number>,
    repeats: 0,
    latenciesMs: [] as number[],
  };
  const started = performance.now();

  const send = (id: string): Promise<number> => {
    const start = `{"id":"${id}","data":"`;
    const body = `${start}${padding.slice(0, Math.max(0, bodyBytes - start.length - 2))}"}`;
    const signature = createHmac('sha256', secret).update(body).digest('hex');
    return new Promise((resolve) => {
      const req = request(url, {
        method: 'POST',
        agent,
        timeout: 15_000,
        headers: {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(body),
          'x-github-delivery': id,
          'x-hub-signature-256': `sha256=${signature}`,
        },
      });
      req.on('response', (res) => res.resume().on('end', () => resolve(res.statusCode ?? 0)));
      req.on('timeout', () => req.destroy());
      req.on('error', () => resolve(0));
      req.on('close', () => resolve(0)); // no effect if already resolved
      req.end(body);
    });
  };

  const client = async (): Promise<void> => {
    while (!signal.aborted) {
      const old = Math.random() < duplicates && recent[Math.floor(Math.random() * recent.length)];
      const id = old || randomUUID();
      const sentAt = performance.now();
      const status = await send(id);
      result.statuses[status] = (result.statuses[status] ?? 0) + 1;
      if (status === 202) {
        result.latenciesMs.push(performance.now() - sentAt);
        accepted.add(id);
        if (old) result.repeats++;
        recent[Math.floor(Math.random() * 1_000)] ??= id;
      } else if (status === 0) {
        await sleep(100); // nobody is listening: do not spin
      }
    }
  };
  await Promise.all(Array.from({ length: concurrency }, client));
  agent.destroy();
  return { accepted, ...result, seconds: (performance.now() - started) / 1_000 };
}

export function percentile(values: number[], p: number): number {
  const sorted = Float64Array.from(values).sort();
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] ?? Number.NaN;
}

if (import.meta.main) {
  const seconds = Number(process.argv[2] ?? 20);
  const concurrency = Number(process.argv[3] ?? 64);
  const url = process.argv[4] ?? 'http://127.0.0.1:8080/webhooks/github-demo';
  const r = await runLoad(
    { url, secret: 'demo-github-secret', concurrency },
    AbortSignal.timeout(seconds * 1_000),
  );
  console.log({
    requestsPerSecond: Math.round(r.latenciesMs.length / r.seconds),
    distinctEvents: r.accepted.size,
    repeats: r.repeats,
    statuses: r.statuses,
    p50ms: Math.round(percentile(r.latenciesMs, 50)),
    p99ms: Math.round(percentile(r.latenciesMs, 99)),
  });
}
