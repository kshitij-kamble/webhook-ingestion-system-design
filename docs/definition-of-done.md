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
