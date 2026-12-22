# Handover — supervisor
Role: supervisor
Agent: Fleet supervisor and worker sessions (check ListAgents; re-register after /clear)
Fleet dir: D:/Projects-2026/webhook-ingestion-system-design/.claude/fleet
Written: 2026-12-22, context about 170k

## Goal
Design a system that ingests 1 TB of webhooks a day: ignore duplicate deliveries, lose no accepted event even when downstream crashes.
Required deliverables: (1) `docs/DESIGN.md`; (2) the complete AI chat history as HTML in this repo. The user also wants an implementation.
Deadline: morning of 2026-12-25. A review meeting then walks through the AI history, so the user makes the main calls and must be able to defend them.

## Done
- bd95e3d, afc7fb5, 137eefe, e3958a7: bootstrap, ideate, brainstorm, ADRs 0001-0005
- bc9e4fe: first full draft of DESIGN.md, prep, ADR 0006
- Core code written and tested, NOT committed (see Uncommitted)

## State
- Branch `kshitij/docs/webhook-ingestion-design`, local only, not pushed. Arc phase: implement. Issue #1.
- Schedule approved by the user: 22nd design draft and start code; 23rd finish code, crash and load tests, results into DESIGN.md section 11; 24th refine, export chat, submit that evening.
- Last run: 10 unit tests, 6 PostgreSQL integration tests and 1 end-to-end test pass; lint and typecheck clean. The end-to-end test ran before the last fix to `transaction()` and was not repeated after it.
- No performance number has been measured.
- Docker VM has about 4 GB of memory, 16 CPUs. The stack is stopped; volumes kept. `npm run up` starts it.
- No workers running or ever spawned.

## In progress
Nothing half-done.

## Uncommitted
The user asked to commit the draft (done) but has not been asked about committing the code:
`CLAUDE.md`, `docs/DESIGN.md` (400 status row), `docs/STATE.md`, `docs/activity.md`, the arc's `index.md`, `prep.md`, `align.md`, `implement.md`, and new: `biome.json`, `compose.yaml`, `db/`, `package.json`, `package-lock.json`, `sources.demo.json`, `src/`, `test/`, `tsconfig.json`.

## Held files
None.

## Next steps
1. Get the user's answer on committing the core code (no push). Post the Align and Implement comments on issue #1.
2. Re-run the end-to-end test.
3. Build: external worker with circuit breaker and a fake downstream (T8), archiver, inbox expiry that follows progress (T11), replay command, load generator (T12).
4. Real failure tests: kill intake under load (T1), kill a worker process (T2), stop PostgreSQL (T6), stop two brokers (T7).
5. Put measured results in DESIGN.md section 11; update README getting started.
6. Last of all, export the chat history to HTML.

## Decisions made and why
See docs/adr/0001-0006, prep.md and the board. Also:
- Raw archive kept 30 days (user).
- Chat export: replace only the user's email and the names of unrelated Claude sessions and tools with a visible `[redacted]`, stated at the top of the file (user).
- Supervisor choices the user has been told about and may be asked to defend: lock the progress row instead of each event ID; expiry follows progress; retries and dead letters in PostgreSQL; circuit breaker separates a bad event from a bad service.
- The supervisor does the work itself, without workers, so there is one chat history to export.
- Commit only when the user asks. Do not push without asking.

## Open questions (all for the user)
- Commit the core code?
- Any changes to the DESIGN.md draft? They approved committing it, without comments.
- Delete the starter leftovers `.claude/skills/setup/` and `extras/fleet/`? Asked once, not answered.

## Gotchas
- The user wants slow commands made faster: run independent commands and test files in parallel in one call, keep measuring scripts to about a minute, and still run every check. `npm run test:integration` runs files one by one; the two current files are safe to run side by side.
- Export must include every session in `~/.claude/projects/D--Projects-2026-webhook-ingestion-system-design/`, in order, starting with `dfd395d9-748d-457e-82d5-c4a06a9bd9d3.jsonl` plus its subagent folder. Never delete these files.
- Redpanda `--mode dev-container` skips fsync and turns on write caching. compose.yaml sets flags by hand; keep it so.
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
