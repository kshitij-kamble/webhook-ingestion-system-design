import { config } from '../config.ts';
import { SpillStore } from '../spill/store.ts';
import { ObjectStore } from '../storage/objects.ts';
import { replayDead } from '../worker/retry.ts';
import { createInboxDays, createPool } from './database.ts';
import { expireInbox } from './expire.ts';
import { logEnds } from './topic.ts';

const USAGE = `usage:
  npm run ops -- failed                     list events that are retrying or dead
  npm run ops -- replay <consumer> <key>    try one dead event again now
  npm run ops -- replay <consumer> all      try every dead event again now
  npm run ops -- maintain                   create the coming inbox days, drop expired ones`;

const [command, consumer, key] = process.argv.slice(2);
const pool = createPool(config.databaseUrl);

if (command === 'failed') {
  // Bodies may hold personal data, so they are not printed.
  const { rows } = await pool.query(
    `SELECT consumer, encode(event_key, 'hex') AS key, headers->>'source' AS source, state,
       attempts, next_attempt_at, left(last_error, 60) AS last_error
     FROM failed_event WHERE state <> 'resolved' ORDER BY first_failed_at LIMIT 100`,
  );
  console.table(rows);
} else if (command === 'replay' && consumer && key) {
  const keys =
    key === 'all'
      ? (
          await pool.query<{ event_key: Buffer }>(
            `SELECT event_key FROM failed_event WHERE consumer = $1 AND state = 'dead'`,
            [consumer],
          )
        ).rows.map((r) => r.event_key)
      : [Buffer.from(key, 'hex')];
  let count = 0;
  for (const k of keys) if (await replayDead(pool, consumer, k)) count++;
  console.log(`${count} dead event(s) will be tried again now`);
} else if (command === 'maintain') {
  await createInboxDays(pool);
  const spill = new SpillStore(new ObjectStore(config.s3));
  const result = await expireInbox({
    pool,
    oldestSpilled: () => spill.oldest(),
    logEnds: () => logEnds(config.brokers, config.topic),
  });
  console.log(JSON.stringify(result));
  if (result.heldBack) process.exitCode = 1;
} else {
  console.error(USAGE);
  process.exitCode = 2;
}
await pool.end();
