# Acceptance criteria

One section per backlog item: `## <id> — <slug>`, then numbered "User can…" outcomes.
`/arc align` checks every criterion has a home in prep.

Tag a line `@undefined` to record behaviour that is **deliberately unspecified**
(e.g. "what happens when two requests update the same record at once @undefined").
It documents the gap; it is never a criterion and must not be built to.

When a change affects anyone besides the acting user (see *Domain* in
`CLAUDE.md`), include what they see too.

<!-- Per-item sections go below this line. -->

## b-20261222-001 — archive-replay-tool

1. An operator can replay a chosen source and time range from the archive.
2. Replaying events whose IDs are still kept has no second effect.
3. The tool refuses events older than the 7-day ID window unless the operator overrides it or the consumer is new.
4. A downstream consumer receives replayed events through the same path as live ones.

## b-20261222-002 — reconciliation-job

1. An operator can see, for each hour, how many events were accepted and how many are done, retrying, dead or duplicates.
2. An operator is told about any hour where the counts do not match.
3. An event still waiting to be processed is not reported as lost.

## b-20261222-003 — metrics-and-alerts

1. An operator can see intake rate, latency and errors, and how far each consumer is behind.
2. An operator is alerted for each condition in the DESIGN.md section 10 table.
3. Metrics and alerts contain no secrets, signatures or event bodies.

## b-20261222-004 — large-body-storage

1. A provider can send a signed event over 900 KB, up to a set maximum, and get a 202 only once both the body and its reference are safely stored.
2. A downstream consumer receives the large body byte for byte.
3. A provider sending a body over the maximum gets a 413.
