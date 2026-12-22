import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { partitionFor } from '../../src/event.ts';
import { createIntake } from '../../src/intake/server.ts';
import { DurableStore } from '../../src/intake/store.ts';
import { RETRY_MINUTES, retryDelayMs } from '../../src/worker/apply.ts';
import { makeEvent } from '../helpers.ts';

const ok = async () => {};
const fail = async () => {
  throw new Error('down');
};

test('store: uses the log, spills when it fails, and rejects when both fail', async () => {
  assert.equal(await new DurableStore(ok, fail).put(makeEvent('s')), 'log');
  assert.equal(await new DurableStore(fail, ok).put(makeEvent('s')), 'spill');
  await assert.rejects(new DurableStore(fail, fail).put(makeEvent('s')));
});

test('store: stops waiting for a dead log after repeated failures', async () => {
  let tries = 0;
  const store = new DurableStore(async () => {
    tries++;
    throw new Error('down');
  }, ok);
  for (let i = 0; i < 50; i++) await store.put(makeEvent('s'));
  assert.equal(tries, 6); // five failures, then one probe
  assert.equal(store.counts.spill, 50);
});

test('partitioning is stable and stays in range', () => {
  assert.equal(partitionFor(Buffer.from('ffffffff', 'hex')), 0xffffffff % 48);
  assert.ok(partitionFor(makeEvent('s').key) < 48);
});

test('retry schedule ends', () => {
  assert.equal(retryDelayMs(0, 0), 60_000);
  assert.equal(retryDelayMs(RETRY_MINUTES.length), null);
});

test('intake: answers with the status the contract promises', async (t) => {
  let stored = 0;
  let up = true;
  const store = new DurableStore(async () => {
    if (!up) throw new Error('down');
    stored++;
  }, fail);
  const server = createIntake({ gh: { scheme: 'github', secrets: ['s'] } }, store).listen(0);
  t.after(() => server.close());
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const send = async (path: string, body: string, secret = 's') => {
    const signature = `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
    const headers = { 'x-github-delivery': 'd1', 'x-hub-signature-256': signature };
    return (await fetch(base + path, { method: 'POST', body, headers })).status;
  };
  assert.equal(await send('/webhooks/gh', '{}'), 202);
  assert.equal(await send('/webhooks/gh', '{}', 'wrong'), 401);
  assert.equal(await send('/webhooks/nope', '{}'), 404);
  assert.equal(await send('/webhooks/gh', 'x'.repeat(900_001)), 413);
  assert.equal(stored, 1);
  up = false;
  assert.equal(await send('/webhooks/gh', '{}'), 503);
});
