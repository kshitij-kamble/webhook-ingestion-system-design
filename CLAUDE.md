# Webhook Ingestion System Design

A portfolio-grade system design for ingesting 1 TB of webhooks a day: ignore duplicate deliveries so no event takes effect twice, and keep every accepted event safe even when downstream services crash. A small reference implementation proves the key ideas on a laptop.

**Stack: TypeScript on Node.js, cloud-neutral, local demo in Docker; Redpanda (log), PostgreSQL (inbox and effects), S3-compatible object storage (archive and spill); framework not chosen yet.** Record each hard-to-reverse stack choice as an ADR
(`/decision new`) before building on it, then fill in *Commands* below.

## Start of session

Read `docs/STATE.md`: active arcs, open backlog, recent decisions and activity.
It's regenerated automatically; never hand-edit it. If a fleet is running
(`.claude/fleet/board.md` exists), read the board too.

## Commands

Node 24 or later runs the TypeScript directly; there is no build step.

| Need | Command |
|---|---|
| Install | `npm install` |
| Start / stop the local stack | `npm run up` / `npm run down` |
| Create topic, tables, bucket | `npm run setup` |
| Run | `npm run intake`, `worker`, `external`, `archiver`; demo: `downstream`, `load` |
| Inspect and replay failures, expire IDs | `npm run ops` (prints its usage) |
| Unit tests | `npm test` |
| Integration tests (stack must be up) | `npm run test:integration` |
| Failure tests (kill processes and containers; run alone) | `npm run test:failure` |
| Lint / typecheck | `npm run lint` / `npm run typecheck` |

## Domain

Project-specific lenses the workflow skills (`/arc`, `/backlog`) apply. Keep
each to a line or two.

- **Who's affected beyond the acting user:** webhook providers (they see our status codes and latency, and may retry); downstream consumers of processed events; operators who inspect and replay failures; readers evaluating the design.
- **Prior art to study:** provider docs from Stripe and GitHub (webhook best practices), the Standard Webhooks spec, Svix, Hookdeck.
- **Typical design axes:** when to acknowledge (after durable write vs after processing); log vs queue vs database table as the buffer; where to deduplicate and on which key; per-key ordering vs throughput; retry and backoff policy; push vs pull to consumers; simplicity of the demo vs realism.
- **Prep artifacts that usually apply:** event envelope and storage schema; event state machine (received → processing → done / dead-lettered); sequence diagrams for the happy path and each failure; capacity estimate with stated assumptions; per-provider signature and idempotency-key table; failure-injection test plan.
- **Boundaries that bite:** at-least-once and out-of-order delivery; provider response timeouts and differing retry policies; crash between write and acknowledge; signature checks need the raw request body; secret rotation; traffic bursts; poison events; replay causing repeated side effects.

## Workflow

| Need | Use | Lives in |
|---|---|---|
| Capture an idea, bug, debt, question | `/backlog` | `docs/backlog.md` (mirrored to GitHub Issues when enabled) |
| Drive non-trivial work | `/arc` | `docs/phases/<date>-<topic>/` |
| Record a hard-to-reverse choice | `/decision` | `docs/adr/` |
| Standing "always/never" guidance | `/rules` | `docs/rules/` |
| What's in flight | `/state` | `docs/STATE.md`, `docs/activity.md` |
| Parallel work across several Claude sessions | `/fleet` (global skill) | `.claude/fleet/` (local), `docs/handovers/` |

- Acceptance criteria: `docs/acceptance-criteria.md`. Definition of done: `docs/definition-of-done.md`.
- Skip `/arc` for small work (typos, one-line fixes, small refactors).
- `/fleet` runs the *implement* phase of an arc in parallel: one supervisor plus
  worker sessions on a single branch. The supervisor alone edits the backlog,
  activity and phase status; workers never touch them (see the skill's *Project workflow* section).
- GitHub Issues mirror: **on** (`on` or `off`; see `.claude/skills/backlog/SKILL.md`).

## Conventions

- Branches: `<name>/<type>/<topic>`, e.g. `kshitij/feat/<topic>`. PRs target `main`.
- Commits for a backlog item reference its issue (`… (#N)`); the finishing PR says `Closes #N`.
- The GitHub repo is public. Put nothing secret in issues, commits or docs.
