import assert from 'node:assert/strict';
import { test } from 'node:test';
import { archiveProcessor, readArchive } from '../../src/archive/archiver.ts';
import { config } from '../../src/config.ts';
import { PARTITIONS } from '../../src/event.ts';
import { LogProducer } from '../../src/log/producer.ts';
import { ObjectStore } from '../../src/storage/objects.ts';
import { runWorker } from '../../src/worker/worker.ts';
import { createLab, makeEvent, until } from '../helpers.ts';

test('archive holds every event byte for byte, across a restart and a storage outage', async () => {
  const lab = await createLab({ log: true });
  const { pool, name, objects } = lab;
  const log = new LogProducer(config.brokers, name);
  const run = (store: ObjectStore) => {
    const stop = new AbortController();
    const processor = archiveProcessor(pool, 'archive', name, store, {
      maxBytes: 400,
      maxAgeMs: 500,
    });
    const options = { pool, brokers: config.brokers, topic: name, consumer: 'archive', processor };
    const done = runWorker(options, stop.signal);
    return async () => {
      stop.abort();
      await done;
    };
  };
  const events = Array.from({ length: 600 }, (_, i) =>
    makeEvent(name, `e${i}`, `body ${i} \u00e9\n`),
  );
  const archived = async () =>
    (
      await Promise.all(Array.from({ length: PARTITIONS }, (_, p) => readArchive(objects, name, p)))
    ).flat();

  try {
    await until(
      () =>
        log.append(events[0] as never).then(
          () => true,
          () => false,
        ),
      10_000,
    );
    await Promise.all(events.slice(1, 300).map((e) => log.append(e)));
    // First an archiver that cannot store anything, then a working one.
    const broken = new ObjectStore({
      ...config.s3,
      bucket: 'no-such-bucket-here',
      endpoint: 'http://127.0.0.1:1',
    });
    const stopBroken = run(broken);
    await until(
      async () => (await pool.query('SELECT 1 FROM consumer_partition')).rowCount !== 0,
      20_000,
    );
    await stopBroken();
    assert.equal((await archived()).length, 0);

    const stopFirst = run(objects);
    await until(async () => (await archived()).length > 0, 30_000);
    await stopFirst();
    const stopSecond = run(objects);
    await Promise.all(events.slice(300).map((e) => log.append(e)));
    await until(async () => (await archived()).length >= events.length, 40_000);
    await stopSecond();

    const bodies = new Map((await archived()).map((e) => [e.eventId, e.body.toString()]));
    assert.equal(bodies.size, events.length);
    for (const e of events) assert.equal(bodies.get(e.eventId), e.body.toString());
  } finally {
    await log.close();
    await lab.close();
  }
});
