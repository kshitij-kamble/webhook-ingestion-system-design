import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { config } from '../../src/config.ts';
import { createDownstream } from '../../src/demo/downstream.ts';
import { LogProducer } from '../../src/log/producer.ts';
import { Breaker } from '../../src/worker/breaker.ts';
import { externalProcessor, httpCall } from '../../src/worker/external.ts';
import { runWorker } from '../../src/worker/worker.ts';
import { createLab, makeEvent, until } from '../helpers.ts';

test('T8: while the outside service is down nothing is dead-lettered, then all is delivered', async () => {
  const lab = await createLab({ log: true });
  const { pool, name } = lab;
  const downstream = createDownstream();
  downstream.server.listen(0);
  await new Promise((r) => downstream.server.once('listening', r));
  const url = `http://127.0.0.1:${(downstream.server.address() as AddressInfo).port}/`;
  const log = new LogProducer(config.brokers, name);
  await until(
    () =>
      log.append(makeEvent(name, 'first')).then(
        () => true,
        () => false,
      ),
    10_000,
  );

  const stop = new AbortController();
  const processor = externalProcessor(
    pool,
    name,
    httpCall(url),
    new Breaker({ cooldownMs: 1_000 }),
  );
  const options = { pool, brokers: config.brokers, topic: name, consumer: name, processor };
  const worker = runWorker(options, stop.signal);
  const failed = async (): Promise<{ state: string; attempts: number }[]> =>
    (await pool.query('SELECT state, attempts FROM failed_event')).rows;
  const makeDue = () =>
    pool.query(
      "UPDATE failed_event SET next_attempt_at = now() WHERE state = 'retrying' AND next_attempt_at > now()",
    );

  try {
    await until(() => downstream.received.size === 1, 30_000);

    downstream.down = true;
    const events = Array.from({ length: 1_000 }, () => makeEvent(name));
    await Promise.all(events.map((e) => log.append(e)));
    await until(() => downstream.calls > 20, 10_000);
    const callsBefore = downstream.calls;
    await makeDue(); // retries that fall due during the outage must wait, not be used up
    await sleep(5_000);
    const trialCalls = downstream.calls - callsBefore;
    // Before it has 20 results, the breaker cannot tell a bad service from bad events.
    const aside = await failed();
    assert.ok(aside.length < 20, `${aside.length} events set aside`);
    assert.ok(aside.every((f) => f.state === 'retrying' && f.attempts === 0));
    assert.equal(downstream.received.size, 1);
    // At most 5 trial calls per second-long pause, plus what was in flight when it opened.
    assert.ok(trialCalls > 0 && trialCalls <= 80, `${trialCalls} calls while down`);

    downstream.down = false;
    await until(async () => {
      await makeDue();
      return downstream.received.size === 1_001;
    }, 30_000);
    await until(
      async () => (await pool.query('SELECT count(*)::int AS n FROM inbox')).rows[0].n === 1_001,
      10_000,
    );
    assert.ok((await failed()).every((f) => f.state === 'resolved'));
  } finally {
    stop.abort();
    await worker;
    downstream.server.close();
    downstream.server.closeAllConnections();
    await log.close();
    await lab.close();
  }
});

test('one refused event is set aside, and a later retry delivers it', async () => {
  const lab = await createLab();
  const { pool, name } = lab;
  try {
    let refuse = true;
    const seen: string[] = [];
    const processor = externalProcessor(
      pool,
      name,
      async (e) => {
        if (refuse && e.eventId === 'bad') throw new Error('HTTP 422');
        seen.push(e.eventId);
      },
      new Breaker(),
    );
    await pool.query('INSERT INTO consumer_partition VALUES ($1, 0, 0)', [name]);
    const events = ['a', 'bad', 'b', 'a'].map((id) => makeEvent(name, id));
    const records = events.map((event, offset) => ({ offset, appendedAt: Date.now(), event }));
    await processor.apply(0, 0, records);
    assert.deepEqual(seen.sort(), ['a', 'b']);

    const state = async () => (await pool.query('SELECT state, attempts FROM failed_event')).rows;
    const due = () => pool.query('UPDATE failed_event SET next_attempt_at = now()');
    await due();
    await processor.tick?.(() => {});
    assert.deepEqual(await state(), [{ state: 'retrying', attempts: 1 }]);
    refuse = false;
    await due();
    await processor.tick?.(() => {});
    assert.deepEqual(await state(), [{ state: 'resolved', attempts: 1 }]);
    assert.equal(seen.filter((id) => id === 'bad').length, 1);
  } finally {
    await lab.close();
  }
});
