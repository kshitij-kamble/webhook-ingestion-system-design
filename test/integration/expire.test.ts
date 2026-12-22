import assert from 'node:assert/strict';
import { test } from 'node:test';
import { expireInbox } from '../../src/ops/expire.ts';
import { createLab } from '../helpers.ts';

const HOUR = 3_600_000;

test('T11: a day of IDs is dropped only when nothing older is left to process', async () => {
  const lab = await createLab();
  const { pool } = lab;
  try {
    await pool.query(`CREATE TABLE inbox_20200101 PARTITION OF inbox
                      FOR VALUES FROM ('2020-01-01') TO ('2020-01-02')`);
    await pool.query(`INSERT INTO inbox VALUES ('ledger', '\\x01', '2020-01-01')`);
    await pool.query(`INSERT INTO consumer_partition VALUES ('ledger', 3, 90), ('mail', 3, 100)`);
    const cutoff = Date.UTC(2020, 0, 9, 1);
    const expire = (over: object = {}) =>
      expireInbox({
        pool,
        oldestSpilled: async () => null,
        logEnds: async () => new Map([[3, 100]]),
        waitMs: 0,
        now: cutoff,
        ...over,
      });

    assert.deepEqual(await expire({ now: cutoff - 1 }), { dropped: [] });
    const spilled = await expire({ oldestSpilled: async () => cutoff - HOUR });
    assert.match(spilled.heldBack ?? '', /spill/);
    assert.equal((await expire()).heldBack, 'still catching up: ledger');
    // A partition a consumer has never read counts as behind.
    const unread = async () =>
      new Map([
        [3, 90],
        [4, 1],
      ]);
    assert.equal((await expire({ logEnds: unread })).heldBack, 'still catching up: ledger, mail');

    // The backlog drains while expiry waits for it.
    const waiting = expire({ waitMs: 5_000 });
    await pool.query(`UPDATE consumer_partition SET next_offset = 100 WHERE consumer = 'ledger'`);
    assert.deepEqual(await waiting, { dropped: ['inbox_20200101'] });
    // The current days are untouched.
    assert.deepEqual(await expire(), { dropped: [] });
  } finally {
    await lab.close();
  }
});
