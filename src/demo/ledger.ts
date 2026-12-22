import type { Effect } from '../worker/apply.ts';

/** Demo effect: one row per event. An event whose body has `"poison": true` always fails. */
export const ledgerEffect: Effect = async (tx, events) => {
  for (const e of events) {
    if (e.body.includes('"poison":true')) throw new Error(`cannot apply ${e.eventId}`);
  }
  await tx.query(
    `INSERT INTO ledger (event_key, source, event_id)
     SELECT * FROM unnest($1::bytea[], $2::text[], $3::text[])`,
    [events.map((e) => e.key), events.map((e) => e.source), events.map((e) => e.eventId)],
  );
};
