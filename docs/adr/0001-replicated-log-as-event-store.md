# 0001. Acknowledge after writing to a replicated log

- Status: accepted
- Date: 2026-12-22
- Supersedes: —
- Superseded-by: —

## Context

We take in 1 TB a day, peaking near 11,600 events/s, and must not lose an
acknowledged event while databases or downstream services are down. PostgreSQL as
the queue ties intake to the database and likely needs sharding at this volume.
Object storage first needs the most custom code in the critical path.

## Decision

Intake verifies the signature, appends the event to a Kafka-compatible log, and
returns a 2xx only after the in-sync replicas have it. Topics use 3 replicas in
separate failure zones, `acks=all` and `min.insync.replicas=2`. PostgreSQL holds
processing state; object storage holds the raw archive. The specific log product
is chosen in prep.

## Consequences

- Intake keeps working through database and consumer outages, for as long as the log's retention and disk last.
- More consumers and replay come with the log.
- We run three stateful systems. At a tenth of this load, a PostgreSQL queue would be the better choice.
- An acknowledgement means replicated, not flushed to disk: losing all in-sync replicas at once can lose events.
- Reversing means replacing the intake write path and the workers' read path; the inbox stays.

Options compared in the [brainstorm](../phases/2026-12-22-webhook-ingestion-design/brainstorm.md).
