# Definition of done

`/backlog done <id>` and `/arc reconcile` check the universal gates below **plus**
the item's own section. An unmet gate blocks `done`.

## Universal gates

- [ ] Every acceptance criterion for the item is met (`docs/acceptance-criteria.md`).
- [ ] Tests for the change exist and pass; build, lint and typecheck are clean.
- [ ] Linked arc's `reconcile.md` is filled in; punted work is in the backlog.
- [ ] No event loss: an event is durably stored before the provider gets a 2xx, verified by killing the process mid-flow.
- [ ] Duplicate-safe: delivering the same event twice has the effect of delivering it once, covered by a test.
- [ ] Signatures verified: unsigned, tampered or replayed requests are rejected, and secrets never reach logs.
- [ ] Failures are visible: failed events are retried, then land in a dead-letter store where they can be inspected and replayed.

<!-- Per-item sections go below this line: ## <id> — <slug>  (`<tag>`) -->

## b-20261222-001 — archive-replay-tool  (`feature`)

- [ ] A test replays events that were already applied and finds none applied twice.
- [ ] A test shows the tool refusing events outside the ID window.

## b-20261222-002 — reconciliation-job  (`feature`)

- [ ] A test removes an event on purpose and the job reports the difference.

## b-20261222-003 — metrics-and-alerts  (`feature`)

- [ ] Each alert has been triggered at least once in a test or by hand.

## b-20261222-004 — large-body-storage  (`feature`)

- [ ] A test kills intake between storing the body and writing the reference, and no accepted event is lost.
