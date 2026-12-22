import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { ledgerEffect } from '../../src/demo/ledger.ts';
import { applyRecords, type Effect, FencedError } from '../../src/worker/apply.ts';
import { replayDead, retryDue } from '../../src/worker/retry.ts';
import { createLab, effects, makeEvent, position, startAt, toRecords } from '../helpers.ts';

const lab = await createLab();
const { pool } = lab;
after(() => lab.close());

/** A consumer and source of their own keep the tests in this file apart. */
async function scope() {
  const name = `test-${randomUUID()}`;
  await startAt(pool, name, 0);
  return name;
}

const failed = async (consumer: string) =>
  (await pool.query('SELECT * FROM failed_event WHERE consumer = $1', [consumer])).rows;

const makeDue = (consumer: string) =>
  pool.query('UPDATE failed_event SET next_attempt_at = now() WHERE consumer = $1', [consumer]);

test('T3: copies in one batch and in later batches have one effect', async () => {
  const s = await scope();
  const e = makeEvent(s);
  await applyRecords(pool, s, 0, 0, toRecords([e, e, e]), ledgerEffect);
  await applyRecords(pool, s, 0, 3, toRecords([e, makeEvent(s, 'other')], 3), ledgerEffect);
  assert.deepEqual(
    await effects(pool, s),
    new Map([
      [e.eventId, 1],
      ['other', 1],
    ]),
  );
  assert.equal(await position(pool, s, 0), 5);
});

test('T3: a copy arriving on another day has no effect', async () => {
  const s = await scope();
  const e = makeEvent(s);
  await applyRecords(pool, s, 0, 0, toRecords([e]), ledgerEffect);
  // Move the recorded key into another daily partition.
  const moved = await pool.query('UPDATE inbox SET day = day + 3 WHERE consumer = $1', [s]);
  assert.equal(moved.rowCount, 1);
  await applyRecords(pool, s, 0, 1, toRecords([e], 1), ledgerEffect);
  assert.equal((await effects(pool, s)).get(e.eventId), 1);
});

test('T5: of two workers that both think they own a partition, one is fenced off', async () => {
  const s = await scope();
  const records = toRecords([makeEvent(s), makeEvent(s)]);
  const results = await Promise.allSettled(
    [1, 2].map(() => applyRecords(pool, s, 0, 0, records, ledgerEffect)),
  );
  const rejected = results.filter((r) => r.status === 'rejected');
  assert.equal(rejected.length, 1);
  assert.ok(rejected[0]?.reason instanceof FencedError);
  assert.deepEqual([...(await effects(pool, s)).values()], [1, 1]);
});

test('T4: a retry and a repeated delivery racing on one event have one effect', async () => {
  const s = await scope();
  const e = makeEvent(s);
  const broken: Effect = async () => {
    throw new Error('bug');
  };
  await applyRecords(pool, s, 0, 0, toRecords([e]), broken);
  await makeDue(s);
  // Slow enough that without the lock both would look the key up before either commits.
  const slow: Effect = async (tx, events) => {
    await sleep(300);
    await ledgerEffect(tx, events);
  };
  await Promise.all([
    retryDue(pool, s, slow),
    applyRecords(pool, s, 0, 1, toRecords([e], 1), slow),
  ]);
  assert.equal((await effects(pool, s)).get(e.eventId), 1);
  assert.equal((await failed(s))[0].state, 'resolved');
});

test('T9: a poison event steps aside, ends dead, and can be replayed after a fix', async () => {
  const s = await scope();
  const events = Array.from({ length: 9 }, () => makeEvent(s));
  const poison = makeEvent(s, 'poison', '{"poison":true}');
  events.splice(4, 0, poison);
  await applyRecords(pool, s, 0, 0, toRecords(events), ledgerEffect);
  assert.equal((await effects(pool, s)).size, 9);
  assert.equal(await position(pool, s, 0), 10);

  for (let i = 0; i < 6; i++) {
    await makeDue(s);
    assert.equal(await retryDue(pool, s, ledgerEffect), 1);
  }
  const [row] = await failed(s);
  assert.equal(row.state, 'dead');
  assert.match(row.last_error, /cannot apply poison/);
  assert.equal(await retryDue(pool, s, ledgerEffect), 0);

  const fixed: Effect = (tx, all) =>
    ledgerEffect(
      tx,
      all.map((e) => ({ ...e, body: Buffer.from('{}') })),
    );
  assert.equal(await replayDead(pool, s, poison.key), true);
  await retryDue(pool, s, fixed);
  assert.equal((await effects(pool, s)).get('poison'), 1);
  assert.equal((await failed(s))[0].state, 'resolved');
});

test('T2: a connection lost before the commit leaves nothing behind', async () => {
  const s = await scope();
  const records = toRecords([makeEvent(s)]);
  const dies: Effect = async (tx, events) => {
    await ledgerEffect(tx, events);
    await tx.query('SELECT pg_terminate_backend(pg_backend_pid())');
  };
  await assert.rejects(applyRecords(pool, s, 0, 0, records, dies));
  assert.equal((await effects(pool, s)).size, 0);
  assert.equal((await failed(s)).length, 0); // the event is not to blame
  assert.equal(await position(pool, s, 0), 0);
  await applyRecords(pool, s, 0, 0, records, ledgerEffect);
  assert.equal((await effects(pool, s)).size, 1);
});
