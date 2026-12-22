# Backlog

Single source of truth for work items. Managed with `/backlog`; hand edits are fine.
Item format, tags and statuses: `.claude/skills/backlog/SKILL.md`.

<!-- Items go below this line, oldest first. -->

## archive-replay-tool  <!-- id: b-20261222-001 -->
- **tag:** feature
- **status:** open
- **created:** 2026-12-22
- **linked-phase:**
- **issue:** #3
- **title:** Replay events from the raw archive

A tool for operators that puts archived events back through the normal processing path, to refill a gap in the log or to load a new consumer. Event IDs are kept for 7 days but raw events for 30, so replaying an event older than its ID could apply it twice. See DESIGN.md sections 6 and 7.

## reconciliation-job  <!-- id: b-20261222-002 -->
- **tag:** feature
- **status:** open
- **created:** 2026-12-22
- **linked-phase:**
- **issue:** #4
- **title:** Reconcile accepted events against processed events

A scheduled job that compares, per hour, the events accepted with the events done, retrying, dead or known duplicates. Any difference is a bug. See DESIGN.md section 10.

## metrics-and-alerts  <!-- id: b-20261222-003 -->
- **tag:** feature
- **status:** open
- **created:** 2026-12-22
- **linked-phase:**
- **issue:** #5
- **title:** Metrics and alerts

Metrics from intake, workers and the archiver, with the alerts listed in DESIGN.md section 10, such as spill writes, the age of the oldest unprocessed event, new dead letters and an open circuit breaker.

## large-body-storage  <!-- id: b-20261222-004 -->
- **tag:** feature
- **status:** open
- **created:** 2026-12-22
- **linked-phase:**
- **issue:** #6
- **title:** Store large bodies outside the log

Keep bodies over 900 KB in object storage, with a reference in the log, so that rare large events do not affect normal traffic. The reference implementation currently answers 413. See DESIGN.md section 3.

## full-size-inbox-test  <!-- id: b-20261222-005 -->
- **tag:** spike
- **status:** open
- **created:** 2026-12-22
- **linked-phase:**
- **issue:** #7
- **title:** Measure the worker with a full-size inbox

The measured worker rate of 13,119 events/s used an inbox of at most 151,000 IDs. The design expects about 1.4 billion. Measure inserts and lookups at that size, or at the largest size practical with the scaling stated, before relying on the 10,000 events/s assumed for clearing a backlog. See DESIGN.md sections 6 and 11.

## long-outage-test  <!-- id: b-20261222-006 -->
- **tag:** spike
- **status:** open
- **created:** 2026-12-22
- **linked-phase:**
- **issue:** #8
- **title:** Test a database outage longer than 5 minutes

A worker that stops polling the log for 5 minutes (max.poll.interval.ms) loses its partitions. The worker now pauses its partitions and keeps polling while PostgreSQL is down, but only short outages have been tested. Keep PostgreSQL down for longer than 5 minutes and confirm that no event is lost or applied twice and that the backlog clears.
