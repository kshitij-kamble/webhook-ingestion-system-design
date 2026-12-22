# 0005. Use Redpanda as the replicated log

- Status: accepted
- Date: 2026-12-22
- Supersedes: —
- Superseded-by: —

## Context

ADR 0001 chose a Kafka-compatible log and left the product open. The candidates
are Apache Kafka and Redpanda. The user proposed Redpanda for being lightweight.
Checking the docs added a stronger reason: durability at acknowledgement.

| | Redpanda | Apache Kafka |
|---|---|---|
| `acks=all` confirms when | a majority has the write and it is fsynced (default) | the in-sync replicas have it; the docs advise against forced flushes |
| Licence | Business Source License, with paid enterprise features | Apache 2.0 |
| Lightweight local image | same product as production | native image is for development and testing only |

## Decision

Use Redpanda in the design and the local demo, through the standard Kafka API
only. Keep 3 replicas in separate failure zones, `acks=all`, and write caching
off, because write caching acknowledges before the fsync.

Redpanda ignores `min.insync.replicas` and always needs a majority, so that
setting in ADR 0001 does not apply. With 3 replicas the effect is the same: 2
must confirm.

## Consequences

- An acknowledged event is on disk on a majority of replicas. This removes the "replicated, not flushed" caveat in ADR 0001.
- Fsync on every write makes disk latency matter. Production needs NVMe drives.
- Built-in tiered storage needs an enterprise licence. We do not use it; our own archiver writes raw events to object storage.
- The licence is not open source in the usual sense. Redpanda's site describes the free edition as limited to 50 CPU cores per company; confirm the terms before production use.
- Using only the Kafka API keeps Apache Kafka as the way out, with `min.insync.replicas=2` restored.

## Sources

- Redpanda: [producers](https://docs.redpanda.com/streaming/26.1/develop/produce-data/configure-producers.md), [Kafka compatibility](https://docs.redpanda.com/streaming/26.1/develop/kafka-clients/), [licensing](https://docs.redpanda.com/streaming/26.1/get-started/licensing/overview/), [editions](https://www.redpanda.com/data-streaming/compare-platform-editions), [requirements](https://docs.redpanda.com/streaming/26.1/deploy/redpanda/manual/production/requirements.md)
- Kafka: [topic settings](https://kafka.apache.org/41/configuration/topic-configs/), [Docker images](https://kafka.apache.org/41/getting-started/docker/)
