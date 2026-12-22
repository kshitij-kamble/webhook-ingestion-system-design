import { createServer, type IncomingMessage, type Server } from 'node:http';
import { eventKey } from '../event.ts';
import { type Source, verify } from './signatures.ts';
import type { DurableStore } from './store.ts';

/** The demo has no large-body storage, so it refuses what the log cannot take. */
const MAX_BODY = 900_000;
const MAX_IN_FLIGHT = 2_000;

export function createIntake(sources: Record<string, Source>, store: DurableStore): Server {
  const bySource = new Map(Object.entries(sources));
  let inFlight = 0;

  const handle = async (req: IncomingMessage): Promise<number> => {
    if (req.method === 'GET' && req.url === '/healthz') return 200;
    const name = /^\/webhooks\/([\w-]+)$/.exec(req.url ?? '')?.[1] ?? '';
    const source = bySource.get(name);
    if (!source || req.method !== 'POST') return 404;

    const body = await readBody(req);
    if (!body) return 413;

    const verdict = verify(source, req.headers, body);
    if (!verdict.ok) {
      console.warn(JSON.stringify({ msg: 'rejected', source: name, reason: verdict.reason }));
      return verdict.status;
    }

    await store.put({
      key: eventKey(name, verdict.eventId),
      source: name,
      provider: source.scheme,
      eventId: verdict.eventId,
      eventType: source.scheme === 'github' ? String(req.headers['x-github-event'] ?? '') : '',
      receivedAt: Date.now(),
      contentType: String(req.headers['content-type'] ?? ''),
      body,
    });
    return 202;
  };

  return createServer(async (req, res) => {
    let status = 503;
    if (inFlight < MAX_IN_FLIGHT) {
      inFlight++;
      try {
        status = await handle(req);
      } catch (error) {
        console.error(JSON.stringify({ msg: 'not stored', error: String(error) }));
      } finally {
        inFlight--;
      }
    }
    // An unread body would otherwise be mistaken for the next request.
    if (!req.complete) res.setHeader('connection', 'close');
    res.writeHead(status).end();
  });
}

async function readBody(req: IncomingMessage): Promise<Buffer | null> {
  if (Number(req.headers['content-length'] ?? 0) > MAX_BODY) return null;
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > MAX_BODY) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
