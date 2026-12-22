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
- bd95e3d, afc7fb5, 137eefe, e3958a7, bc9e4fe: bootstrap to first draft, ADRs 0001-0006
- 84417ee: all code and tests. 84eb433: load test results, archiver memory cap
- T12 load test run; every `npm run` entry point started by hand and works

## State
- Branch `kshitij/docs/webhook-ingestion-design`, local only, not pushed. Arc phase: implement. Issue #1.
- After the last code change (GitHub event type): lint, typecheck, 14 unit tests and all 5 integration files pass. The failure tests (T1, T2, T6, T7) were not rerun after it, nor after the archiver cap.
- Load test numbers are in DESIGN.md section 11: single 15 s runs on one laptop.
- The stack is stopped; volumes kept. No workers. The fleet watcher is not running, so the user must type /clear.

## In progress
DESIGN.md refinement: content checked against code and ADRs, and corrected. All four diagrams were viewed rendered locally, before upload to GitHub.

## Uncommitted
`docs/DESIGN.md`, the arc's `prep.md` and `implement.md`, `src/event.ts`, `src/intake/server.ts`, `src/log/consumer.ts`, `src/log/producer.ts`, `src/worker/external.ts`, `test/helpers.ts`, `test/integration/pipeline.test.ts`. The user was asked about committing these; check their answer.

## Held files
None.

## Next steps
1. Act on the user's answer about committing (no push without asking).
2. Rerun `npm run test:failure` alone, with a timeout: the event format changed since it last ran. First make sure memory is free.
3. Take the user's comments on DESIGN.md. Run the arc's reconcile phase and the definition-of-done gates.
4. Issue #1 has no Align or Implement comment yet; ask before posting.
5. Last of all, export the chat history to HTML, then ask about pushing and the PR.

## Decisions made and why
See docs/adr/0001-0006, prep.md, implement.md and the board. Also:
- Raw archive kept 30 days (user).
- Chat export: replace only the user's email and the names of unrelated Claude sessions and tools with a visible `[redacted]`, stated at the top of the file (user).
- Supervisor choices the user has been told about and may be asked to defend: lock the progress row instead of each event ID; expiry follows progress; retries and dead letters in PostgreSQL; circuit breaker majority vote; archiver holds at most 256 MB of bodies; event type stored because GitHub sends it only in a header.
- Archive replay tool, reconciliation job and alerts are designed, not built; section 11 lists all such gaps.
- The supervisor does the work itself, without workers, so there is one chat history to export.
- Commit only when the user asks. Do not push without asking.

## Open questions (all for the user)
- Commit the refinement and the event type fix?
- Any changes to DESIGN.md?
- Delete the starter leftovers `.claude/skills/setup/` and `extras/fleet/`? Asked once, not answered.

## Gotchas
- The laptop blue-screens now and then (stop code 0x9F, a driver fault, five times on 21-22 December; most before any load test). Save output to disk. It has 8 GB of memory: check free memory before heavy runs.
- Slow commands: run independent commands and test files in parallel in one call, keep measuring scripts to about a minute, and still run every check. Integration files are safe side by side. `outages.test.ts` kills shared containers, so nothing that uses the stack may run beside it. Load measurements must run alone.
- Always put a `timeout` around the failure tests.
- The load test filled the demo database and topic (about 167,000 log records, one poison event retrying in `failed_event`).
- Export must include every session in `~/.claude/projects/D--Projects-2026-webhook-ingestion-system-design/`, in order, starting with `dfd395d9-748d-457e-82d5-c4a06a9bd9d3.jsonl`, plus subagent folders. Never delete these files.
- Redpanda `--mode dev-container` skips fsync; compose.yaml sets flags by hand. Keep the brokers' fixed IPs.
- PostgreSQL is on 5440, object storage on 8333, brokers on 19092, 29092, 39092.
- Biome rewrites files with `--write`; re-read before patching by text match.
- Other containers on this machine belong to other projects.
- Accepted ADRs are immutable: supersede, do not edit.
- User preference: consult official docs before technical suggestions, and name them.
- The repo is public: nothing private in commits, issues or docs.

## Conventions
No conventions cards used; docs/rules/ is empty.

## Lessons → memory
none
