import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { createRig, kill } from './harness.ts';

// These two kill only processes of their own, so they can run side by side.
describe('killed processes', { concurrency: true }, () => {
  test('T1: intake killed twice under load loses no accepted event', async () => {
    const rig = await createRig();
    try {
      await rig.start('worker');
      let intake = await rig.start('intake');
      const result = await rig.loadWhile(async () => {
        for (let i = 0; i < 2; i++) {
          await sleep(4_000);
          await kill(intake);
          intake = await rig.start('intake');
        }
        await sleep(3_000);
      });
      assert.ok((result.statuses[0] ?? 0) > 0, 'the kills interrupted no request');
      await rig.assertExactlyOnce(result);
    } finally {
      await rig.close();
    }
  });

  test('T2: workers killed under load neither lose nor repeat an effect', async () => {
    const rig = await createRig();
    try {
      await rig.start('intake');
      const workers = [await rig.start('worker'), await rig.start('worker')];
      const result = await rig.loadWhile(async () => {
        await sleep(7_000); // both have joined and are working
        for (let i = 0; i < 2; i++) {
          await kill(workers.shift() as never);
          workers.push(await rig.start('worker'));
          await sleep(6_000);
        }
      });
      await rig.assertExactlyOnce(result);
    } finally {
      await rig.close();
    }
  });
});
