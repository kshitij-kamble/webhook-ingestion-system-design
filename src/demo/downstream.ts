import { createServer, type Server } from 'node:http';

export interface Downstream {
  server: Server;
  /** While true, every call fails with a 503. */
  down: boolean;
  calls: number;
  /** How often each idempotency key was received. The effect happens on the first only. */
  received: Map<string, number>;
}

/** A stand-in for an outside service that honours idempotency keys. */
export function createDownstream(): Downstream {
  const state: Downstream = {
    down: false,
    calls: 0,
    received: new Map(),
    server: createServer((req, res) => {
      req.resume().on('end', () => {
        state.calls++;
        if (state.down) return res.writeHead(503).end();
        const key = String(req.headers['idempotency-key']);
        state.received.set(key, (state.received.get(key) ?? 0) + 1);
        res.writeHead(200).end();
      });
    }),
  };
  return state;
}

if (import.meta.main) {
  const downstream = createDownstream();
  downstream.server.listen(8090, () => console.log('fake downstream listening on 8090'));
  setInterval(() => {
    console.log(JSON.stringify({ calls: downstream.calls, effects: downstream.received.size }));
  }, 5_000);
}
