# Reconcile — webhook-ingestion-design

_Entered 2026-12-22._

## Success criteria from ideate

| # | Criterion | Result |
|---|---|---|
| 1 | No acknowledged event lost when a process is killed | Met: T1, T2, T6, T7 killed intake, workers, PostgreSQL and brokers; 0 missing. Not every process: the archiver was only restarted (integration test) |
| 2 | A repeat within 7 days has no second effect | Met: T3, T4, T5; 0 applied twice in every run |
| 3 | Intake continues while consumers are down, and the backlog drains | Met: T6, T8, for outages of seconds. Long outages are not tested |
| 4 | Unsigned, tampered or replayed requests are rejected | Met, with one limit: GitHub does not sign the delivery ID or a time, so a captured request with a changed ID is accepted (DESIGN.md section 3) |
| 5 | A failing event ends as a dead letter, visible and replayable | Met: T9 and a replay by hand |
| 6 | A load test with stated assumptions | Met: T12, in DESIGN.md section 11 |

## Done gates

- **Tests, lint, typecheck:** clean on 2026-12-22. 14 unit tests, 11 integration tests and 4 failure tests pass. T12 ran before the event type was added to the event format, and was not repeated.
- **Acceptance criteria:** the arc has no backlog item, so the criteria above stand in for them.
- **No event loss, duplicate-safe, failures visible:** met, by the tests above.
- **Signatures:** T10 passes. The log calls in `src/` were read: none writes a secret, signature or body.

## Where we followed the plan

ADRs 0001–0006 were built as decided.

## Where we diverted

- Expiry compares log positions instead of append times (implement.md).
- Large-body storage, archive replay, reconciliation, metrics and alerts were designed but not built. DESIGN.md section 11 lists every such gap.
- The supervisor did all the work without fleet workers, to keep one chat history.

## Punted work

In the backlog since 2026-12-22: archive replay tool (#3); reconciliation job (#4);
metrics and alerts (#5); large-body storage (#6); a test with a full-size inbox (#7);
an outage test longer than the log client's 5-minute poll limit (#8).

## Closed

Closed on 2026-12-23, with the approval of the user. PR #2 is merged and issue #1 is closed.
`docs/chat-history.html` was exported again on 2026-12-25 with a reading guide. It ends when the work
was finished on 2026-12-23. The top of the page lists what is not included.
