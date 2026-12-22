import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';

export type Scheme = 'stripe' | 'github' | 'standard' | 'body-hash';

export interface Source {
  scheme: Scheme;
  /** Several secrets may be active at once, so one can be rotated without rejecting events. */
  secrets: string[];
}

export type Verdict =
  { ok: true; eventId: string } | { ok: false; status: 400 | 401; reason: string };

const TOLERANCE_SECONDS = 300;

const reject = (reason: string): Verdict => ({ ok: false, status: 401, reason });

const hmac = (secret: string | Buffer, ...parts: (string | Buffer)[]): Buffer => {
  const h = createHmac('sha256', secret);
  for (const part of parts) h.update(part);
  return h.digest();
};

const equal = (a: Buffer, b: Buffer): boolean => a.length === b.length && timingSafeEqual(a, b);

const matchesAny = (expected: Buffer[], given: Buffer[]): boolean =>
  expected.some((e) => given.some((g) => equal(e, g)));

const isFresh = (timestamp: string, nowMs: number): boolean =>
  /^\d+$/.test(timestamp) && Math.abs(nowMs / 1000 - Number(timestamp)) <= TOLERANCE_SECONDS;

const withId = (eventId: unknown): Verdict =>
  typeof eventId === 'string' && eventId !== ''
    ? { ok: true, eventId }
    : { ok: false, status: 400, reason: 'no event ID' };

/** Checks a request against the raw body. The body is parsed only after its signature is verified. */
export function verify(
  { scheme, secrets }: Source,
  headers: IncomingHttpHeaders,
  body: Buffer,
  nowMs = Date.now(),
): Verdict {
  const header = (name: string): string => String(headers[name] ?? '');

  switch (scheme) {
    case 'stripe': {
      const fields = header('stripe-signature')
        .split(',')
        .map((f) => f.trim().split('=', 2));
      const t = fields.find(([k]) => k === 't')?.[1] ?? '';
      const given = fields.filter(([k]) => k === 'v1').map(([, v]) => Buffer.from(v ?? '', 'hex'));
      const expected = secrets.map((s) => hmac(s, `${t}.`, body));
      if (!matchesAny(expected, given)) return reject('bad signature');
      if (!isFresh(t, nowMs)) return reject('timestamp outside tolerance');
      return withId(jsonId(body));
    }
    case 'standard': {
      const id = header('webhook-id');
      const t = header('webhook-timestamp');
      const given = header('webhook-signature')
        .split(' ')
        .filter((s) => s.startsWith('v1,'))
        .map((s) => Buffer.from(s.slice(3), 'base64'));
      const expected = secrets.map((s) =>
        hmac(Buffer.from(s.replace(/^whsec_/, ''), 'base64'), `${id}.${t}.`, body),
      );
      if (!matchesAny(expected, given)) return reject('bad signature');
      if (!isFresh(t, nowMs)) return reject('timestamp outside tolerance');
      return withId(id);
    }
    case 'github':
    case 'body-hash': {
      const given = Buffer.from(header('x-hub-signature-256').replace(/^sha256=/, ''), 'hex');
      const expected = secrets.map((s) => hmac(s, body));
      if (!matchesAny(expected, [given])) return reject('bad signature');
      // GitHub signs neither the delivery ID nor a timestamp: see DESIGN.md, section 3.
      return withId(
        scheme === 'github'
          ? header('x-github-delivery')
          : createHash('sha256').update(body).digest('hex'),
      );
    }
  }
}

function jsonId(body: Buffer): unknown {
  try {
    return JSON.parse(body.toString('utf8'))?.id;
  } catch {
    return undefined;
  }
}
