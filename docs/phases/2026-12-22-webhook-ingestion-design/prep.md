# Prep — webhook-ingestion-design

_Entered 2026-12-22._

The skeleton the implementation fills in. Reasons and diagrams are in
[DESIGN.md](../../DESIGN.md). Items marked _[estimate]_ are not measured.

## Decided in this phase

By the user: ID expiry by daily partitions ([ADR 0006](../../adr/0006-daily-partitions-for-event-ids.md)); raw archive kept 30 days.

Proposed by the supervisor, open to review:

| Choice | Instead of | Why |
|---|---|---|
| Lock the progress row, not each ID | One advisory lock per event | One lock per batch, and it is already needed for fencing |
| Retries and dead letters in a PostgreSQL table | Retry topics in the log | The failure and the offset commit together; the table can be queried and replayed |
| Explicit log partition computed from the event key | The client library's partitioner | Every writer agrees, whatever client it uses |
| SeaweedFS for local object storage | MinIO | MinIO's repository is archived |
| `node:http` for intake | A web framework | One route, and we need the raw body |

## Event identity

`event_key` = first 16 bytes of SHA-256(`source` + NUL + `event_id`).
`source` is one configured endpoint, so two accounts at one provider never collide.
`partition` = first 4 bytes of `event_key`, unsigned, modulo 48.

| Provider | Event ID | Signature covers | Timestamp check |
|---|---|---|---|
| Stripe | `id` in the body | timestamp + body | 5 minutes |
| GitHub | `X-GitHub-Delivery` | body only | none available |
| Standard Webhooks | `webhook-id` | ID + timestamp + body | 5 minutes |
| No ID | SHA-256 of the raw body | depends on provider | if signed |

## Log record

Topic `webhooks.events`: 48 partitions, 3 replicas, 72 h retention, write caching off.

| Part | Content |
|---|---|
| Key | `event_key` |
| Value | Raw body, byte for byte |
| Headers | `v` (envelope version, 1), `source`, `provider`, `event_id`, `event_type` (GitHub sends it only in a header), `received_at`, `content_type`, `body_ref` (only for large bodies) |

Signatures and secrets are never written. Bodies over 900 KB go to object
storage first, and the record carries `body_ref`. Over 25 MB is refused.

## PostgreSQL schema

```sql
CREATE TABLE consumer_partition (      -- progress, fence and lock
  consumer      text   NOT NULL,
  partition     int    NOT NULL,
  next_offset   bigint NOT NULL,
  appended_upto timestamptz,           -- log append time of the last processed record
  PRIMARY KEY (consumer, partition)
);

CREATE TABLE inbox (                   -- one row per event that took effect
  consumer  text  NOT NULL,
  event_key bytea NOT NULL,            -- 16 bytes
  day       date  NOT NULL,            -- UTC day the effect committed
  PRIMARY KEY (consumer, event_key, day)
) PARTITION BY RANGE (day);

CREATE TABLE failed_event (            -- retry queue and dead-letter store
  consumer        text  NOT NULL,
  event_key       bytea NOT NULL,
  partition       int   NOT NULL,
  headers         jsonb NOT NULL,
  body            bytea,
  state           text  NOT NULL CHECK (state IN ('retrying','dead','resolved')),
  attempts        int   NOT NULL,
  next_attempt_at timestamptz,
  last_error      text  NOT NULL,
  first_failed_at timestamptz NOT NULL,
  PRIMARY KEY (consumer, event_key)
);
CREATE INDEX ON failed_event (next_attempt_at) WHERE state = 'retrying';
```

## Operations

**Transactional worker, one batch, one transaction, in this order:**

1. `UPDATE consumer_partition SET next_offset = <new> WHERE … AND next_offset = <expected>`. Zero rows: roll back, reload the position.
2. Look up the batch's keys in `inbox`. This must be a separate, later statement: under Read Committed it then sees everything committed before the lock was granted.
3. Apply the effect for keys not found, once per key within the batch.
4. Insert those keys into `inbox`; mark any `failed_event` rows for them `resolved`.
5. Commit.

If the batch fails on data, repeat it one event at a time. The failing event
goes to `failed_event` in the same transaction that advances the offset.

**External worker:** look up `inbox`, call the target with `event_key` as the
idempotency key (no transaction open), then fence and insert in one transaction.

**Retry worker:** choose a due row without locking, lock the `consumer_partition`
row, re-read the `failed_event` row `FOR UPDATE`, then follow steps 2–5. The lock
order matches the main worker, so the two cannot deadlock.

**Retry schedule:** 1 min, 5 min, 30 min, 2 h, 8 h, 24 h, with jitter; then `dead`. About 35 hours in total.

**Replay:** set a `dead` row to `retrying`, due now. Same code path, same protection.

**Expiry of day D:** cutoff = end of D + 7 days + 1 hour.

1. Wait until the cutoff has passed and no spilled object was received before it. Note that time as T.
2. Drop the partition once every consumer has processed all records appended before T.

## Intake contract

`POST /webhooks/{source}`

| Status | When | Provider's reaction |
|---|---|---|
| 202 | Durable in the log, or in the spill store | Done |
| 400 | Signed, but carries no event ID | Counts as failed |
| 401 | Signature missing, wrong or too old | Counts as failed |
| 404 | Unknown source | Counts as failed |
| 413 | Body over 25 MB | Counts as failed |
| 503 | Neither store confirmed, or intake is overloaded | Retries, if it does so |

Time budget: 3 s for the log, 3 s for the spill, inside GitHub's 10 s limit.

## Modules

```
src/intake/     http server, signature schemes, event key
src/log/        producer and consumer (Kafka API only)
src/spill/      micro-batched writes, re-feed job
src/worker/     batch loop, fencing, inbox, retry worker
src/archive/    log → object storage
src/ops/        partition create/expire, replay command
src/demo/       ledger effect, fake downstream, load generator
db/             schema
test/           unit, integration, failure
```

## Tests

| # | Test | Proves |
|---|---|---|
| T1 | Kill intake under load; every 202 is in the log or spill | No event loss |
| T2 | Kill a worker between effect and commit, and after commit | One effect per event |
| T3 | Same event 100 times, concurrently, and on two different days | Duplicate-safe |
| T4 | Main worker and retry worker race on one ID | The ADR 0006 lock |
| T5 | Two workers think they own one partition | Fencing |
| T6 | Stop PostgreSQL under load; intake keeps returning 202; backlog drains | Isolation |
| T7 | Stop the log; events spill; restart; all processed once | ADR 0003 |
| T8 | Downstream down: consumer pauses, dead-letter count stays 0 | Circuit breaker |
| T9 | Poison event: others proceed, it ends `dead`, replay works | Failures visible |
| T10 | Unsigned, tampered, stale and rotated-secret requests | Signatures |
| T11 | Expiry refuses to drop a day while an older backlog exists | ADR 0006 |
| T12 | Load test: events/s and latency on a laptop | Capacity basis |

The failure tests compare the set of IDs that got a 202 with the ledger: none missing, none twice.

## Not in the demo

Large-body storage, automatic redelivery requests to providers, multi-zone
deployment, and TLS. The design covers them; the code does not.
