# Handover — supervisor
Role: supervisor
Agent: check ListAgents; re-register after /clear
Fleet dir: D:/Projects-2026/webhook-ingestion-system-design/.claude/fleet
Written: 2026-12-22 22:25, context about 170k

## Goal
Design a system that ingests 1 TB of webhooks a day: ignore duplicate deliveries, lose no accepted event even when downstream crashes.
Required deliverables: (1) `docs/DESIGN.md`; (2) the complete AI chat history as HTML in this repo. The user also wants an implementation.
Deadline: morning of 2026-12-25. A review meeting then walks through the AI history, so the user makes the main calls and must be able to defend them.

## Done
- bd95e3d to c19866f: design, ADRs 0001-0006, code, tests, measured results. Pushed to origin up to c19866f.
- On that code: lint, typecheck, 14 unit, 11 integration and 4 failure tests pass.
- Reconcile phase entered; `reconcile.md` filled in.
- `scripts/export-chat.ts` written and a draft page built.

## State
- PR #2 is open to main from `kshitij/docs/webhook-ingestion-design`; it closes issue #1. Arc phase reconcile.
- The user approved DESIGN.md and the draft chat page. `docs/chat-history.html` is committed (766fd76); it ends shortly before the PR was opened.
- The load test (T12) ran before the event type was added and was not repeated.
- Stack stopped, volumes kept. Docker Desktop is running. No workers. The fleet watcher is not running, so the user must type /clear.


## In progress
Nothing half-done.

## Uncommitted
None.


## Held files
None.

## Next steps
1. The user merges PR #2. Do not merge it for them unless asked.
2. If more is discussed before submission, rebuild `docs/chat-history.html`, check it for leaks, and push with the user’s OK.
3. Add the punted items in reconcile.md to the backlog once the user confirms (creates public GitHub issues), then set the arc to `done`.
4. Offer practice questions for the review meeting.


## Export
- Command: `node scripts/export-chat.ts <sessions dir> .claude/fleet/redactions.txt <output>`. Sessions dir: `~/.claude/projects/D--Projects-2026-webhook-ingestion-system-design`.
- Draft: `.claude/fleet/chat-history-draft.html` (ignored by git).
- `.claude/fleet/redactions.txt` lists the private terms. Never commit it or repeat its terms in a commit, issue or doc. Matching ignores case. Commands that search for a term in pieces leave fragments, so search the final page again.
- The page omits setup records (system prompt, tool and skill lists, request logs) and says so at the top.

## Decisions made and why
See docs/adr/0001-0006, prep.md, implement.md, reconcile.md and the board. Also:
- Chat export: replace only the user's email and the names of unrelated Claude sessions and tools with a visible `[redacted]`, stated at the top (user). The draft also hides names of other projects' containers and an account ID; the user has been told and may object.
- Commit only when the user asks. Do not push without asking.

## Open questions (all for the user)
- Add the punted items to the backlog as public issues?
- Delete the starter leftovers `.claude/skills/setup/` and `extras/fleet/`?
- The user said ok to backing up the raw chat files; not confirmed as done.


## Gotchas
- The laptop shuts down uncleanly now and then. Save output to disk. It has 8 GB of memory: check free memory before heavy runs. Docker does not start by itself after a reboot.
- `outages.test.ts` kills shared containers, so nothing that uses the stack may run beside it. Load measurements must run alone. Integration files are safe side by side. Put a `timeout` around the failure tests.
- Never delete the session files or their subagent folders.
- Redpanda `--mode dev-container` skips fsync; compose.yaml sets flags by hand. Keep the brokers' fixed IPs.
- PostgreSQL is on 5440, object storage on 8333, brokers on 19092, 29092, 39092. Other containers belong to other projects.
- Biome rewrites files with `--write`; re-read before patching by text match.
- Accepted ADRs are immutable: supersede, do not edit.
- User preference: consult official docs before technical suggestions, and name them.
- The repo is public: nothing private in commits, issues or docs.

## Conventions
No conventions cards used; docs/rules/ is empty.

## Lessons → memory
none
