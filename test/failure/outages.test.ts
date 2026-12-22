import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { compose, createRig } from './harness.ts';

// These stop shared containers, so nothing else may run at the same time.

test('T6: with PostgreSQL killed, intake keeps accepting and the backlog clears later', async () => {
  const rig = await createRig();
  try {
    await rig.start('worker');
    await rig.start('intake');
    const result = await rig.loadWhile(async () => {
      await sleep(5_000);
      await compose('kill', 'postgres');
      await sleep(8_000);
      await compose('up', '-d', '--wait', 'postgres');
      await sleep(1_000);
    });
    assert.deepEqual(Object.keys(result.statuses), ['202']);
    await rig.assertExactlyOnce(result);
  } finally {
    await compose('up', '-d', '--wait', '--wait-timeout', '60').finally(() => rig.close());
  }
});

test('T7: with two of three log brokers killed, events spill and are processed once later', async () => {
  const rig = await createRig();
  try {
    await rig.start('worker');
    await rig.start('intake');
    let spilled = 0;
    const result = await rig.loadWhile(async () => {
      await sleep(4_000);
      await compose('kill', 'redpanda-1', 'redpanda-2');
      await sleep(10_000);
      spilled = (await rig.lab.objects.list('spill/')).length;
      await compose('up', '-d', '--wait');
      await sleep(3_000);
    });
    assert.ok(spilled > 0, 'nothing was spilled');
    assert.deepEqual(Object.keys(result.statuses), ['202']);
    await rig.assertExactlyOnce(result, 90_000);
    assert.deepEqual(await rig.lab.objects.list('spill/'), []);
  } finally {
    await compose('up', '-d', '--wait', '--wait-timeout', '60').finally(() => rig.close());
  }
});
