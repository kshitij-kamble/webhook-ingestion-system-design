import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { config } from '../../src/config.ts';
import { ledgerEffect } from '../../src/demo/ledger.ts';
import { createIntake } from '../../src/intake/server.ts';
import { DurableStore } from '../../src/intake/store.ts';
import { LogProducer } from '../../src/log/producer.ts';
import { refeed } from '../../src/spill/refeed.ts';
import { SpillStore } from '../../src/spill/store.ts';
import type { Effect } from '../../src/worker/apply.ts';
import { transactionalProcessor } from '../../src/worker/retry.ts';
import { runWorker } from '../../src/worker/worker.ts';
import { createLab, effects } from '../helpers.ts';

test('signed requests travel through intake, log or spill, and worker, once each', async () => {
  const lab = await createLab({ log: true });
  const { pool, name: run } = lab;
  const spill = new SpillStore(lab.objects);
  const log = new LogProducer(config.brokers, run);
  let logUp = true;
  const store = new DurableStore(
    async (e) => {
      if (!logUp) throw new Error('log down');
      await log.append(e);
    },
    (e) => spill.append(e),
  );
  const server = createIntake({ [run]: { scheme: 'github', secrets: ['s'] } }, store).listen(0);
  await new Promise((r) => server.once('listening', r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/webhooks/${run}`;

  const send = async (id: string): Promise<void> => {
    const body = JSON.stringify({ id });
    const signature = `sha256=${createHmac('sha256', 's').update(body).digest('hex')}`;
    const headers = {
      'x-github-delivery': id,
      'x-github-event': 'issues',
      'x-hub-signature-256': signature,
    };
    assert.equal((await fetch(url, { method: 'POST', body, headers })).status, 202);
  };
  const types = new Set<string>();
  const effect: Effect = async (tx, events) => {
    for (const e of events) types.add(e.eventType);
    await ledgerEffect(tx, events);
  };
  const stop = new AbortController();
  const options = {
    pool,
    brokers: config.brokers,
    topic: run,
    consumer: run,
    processor: transactionalProcessor(pool, run, effect),
  };
  const workers = [runWorker(options, stop.signal), runWorker(options, stop.signal)];

  try {
    const ids = Array.from({ length: 300 }, (_, i) => `e${i}`);
    await Promise.all(ids.slice(0, 200).map(send));
    logUp = false; // the last 100, and 50 repeats, go to the spill store
    await Promise.all(ids.slice(150).map(send));
    assert.ok(store.counts.spill >= 150);
    // Fed back twice at once, as two intake instances might.
    await Promise.all([1, 2].map(() => refeed(spill, (e) => log.append(e)).catch(() => 0)));
    await refeed(spill, (e) => log.append(e));
    assert.deepEqual(await spill.list(), []);

    const deadline = Date.now() + 40_000;
    while ((await effects(pool, run)).size < ids.length && Date.now() < deadline) await sleep(200);
    await sleep(1_000); // time for a wrong second effect to appear
    const seen = await effects(pool, run);
    assert.deepEqual([...seen.keys()].sort(), ids.sort());
    assert.ok([...seen.values()].every((n) => n === 1));
    assert.deepEqual([...types], ['issues']); // through the log and through the spill store
  } finally {
    stop.abort();
    await Promise.all(workers);
    server.close();
    await log.close();
    await lab.close();
  }
});
