import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { Breaker } from '../../src/worker/breaker.ts';

const call = (b: Breaker, ok: boolean, times = 1) => {
  for (let i = 0; i < times; i++) b.start()?.(ok);
};

test('breaker: a few failures among many calls belong to their events', () => {
  const b = new Breaker();
  call(b, false, 9);
  call(b, true, 11);
  assert.ok(b.closed);
  call(b, false, 9); // the older failures have left the window
  assert.ok(b.closed);
});

test('breaker: opens on a failing service and closes after good trial calls', async () => {
  const b = new Breaker({ cooldownMs: 20 });
  call(b, false, 20);
  assert.ok(!b.closed);
  assert.equal(b.start(), null);
  await sleep(30);
  call(b, false); // one bad event among the trials
  call(b, true, 4);
  assert.ok(b.closed);
});

test('breaker: limits trial calls, reopens if they fail, ignores late results', async () => {
  const b = new Breaker({ cooldownMs: 20 });
  const late = b.start();
  call(b, false, 20);
  await sleep(30);
  const trials = Array.from({ length: 5 }, () => b.start());
  assert.ok(trials.every(Boolean));
  assert.equal(b.start(), null);
  late?.(true);
  for (const report of trials) report?.(false);
  assert.ok(!b.closed);
  assert.equal(b.ready, false);
});
