import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { test } from 'node:test';
import { type Source, verify } from '../../src/intake/signatures.ts';

const now = 1_700_000_000_000;
const t = String(now / 1000);
const body = Buffer.from('{"id":"evt_1"}');
const hex = (secret: string | Buffer, data: string) =>
  createHmac('sha256', secret).update(data).digest('hex');
const status = (v: ReturnType<typeof verify>) => (v.ok ? 202 : v.status);

const stripe: Source = { scheme: 'stripe', secrets: ['new', 'old'] };
const stripeHeader = (secret: string, time = t) => ({
  'stripe-signature': `t=${time},v1=${hex(secret, `${time}.${body}`)}`,
});

test('stripe: accepts either active secret and reads the ID from the body', () => {
  for (const secret of stripe.secrets) {
    assert.deepEqual(verify(stripe, stripeHeader(secret), body, now), {
      ok: true,
      eventId: 'evt_1',
    });
  }
});

test('stripe: rejects unsigned, unknown-secret, tampered and stale requests', () => {
  assert.equal(status(verify(stripe, {}, body, now)), 401);
  assert.equal(status(verify(stripe, stripeHeader('retired'), body, now)), 401);
  assert.equal(
    status(verify(stripe, stripeHeader('new'), Buffer.from('{"id":"evt_2"}'), now)),
    401,
  );
  assert.equal(status(verify(stripe, stripeHeader('new'), body, now + 301_000)), 401);
  // A fresh timestamp on an old signature must fail too.
  const forged = stripeHeader('new')['stripe-signature'].replace(t, String(Number(t) + 300));
  assert.equal(status(verify(stripe, { 'stripe-signature': forged }, body, now + 301_000)), 401);
});

test('stripe: a signed body without an ID is a 400', () => {
  for (const text of ['{}', 'not json', 'null']) {
    const header = { 'stripe-signature': `t=${t},v1=${hex('new', `${t}.${text}`)}` };
    assert.equal(status(verify(stripe, header, Buffer.from(text), now)), 400);
  }
});

test('github: matches the example in the GitHub docs', () => {
  const source: Source = { scheme: 'github', secrets: ["It's a Secret to Everybody"] };
  const headers = {
    'x-github-delivery': 'guid-1',
    'x-hub-signature-256':
      'sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17',
  };
  assert.deepEqual(verify(source, headers, Buffer.from('Hello, World!')), {
    ok: true,
    eventId: 'guid-1',
  });
  assert.equal(status(verify(source, headers, Buffer.from('Hello, World?'))), 401);
  assert.equal(status(verify(source, {}, Buffer.from('Hello, World!'))), 401);
});

test('standard webhooks: the signature covers the ID', () => {
  const key = Buffer.from('demo');
  const source: Source = { scheme: 'standard', secrets: [`whsec_${key.toString('base64')}`] };
  const sig = createHmac('sha256', key).update(`msg_1.${t}.${body}`).digest('base64');
  const headers = {
    'webhook-id': 'msg_1',
    'webhook-timestamp': t,
    'webhook-signature': `v1,AAAA v1,${sig}`,
  };
  assert.deepEqual(verify(source, headers, body, now), { ok: true, eventId: 'msg_1' });
  assert.equal(status(verify(source, { ...headers, 'webhook-id': 'msg_2' }, body, now)), 401);
  assert.equal(status(verify(source, headers, body, now - 301_000)), 401);
});
