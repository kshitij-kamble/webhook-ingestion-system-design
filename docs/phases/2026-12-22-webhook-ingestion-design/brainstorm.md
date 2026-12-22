# Brainstorm — webhook-ingestion-design

_Entered 2026-12-22._

Figures come from the design load in [ideate](ideate.md). Items marked
_[estimate]_ are arithmetic or judgement, not measurements.

## The three questions that decide the design

1. Where does an event live at the moment we return a 2xx?
2. Where is a duplicate detected, and is that atomic with the effect?
3. What happens when each part is down?

## Candidate directions

### A. Replicated log, then a transactional inbox

Intake verifies the signature, appends to a Kafka-compatible log and returns a
2xx once the in-sync replicas have it. Workers read batches and, in one
PostgreSQL transaction, record the event ID, the effect and the log offset. A
separate consumer archives raw events to object storage.

- **For:** intake depends only on the log. An outage downstream just grows the log. Several consumers can read the same events. Replay is built in.
- **Against:** most parts to run. A broker cluster needs real operational care.
- **Watch:** a Kafka acknowledgement means the in-sync replicas received the event, not that it was flushed to disk. Kafka's docs recommend replication over forced flushes. Safety rests on 3 replicas in separate failure zones with `min.insync.replicas=2` (the default is 1).

### B. PostgreSQL as the queue

Intake inserts into a table whose unique key is the event ID. Workers claim rows
with `FOR UPDATE SKIP LOCKED`, which the docs describe for queue-like tables.

- **For:** one system. Duplicates are rejected at the door. Queue, dedup and effect share transactions. Easiest to understand and run.
- **Against:** 1 TB/day of payload passes through the write-ahead log as well as the tables, and 7 days is 7 TB before indexes and replicas. Status updates create vacuum work. At this volume it needs sharding _[estimate]_. Intake shares its fate with the busiest database.
- **Best at:** perhaps a tenth of this load or less _[estimate]_. This is what to build first at smaller scale.

### C. Object storage first (the contrarian option)

Intake collects events for a fraction of a second, writes one batch object, and
only then returns a 2xx to every request in the batch. Workers discover and
process the objects.

- **For:** no broker cluster. Storage is the archive as well. Batching keeps the request rate far below S3's baseline of 3,500 writes per second per prefix.
- **Against:** every request waits for the batch. We would have to build what a log already provides: discovery, work assignment, progress tracking and lag. That is more custom code in the most critical path.

### D. Managed queue with built-in deduplication

- **Rejected.** SQS FIFO deduplicates for 5 minutes; we need 7 days, so our own store is needed anyway. It also breaks the cloud-neutral decision.

## Comparison

| | A. Log + inbox | B. PostgreSQL queue | C. Object storage first |
|---|---|---|---|
| 57.9 MB/s peak | Natural fit | Needs sharding | Natural fit |
| Intake survives a database outage | Yes | No | Yes |
| Intake survives a consumer outage | Yes | Yes, while the tables cope | Yes |
| Latency before the 2xx | Low | Low | Batch wait plus upload |
| Replay and extra consumers | Built in | Build it | Partly built in |
| Custom code in the critical path | Little | Little | Most |
| Systems to run | Most | Fewest | Middle |

**Recommendation: A**, borrowing C's object storage as the archive.

## Where to deduplicate

| Option | Verdict |
|---|---|
| Intake, before the 2xx | Saves work but adds a lookup and a dependency to the request path. A crash between recording the ID and storing the event would make the provider's retry look like a duplicate, and the event would be lost. |
| Redis key with expiry | Fast, but separate from the effect: crash after setting the key and the event is skipped forever; set it afterwards and the effect can repeat. Redis replicates asynchronously, so acknowledged keys can be lost in a failover. |
| Bloom filter alone | Rejected. A false positive silently drops a real event. Usable only to skip lookups for IDs that are definitely new. |
| **Inbox row in the same transaction as the effect** | **Recommended.** The ID and the effect commit together or not at all, so no crash can separate them. |

Consequences of the inbox:

- **Colocation.** Keying the log by provider and event ID sends all copies of an event to one partition, so one worker normally sees them in order.
- **Fencing.** Storing the log offset in the same transaction, and updating it only from the expected value, makes a stale worker's commit fail after a rebalance. Kafka's design docs recommend keeping the offset with the output.
- **Size.** 1.4 billion rows at roughly 100 bytes with index is about 140 GB _[estimate]_, so IDs are stored as fixed-size hashes and payloads stay out.
- **Expiry.** Dropping a daily partition avoids the vacuum cost of a bulk delete. But PostgreSQL requires a unique key to include the partition key, so daily partitions alone cannot reject a duplicate that arrives on another day. Prep must solve this.
- **Outside services.** A call to another system cannot join our transaction. We send the event ID as an idempotency key; if the target ignores it, a repeat is possible, and the design says so.

## When things fail

| Failure | Behaviour |
|---|---|
| One event keeps failing | Move it to a delayed retry, then the dead-letter store. The partition moves on. |
| A whole downstream service is down | Pause its consumer and let the log grow. Do not push millions of healthy events through retries into the dead-letter store. |
| Worker crash | The transaction rolls back and the batch is read again. |
| Database down | Workers stop, intake continues. |
| Log unavailable | Spill to object storage; see below. |

**If the log is unavailable** (decided: spill), returning a 503 is simple and honest, but it only
helps with providers that retry. GitHub does not, so those events are lost unless
we request redelivery. The alternative is to write to object storage, return the
2xx, and feed those events back into the log later. That closes the gap at the
cost of a second write path that must itself be tested.

## Ordering

Keying by event ID spreads load evenly but gives up ordering between related
events. Keying by business entity keeps their order, but a busy entity
overloads one partition, and providers do not promise order anyway (Stripe says
so explicitly). Recommended: no ordering guarantee; consumers compare versions
or fetch the current state.

## Prior art

- **Stripe and GitHub** both advise acknowledging quickly and processing from a queue.
- **Hookdeck** describes a durable queue with backpressure in front of consumers, and deduplication configurable from 1 second to 1 hour. Our 7 days is much longer, which is why the ID store is a central part of this design. (Vendor's own pages.)

## Decisions

Chosen by the user on 2026-12-22:

- **Direction A:** acknowledge after writing to a replicated log ([ADR 0001](../../adr/0001-replicated-log-as-event-store.md)).
- **Deduplicate with the effect**, in one transaction ([ADR 0002](../../adr/0002-transactional-inbox-deduplication.md)).
- **Spill to object storage** when the log is unavailable ([ADR 0003](../../adr/0003-spill-to-object-storage.md)).
- **No ordering guarantee** ([ADR 0004](../../adr/0004-no-ordering-guarantee.md)).

The log product was then chosen: Redpanda ([ADR 0005](../../adr/0005-redpanda-as-the-log.md)).

Left for prep: raw archive retention, ID expiry scheme, event identity for providers that send no ID, retry schedule.

## Sources

- Kafka: [design](https://kafka.apache.org/44/design/design/), [topic settings](https://kafka.apache.org/41/configuration/topic-configs/)
- PostgreSQL: [partitioning](https://www.postgresql.org/docs/current/ddl-partitioning.html), [SELECT … SKIP LOCKED](https://www.postgresql.org/docs/current/sql-select.html)
- [S3 performance](https://docs.aws.amazon.com/AmazonS3/latest/userguide/optimizing-performance.html), [SQS deduplication](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/using-messagededuplicationid-property.html), [Redis replication](https://redis.io/docs/latest/operate/oss_and_stack/management/replication/)
- [Stripe webhooks](https://docs.stripe.com/webhooks), [GitHub failed deliveries](https://docs.github.com/en/webhooks/using-webhooks/handling-failed-webhook-deliveries), [Hookdeck comparison](https://hookdeck.com/webhooks/platforms/hookdeck-event-gateway-vs-svix-ingest-webhook-receiving-comparison)
