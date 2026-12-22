# 0006. Expire event IDs by dropping daily partitions

- Status: accepted
- Date: 2026-12-22
- Supersedes: —
- Superseded-by: —

## Context

The inbox (ADR 0002) holds about 1.4 billion IDs and expires 200 million a day.
PostgreSQL requires a unique key on a partitioned table to include the partition
key, so a daily-partitioned inbox cannot reject a duplicate that arrives on
another day.

The alternative was to partition by ID hash. The database would then reject
every duplicate by itself, but expiry would mean deleting 200 million rows a day
and vacuuming after them.

## Decision

Partition the inbox by the day the effect was committed, and expire a day by
dropping its partition. Look an ID up in all live partitions before applying it.

Two transactions could still look up the same ID at once and both find nothing.
To prevent that, every transaction that applies events first locks one row: the
progress row for that consumer and log partition. An ID always maps to the same
log partition, so all work on one ID is serialised. The same row holds the next
expected offset, so one mechanism provides both the lock and the fencing.

A day is dropped only when everything received within 7 days of it has been
processed, not when the clock says so. Otherwise a long backlog could outlive
the IDs that protect it.

## Consequences

- Expiry is a quick metadata operation with no bulk delete.
- Each lookup probes about 8 partition indexes instead of one.
- Correctness across days rests on our lock. Any new code path that applies events must take it, and a concurrency test must cover it.
- The number of log partitions is fixed. Changing it moves IDs between partitions and needs a full drain first.
- Reversing means copying the live IDs into a hash-partitioned table.

## Sources

- PostgreSQL: [partitioning limits and dropping partitions](https://www.postgresql.org/docs/current/ddl-partitioning.html), [row locks](https://www.postgresql.org/docs/current/explicit-locking.html), [Read Committed](https://www.postgresql.org/docs/current/transaction-iso.html)
