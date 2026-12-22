# 0002. Deduplicate in the same transaction as the effect

- Status: accepted
- Date: 2026-12-22
- Supersedes: —
- Superseded-by: —

## Context

Providers repeat deliveries for days, and the log itself delivers at least once.
A check made apart from the effect leaves a crash window that either loses the
event or repeats it.

## Decision

Workers record the event ID, its effect and the log offset in one PostgreSQL
transaction. An ID already present means no effect. The log is keyed by provider
and event ID, so copies share a partition. The offset is updated only from its
expected value, so a stale worker cannot commit. IDs are kept for 7 days.

## Consequences

- No crash can separate the ID from the effect.
- Duplicates still use log space and a database lookup.
- The ID store holds about 1.4 billion rows. Expiry must work around PostgreSQL's rule that a unique key includes the partition key; prep must solve this.
- Calls to outside systems are not covered. They carry the event ID as an idempotency key, and may repeat if the target ignores it.

Options compared in the [brainstorm](../phases/2026-12-22-webhook-ingestion-design/brainstorm.md).
