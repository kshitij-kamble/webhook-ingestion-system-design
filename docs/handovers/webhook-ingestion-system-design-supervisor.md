# Handover — supervisor
Role: supervisor
Agent: Fleet supervisor and worker sessions (check ListAgents; re-register after /clear)
Fleet dir: D:/Projects-2026/webhook-ingestion-system-design/.claude/fleet
Written: 2026-12-22, context about 165k

## Goal
Design a system that ingests 1 TB of webhooks a day: ignore duplicate deliveries, lose no accepted event even when downstream crashes.
Required deliverables: (1) `docs/DESIGN.md`; (2) the complete AI chat history as HTML in this repo. The user also wants an implementation.
Deadline: morning of 2026-12-25. A review meeting then walks through the AI history, so the user makes the main calls and must be able to defend them.

## Done
- bd95e3d, afc7fb5, 137eefe, e3958a7: bootstrap, ideate, brainstorm, ADRs 0001-0005
- bc9e4fe: first full draft of DESIGN.md, prep, ADR 0006
- All code and tests T1-T11 written, NOT committed (see Uncommitted)

## State
- Branch `kshitij/docs/webhook-ingestion-design`, local only, not pushed. Arc phase: implement. Issue #1.
- Schedule approved by the user: 22nd design draft and start code; 23rd finish code, crash and load tests, results into DESIGN.md section 11; 24th refine, export chat, submit that evening.
- T1-T11 each passed on their last run; numbers are in the arc's implement.md. Lint and typecheck clean.
- T1-T6, T8-T11 last ran before the brokers got fixed IPs in compose.yaml; T7 ran after. Nothing in src/ changed in between.
- No performance number has been measured. T12 (`npm run load`) has never been run.
- Docker VM has about 4 GB of memory, 16 CPUs. The stack is stopped; volumes kept. `npm run up` starts it.
- No workers running or ever spawned. The fleet watcher is not running, so the user must type /clear.

## In progress
Nothing half-done.

## Uncommitted
The user was asked at the end of this session about committing the code; check their answer:
`CLAUDE.md`, `docs/DESIGN.md`, `docs/STATE.md`, `docs/activity.md`, the arc's `index.md`, `prep.md`, `align.md`, `implement.md`, and new: `biome.json`, `compose.yaml`, `db/`, `package.json`, `package-lock.json`, `sources.demo.json`, `src/`, `test/`, `tsconfig.json`.

## Held files
None.

## Next steps
1. Act on the user's answer about committing (no push). Post the Align and Implement comments on issue #1.
2. Run T12 alone, with nothing else running: `npm run setup`, start intake and worker, `npm run load -- 30 64`. Also measure the worker's drain rate on a backlog, since DESIGN.md section 6 assumes 10,000 events/s [estimate].
3. Smoke-test the entry points no test has started: `npm run external`, `archiver`, `downstream`, `ops -- failed`, `ops -- replay`, `ops -- maintain`. Tests cover the code behind them, not these mains or the CLI.
4. Put measured results in DESIGN.md section 11 and correct the estimates; change its status line. Update README (still says "no code yet") with getting started.
5. Section 7 describes an archive replay tool and section 10 a reconciliation job; neither is built. Say so in the document, or build them.
6. Refine, reconcile the arc, then last of all export the chat history to HTML.

## Decisions made and why
See docs/adr/0001-0006, prep.md, implement.md and the board. Also:
- Raw archive kept 30 days (user).
- Chat export: replace only the user's email and the names of unrelated Claude sessions and tools with a visible `[redacted]`, stated at the top of the file (user).
- Supervisor choices the user has been told about and may be asked to defend: lock the progress row instead of each event ID; expiry follows progress; retries and dead letters in PostgreSQL; circuit breaker separates a bad event from a bad service, and the majority of trial calls decides (the textbook version reopens on any failure).
- The supervisor does the work itself, without workers, so there is one chat history to export.
- Commit only when the user asks. Do not push without asking.

## Open questions (all for the user)
- Commit the code?
- Any changes to the DESIGN.md draft? They approved committing it, without comments.
- Delete the starter leftovers `.claude/skills/setup/` and `extras/fleet/`? Asked once, not answered.

## Gotchas
- Slow commands: run independent commands and test files in parallel in one call, keep measuring scripts to about a minute, and still run every check. Integration files are safe side by side (each has its own schema, topic and bucket). `outages.test.ts` kills shared containers, so nothing that uses the stack may run beside it. Load measurements must run alone.
- Always put a `timeout` around the failure tests; a stuck run hid its result for 6 minutes.
- Test buckets in SeaweedFS are not deleted after tests; topics and schemas are.
- Export must include every session in `~/.claude/projects/D--Projects-2026-webhook-ingestion-system-design/`, in order, starting with `dfd395d9-748d-457e-82d5-c4a06a9bd9d3.jsonl` plus its subagent folder. Never delete these files.
- Redpanda `--mode dev-container` skips fsync and turns on write caching. compose.yaml sets flags by hand; keep it so. Keep the brokers' fixed IPs too.
- MinIO's repository is archived; the demo uses SeaweedFS on port 8333. PostgreSQL is on 5440, brokers on 19092, 29092, 39092.
- The Kafka client is @confluentinc/kafka-javascript, callback API. Its types omit some fields, hence a few `as never` casts.
- Biome rewrites files with `--write`; re-read before patching by text match.
- Other containers on this machine (doc-ai-q-a-*, wb-redis) belong to other projects.
- Accepted ADRs are immutable: supersede, do not edit.
- User preference: consult official docs before technical suggestions, and name them.
- The repo is public: nothing private in commits, issues or docs.

## Conventions
No conventions cards used; docs/rules/ is empty.

## Lessons → memory
none
