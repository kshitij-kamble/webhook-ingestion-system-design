# Webhook ingestion at 1 TB a day

A design for receiving 1 TB of webhooks a day from third-party providers.

- **No accepted event is lost**, even while databases or downstream services are down (for the database, up to 72 hours).
- **A repeated delivery has no second effect.**

_Status: reviewed, with first measurements, 2026-12-22. Sizes marked [estimate] are
arithmetic or judgement. Section 11 holds what was measured, and its limits._

## 1. The design in one page

```mermaid
flowchart LR
  P[Providers] -->|HTTPS| I[Intake<br/>stateless]
  I -->|normal path| L[(Redpanda log<br/>3 replicas, 72 h)]
  I -.->|log unavailable| S[(Object storage<br/>spill)]
  S -.->|re-feed| L
  L --> W[Workers]
  L --> X[External workers]
  L --> A[Archiver]
  W -->|one transaction:<br/>effect + event ID + offset| D[(PostgreSQL)]
  X -->|idempotency key| T[Downstream services]
  X --> D
  D <--> R[Retry worker]
  A --> O[(Object storage<br/>raw archive, 30 days)]
  A -->|offset| D
```

1. **Intake** checks the signature, writes the event to a replicated log, and only then returns a 2xx. It calls no database and no downstream service.
2. **Workers** read the log. The event's effect, its ID and the log position are saved in one database transaction, so a crash can never separate them.
3. **If something downstream fails**, the log holds the backlog until it recovers. If the log itself fails, intake writes to object storage instead.

Two limits apply to the promise:

- **One effect, not one attempt.** A worker may run an event twice, but only one run can commit. For a call to an outside service, this holds only if that service honours an idempotency key.
- **Only accepted events are protected.** An event that never reached us, because intake was down, must be sent again by the provider.

## 2. Load

Assumed: 5 KB average event, peak at 5 times the average, duplicates recognised for 7 days. Units are decimal.

| Quantity | Value |
|---|---|
| Events per day | 200 million |
| Average rate | 2,315/s, 11.6 MB/s |
| Peak rate | 11,574/s, 57.9 MB/s |
| Event IDs in the 7-day window | 1.4 billion |

The byte rate is modest. The harder problems are the ID lookups and staying
correct through crashes.

## 3. Accepting an event

```mermaid
sequenceDiagram
  participant P as Provider
  participant I as Intake
  participant L as Log
  participant S as Object storage
  P->>I: POST /webhooks/{source}
  I->>I: check size, signature, timestamp
  I->>L: append (wait for majority + fsync)
  alt log confirms within 3 s
    L-->>I: confirmed
  else no confirmation
    I->>S: write to spill (within 3 s)
    S-->>I: stored
  end
  I-->>P: 202
```

**The 2xx means the event is on disk.** With `acks=all`, Redpanda confirms after
a majority of replicas have written the event and flushed it. With 3 replicas in
separate zones, losing any one machine or zone loses nothing.

| Response | When |
|---|---|
| 202 | Stored in the log or the spill store |
| 400 | Signed, but carries no event ID |
| 401 | Signature missing, wrong or too old |
| 404 | Unknown source |
| 413 | Body over 25 MB, GitHub's own payload limit |
| 503 | Neither store confirmed, or intake is overloaded |

The two 3-second limits fit inside GitHub's 10-second response limit.

**Duplicates are not checked here.** Recording an ID before the event is safely
stored would be dangerous: after a crash between the two, the provider's retry
would look like a duplicate and the event would be lost.

### Signatures

Signatures are checked against the raw bytes, with a constant-time comparison.
Each source can have several active secrets, so a secret can be rotated without
rejecting events. Secrets and signatures never reach logs or storage.

| Provider | Event ID | What the signature covers | Replay protection |
|---|---|---|---|
| Stripe | `id` in the body | timestamp + body | 5-minute limit, then deduplication |
| Standard Webhooks | `webhook-id` | ID + timestamp + body | 5-minute limit, then deduplication |
| GitHub | `X-GitHub-Delivery` | body only | deduplication only |
| No ID | hash of the raw body | depends on the provider | deduplication |

Two weak spots remain:

- **GitHub signs only the body, not the delivery ID, event type or a timestamp.** Someone holding a captured request could change the ID and have it accepted as new. TLS makes capture unlikely, and accepting only GitHub's published IP ranges narrows it further.
- **Using the body hash as an ID** treats two genuinely separate but identical events as one. It is a last resort, enabled per source.

### What is stored

The raw body, byte for byte, with the source, event ID, receive time, content type
and event type. GitHub sends the event type only in the `X-GitHub-Event` header,
so storing the body alone would lose it.

### Large bodies

Bodies over 900 KB go to object storage, and the log carries a reference. This
keeps rare large events from affecting the log's normal traffic.

## 4. Applying an event once

### Event identity

`event_key` is the first 16 bytes of SHA-256 over the source and the provider's
event ID. With 1.4 billion keys, the chance of any collision is about 3 in 10²¹.

The key also decides the log partition, one of 48. Every copy of an event
therefore lands in the same partition.

### The transaction

```mermaid
sequenceDiagram
  participant L as Log
  participant W as Worker
  participant D as PostgreSQL
  L->>W: batch of events
  W->>D: BEGIN
  W->>D: move position from expected to new (locks the row)
  Note over W,D: position not as expected: another worker took over, roll back
  W->>D: which of these keys are in the inbox?
  W->>D: apply effects for new keys only
  W->>D: record the new keys
  W->>D: COMMIT
```

The position is one row per consumer and partition. It does two jobs:

- **Fence.** The update succeeds only from the expected position. A stale worker that still thinks it owns the partition changes nothing.
- **Lock.** All work on one event key goes through the same row, including retries. Two transactions can never both find a key missing and both apply it.

| Crash point | Result |
|---|---|
| Before the commit | Everything rolls back; the batch is read again |
| After the commit | The position has moved; the batch is not applied again |

### Calls to outside services

An HTTP call cannot join a database transaction. External workers look the key up
first, call the service with `event_key` as the idempotency key, then record it. A
crash between the call and the record repeats the call with the same key. If the
service ignores the key, the effect can happen twice. No design on our side can
remove that.

The service's speed sets how many calls must run at once. At 100 ms per call, the
average rate needs about 230 calls in flight and the peak about 1,160. A service
that cannot take that is protected by the log: its backlog grows, and nothing else
slows down.

### Keeping 1.4 billion IDs

IDs are stored as 16 bytes, without payloads. A row with its index took about 125
bytes in the load test. For 1.4 billion rows that is about 175 GB for each
consumer, of which about 90 GB is index [estimate, scaled up from 151,000 rows].
The index should fit in memory.

The table is split by day, and a day expires by dropping its partition. Deleting
200 million rows a day would instead cause constant cleanup work. PostgreSQL
cannot enforce uniqueness across the daily partitions, which is why the lock
above is essential.

**Expiry follows progress, not the clock.** Suppose workers fall 2 days behind.
A duplicate received on day 6 is processed on day 8, after a clock-based expiry
would have dropped its ID. So a day is dropped only once everything received
within 7 days of it, including spilled events, has been processed.

### Order

Events are processed in no guaranteed order. Stripe does not promise order
either, so arrival order may already be wrong. Consumers that care compare
versions or fetch the current state.

## 5. When things fail

| Failure | What happens | Event loss |
|---|---|---|
| Intake instance dies | Others continue. Requests in flight get no 2xx. | None accepted |
| One log broker dies | The other two are a majority; writes continue | None |
| Log unavailable | Intake spills to object storage, then re-feeds | None |
| Log and object storage both down | 503. Stripe retries; GitHub must be asked. | None accepted |
| Worker dies | Rolls back; another worker resumes | None |
| PostgreSQL down | Workers and archiver stop; intake continues; the log grows | None within 72 h |
| PostgreSQL fails over and loses its last commits | Effects, IDs and position go back together, so the events are applied again from the log | None |
| Downstream service down | Its consumer pauses; others continue | None; after 72 h, refill from the archive |
| One event always fails | Moves to retry, then dead letter | None; kept for replay |
| Archiver down | Its lag grows; the log keeps 72 h | None within 72 h |

**The longest safe PostgreSQL outage is 72 hours.** The archiver keeps its position
there too, so while PostgreSQL is down, new events exist only in the log. If an
outage could last longer, extend the log's retention before it runs out.

The PostgreSQL failover row is a benefit of keeping the position beside the
effects: asynchronous replication is safe here.

### One bad event or a bad service?

These need opposite treatment.

- **A bad event** must step aside. It is saved in a `failed_event` table in the same transaction that moves the position, and the partition carries on.
- **A bad service** must stop its consumer. Otherwise millions of healthy events would use up their retries and become dead letters.

A circuit breaker tells them apart. If at least half of the last 20 calls
failed, the consumer pauses, then tests with several different events before it
resumes. The majority of those tests decides, so one bad event cannot keep a
healthy service cut off. Otherwise each failure belongs to its event.

The first few failures of an outage, fewer than 20, come before the breaker can
judge. Those events go to retry. Retries also wait while the breaker is open, so
the outage does not use up their attempts.

### Retries and dead letters

```mermaid
stateDiagram-v2
  direction LR
  Retrying: Retrying, up to 6 times
  [*] --> Stored: 2xx sent
  Stored --> Done: effect committed
  Stored --> Retrying: event failed
  Retrying --> Done: retry succeeded
  Retrying --> Dead: 6 retries failed
  Dead --> Retrying: operator replays
```

Retries wait 1 min, 5 min, 30 min, 2 h, 8 h and 24 h, with random variation.
That gives about 35 hours for a fix. After that the event is dead: kept, visible,
and replayable through the same protected path.

### The spill path

Writing one object per event would exceed the 3,500 writes per second that S3
documents per prefix, so each intake instance groups events for up to 100 ms.
That is about 10 writes per second for each instance, far below the limit even with
100 instances. After repeated
timeouts, intake goes straight to the spill store and only probes the log.

A re-feed job later appends spilled events to the log, and deletes each object
only after the log confirms. This can create duplicates, which the inbox absorbs.

### If intake itself is down

Stripe retries for up to three days, and lists undelivered events for 30 days.
GitHub does not retry automatically, but lets us request redelivery for 3 days. A
scheduled job should compare and request what is missing. Intake runs in several
zones, because this is the one place where an outage can lose events.

## 6. Recovering from a backlog

A 6-hour consumer outage at the average rate leaves 50 million events (250 GB).
If workers can process 10,000 events/s [estimate; see section 11] while 2,315/s keep arriving, the
backlog clears in about 1.8 hours. If the whole outage happened at peak rate, it
would be 250 million events and 9 hours, once arrivals return to average.

Workers must therefore be sized for catching up, not for the average. The log
holds 72 hours, enough for a weekend. Alerts fire long before that.

If a worker finds its position is older than the log's oldest event, it stops
and raises an alert. It must never skip ahead silently. The gap is refilled from
the archive, within the limit described in section 7.

## 7. Storage and capacity

| Store | Holds | Size |
|---|---|---|
| Log | 72 h, 3 copies | 9 TB, so 3 TB on each of 3 brokers; provision 6 TB NVMe each |
| Inbox | 7 days of IDs | 175 GB per consumer [estimate] |
| Raw archive | 30 days, before compression | 30 TB |

- **Intake:** about 3.4 cores at peak [estimate from section 11]. Run at least two instances in each of three zones, so losing a zone leaves enough.
- **Brokers:** each writes up to 57.9 MB/s at peak. Three consumers read about 174 MB/s in total. Every write is flushed, so disk latency matters more than bandwidth.
- **PostgreSQL:** full batches of 500 events for one partition would turn 11,574 events/s into about 23 commits/s per consumer. With no backlog, batches are smaller and commits more frequent. Row inserts and index lookups are the real limit. They have been measured only on a small inbox (section 11).
- **If one PostgreSQL server is not enough,** split by log partition. A key's position, inbox rows and retries all belong to one partition, so each transaction still stays on one server, provided the effects are split the same way.
- **Archive:** one object per partition for each 64 MB or 5 minutes, deleted by a lifecycle rule after 30 days. An archiver holds these in memory, and 48 partitions could add up to 3 GB, so past a total of 256 MB it writes the larger ones early.

**Replaying from the archive has a limit.** IDs are kept for 7 days, but raw events
for 30. Replaying an event older than its ID would apply it again. The replay
tool must refuse this unless the operator overrides it or the consumer is new.

## 8. Alternatives considered

| Alternative | Why not |
|---|---|
| Process inside the request | Any slow consumer becomes failed deliveries |
| PostgreSQL as the queue | Simpler, and the right first choice at perhaps a tenth of this load [estimate]. Here it ties intake to the busiest database. |
| Batch straight to object storage | No brokers, but every request waits for its batch, and we would build work assignment and progress tracking ourselves |
| Managed queue with deduplication | SQS FIFO remembers IDs for 5 minutes; we need 7 days |
| Redis for deduplication | The ID and the effect are saved separately, so a crash can lose or repeat an event |
| Bloom filter alone | A false positive silently drops a real event |
| Apache Kafka | Would work. Redpanda flushes before confirming by default. We use only the Kafka API, so switching remains possible. |

The cost of this design is three stateful systems to run. Redpanda's licence is
also not open source in the usual sense, and should be checked before production use.

The main decisions, each with its reasons and costs:

- [0001](adr/0001-replicated-log-as-event-store.md): acknowledge after writing to a replicated log
- [0002](adr/0002-transactional-inbox-deduplication.md): deduplicate in the same transaction as the effect
- [0003](adr/0003-spill-to-object-storage.md): spill to object storage when the log is unavailable
- [0004](adr/0004-no-ordering-guarantee.md): do not guarantee order
- [0005](adr/0005-redpanda-as-the-log.md): use Redpanda as the log
- [0006](adr/0006-daily-partitions-for-event-ids.md): expire event IDs by dropping daily partitions

## 9. Security and privacy

- TLS on every connection; encryption at rest in every store.
- Secrets live in a secret manager, never in the log, the database or application logs.
- Payloads may contain personal data. Application logs carry event keys, not bodies.
- Raw data expires after 30 days. Dead letters contain payloads too, and are purged after 30 days.
- Request size, concurrency and rate are limited per source, so one provider cannot starve the others.

## 10. Operating it

| Alert | Why it matters |
|---|---|
| Any spill write | The log is failing; this path should be silent |
| Oldest unprocessed event over 15 min; urgent at 24 h | The log keeps only 72 h |
| Broker disk over 70% full | More traffic than planned fills the disk before 72 h |
| Any new dead letter | Someone must fix and replay |
| Circuit breaker open | A downstream service is down |
| Rise in 401s for one source | An attack, or a secret rotated on one side only |
| Intake 5xx or p99 latency over 1 s | Providers may count deliveries as failed |
| Tomorrow's inbox partition missing | Inserts would fail at midnight UTC |

Reconciliation compares, per hour, the events accepted with the events done,
retrying, dead or known duplicates. Any difference is a bug.

## 11. Evidence

Measured on 2026-12-22 with the reference implementation. A laptop cannot prove
1 TB a day. It can test correctness under failure and give a rate per core.

### Correctness under failure

Real processes and containers were killed while signed webhooks kept arriving.
About 10% of requests were deliberate repeats. "Accepted" counts distinct events
that got a 202.

| What was killed | Accepted | Lost | Applied twice |
|---|---|---|---|
| Intake, twice | 5,931 | 0 | 0 |
| Workers, twice | 22,317 | 0 | 0 |
| PostgreSQL | 45,850 | 0 | 0 |
| Two of three log brokers | 52,199 | 0 | 0 |
| Nothing (load test) | 121,087 | 0 | 0 |

While PostgreSQL or the brokers were down, every request still got a 202.

### Speed

One intake process, one worker process, three brokers, PostgreSQL and the load
generator shared one laptop (8-core i7-10870H, 8 GB of memory, one disk). Events
were 5 KB. Each load phase ran for 15 seconds, once.

| Phase | Requests in flight | Events/s | p50 | p99 |
|---|---|---|---|---|
| Intake only | 16 | 781 | 20 ms | 23 ms |
| Intake only | 64 | 4,723 | 13 ms | 24 ms |
| Intake and worker together | 64 | 2,980 | 21 ms | 35 ms |
| Worker clearing a backlog of 122,104 | – | 13,119 | – | – |

- **Intake:** 4,723 events/s used 1.38 cores, so the peak of 11,574/s needs about 3.4 cores before any spare [estimate].
- **Worker:** the drain rate is above the 10,000/s assumed in section 6. But the inbox held at most 151,000 IDs, not 1.4 billion, and the demo effect is one small insert. A full-size inbox must be tested before relying on this rate.
- **Both together:** the whole pipeline kept up at 2,980 events/s, above the 2,315/s average, and the worker was not behind at the end.

### Not tested, not built

**Not tested:** a full-size inbox, brokers on separate machines, runs of hours, and
an outage longer than a few minutes.

**Designed but not in the reference implementation:**

- alerts, metrics and the reconciliation job
- replay from the archive, and requesting redelivery from GitHub
- storage for bodies over 900 KB (the demo answers 413)
- limits per source (the demo has one global limit on concurrent requests)
- removal of old archives and dead letters after 30 days
- TLS, encryption at rest, a secret manager and several zones

## 12. Known limits

- An outside service that ignores idempotency keys may see an event twice.
- A duplicate that arrives more than 7 days after the first is treated as new.
- Stripe sometimes creates two separate event objects for one change. Their IDs differ, so the consumer must compare the object ID and event type.
- A PostgreSQL outage of more than 72 hours loses events unless the log's retention is extended.
- One region only. Losing the region stops intake.
- The number of log partitions is fixed; changing it needs a full drain.

## Sources

- **Stripe:** [webhooks](https://docs.stripe.com/webhooks), [undelivered events](https://docs.stripe.com/webhooks/process-undelivered-events)
- **GitHub:** [best practices](https://docs.github.com/en/webhooks/using-webhooks/best-practices-for-using-webhooks), [payloads and headers](https://docs.github.com/en/webhooks/webhook-events-and-payloads), [redelivery](https://docs.github.com/en/webhooks/testing-and-troubleshooting-webhooks/redelivering-webhooks)
- **Standard Webhooks:** [specification](https://github.com/standard-webhooks/standard-webhooks/blob/main/spec/standard-webhooks.md)
- **Redpanda:** [producer acknowledgements](https://docs.redpanda.com/streaming/26.1/develop/produce-data/configure-producers.md), [licensing](https://docs.redpanda.com/streaming/26.1/get-started/licensing/overview/)
- **PostgreSQL:** [partitioning](https://www.postgresql.org/docs/current/ddl-partitioning.html), [locking](https://www.postgresql.org/docs/current/explicit-locking.html), [isolation](https://www.postgresql.org/docs/current/transaction-iso.html), [replication](https://www.postgresql.org/docs/current/warm-standby.html)
- **AWS:** [S3 performance](https://docs.aws.amazon.com/AmazonS3/latest/userguide/optimizing-performance.html), [SQS deduplication](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/using-messagededuplicationid-property.html)
- **Redis:** [replication](https://redis.io/docs/latest/operate/oss_and_stack/management/replication/)
