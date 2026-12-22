import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Pool } from 'pg';
import { archiveProcessor } from '../../src/archive/archiver.ts';
import type { ObjectStore } from '../../src/storage/objects.ts';
import { makeEvent } from '../helpers.ts';

test('archiver stores the larger chunks early once its memory limit is reached', async () => {
  const query = async () => ({ rowCount: 1, rows: [] });
  const client = { query, on() {}, off() {}, release() {} };
  const pool = { connect: async () => client } as unknown as Pool;
  const stored: string[] = [];
  const objects = { put: async (name: string) => void stored.push(name) } as unknown as ObjectStore;
  const archive = archiveProcessor(pool, 'archive', 't', objects, { maxTotalBytes: 1_000 });
  const add = (partition: number, offset: number, bytes: number) =>
    archive.apply(partition, offset, [
      { offset, appendedAt: 0, event: makeEvent('s', `${partition}-${offset}`, 'x'.repeat(bytes)) },
    ]);

  await add(1, 0, 600);
  await add(2, 0, 100);
  assert.deepEqual(stored, []); // below the limit
  await add(3, 0, 300);
  assert.deepEqual(stored, []); // at the limit, but this chunk is a small one
  await add(1, 1, 100);
  assert.equal(stored.length, 1);
  assert.match(stored.join(), /^archive\/t\/1\/0+-0*1\.ndjson\.gz$/);
});
