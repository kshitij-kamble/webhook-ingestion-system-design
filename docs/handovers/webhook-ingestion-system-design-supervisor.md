# Handover — supervisor
Role: supervisor
Agent: claude-project-starter setup (check ListAgents; re-register after /clear)
Fleet dir: D:/Projects-2026/webhook-ingestion-system-design/.claude/fleet
Written: 2026-12-22 12:52, context about 150k

## Goal
Design a system that ingests 1 TB of webhooks a day: ignore duplicate deliveries, lose no accepted event even when downstream crashes.
Required deliverables: (1) a design document in Markdown, `docs/DESIGN.md`; (2) the complete AI chat history as HTML in this repo. Working code is not required; the user wants an implementation as well.
Deadline: 72 hours from the morning of 2026-12-22, so the morning of 2026-12-25. A review meeting then walks through the AI history, so the user makes the main calls and must be able to defend them.

## Done
- bd95e3d bootstrap from the starter; public GitHub repo, labels, issue mirror on
- afc7fb5 problem statement (ideate)
- 137eefe brainstorm and ADRs 0001-0004
- e3958a7 ADR 0005, Redpanda as the log

## State
- Branch `kshitij/docs/webhook-ingestion-design`, local only, not pushed. Issue #1 is the arc's issue.
- Arc phase: brainstorm, decided. Prep not entered. No `docs/DESIGN.md` and no code yet.
- Load: 5 KB events, 200 million/day, 2,315/s average, 11,574/s peak, 57.9 MB/s peak, 7-day duplicate window (1.4 billion IDs).
- No workers running or ever spawned.

## In progress
The user proposed: today (12-22) implementation, 12-23 testing, 12-24 refinement, and asked how it sounds.
Answer given: good shape, one change. Today: prep, then a full first draft of DESIGN.md, then start the core code. 12-23: finish the core, crash and load tests, put measured results in the document. 12-24: refine, export the chat history, submit that evening, leaving the 25th as buffer. Waiting for the user's yes.

## Uncommitted
None expected after this handover is committed.

## Held files
None.

## Next steps
1. Get the user's answer on the adjusted schedule. If yes, enter prep (`prep.md`, index status, comment on issue #1).
2. Prep: event envelope and identity (including providers with no ID), PostgreSQL schema, ID expiry scheme, raw archive retention, capacity plan, failure sequences, retry and dead-letter schedule. Ask the user to decide ID expiry and archive retention; draft the rest for review.
3. Write `docs/DESIGN.md`, readable on its own, with diagrams and sources.
4. Core implementation in TypeScript, then failure tests and a laptop load test.
5. Last of all, export the chat history to HTML.

## Decisions made and why
See docs/adr/0001-0005 and the board. Also:
- The supervisor does the work itself, without workers, so there is one chat history to export.
- Commit only when the user asks. Do not push without asking.
- This repo uses a GitHub no-reply commit email, set in its local git config.

## Open questions (all for the user)
- Is the adjusted schedule OK?
- Are the chat export redactions OK? Proposed: replace only the user's email and the titles of unrelated Claude sessions with a visible `[redacted]`, and say so at the top of the file.
- Delete the starter leftovers `.claude/skills/setup/` and `extras/fleet/`? Asked once, not answered.

## Gotchas
- /clear starts a new transcript. The export must include every session in `~/.claude/projects/D--Projects-2026-webhook-ingestion-system-design/`, in order: first `dfd395d9-748d-457e-82d5-c4a06a9bd9d3.jsonl` (plus its subagent folder), then the later ones. Never delete these files.
- PostgreSQL unique keys must include the partition key, so daily partitions alone cannot reject a duplicate from another day.
- Redpanda ignores `min.insync.replicas`; `acks=all` waits for a majority and an fsync by default. Keep write caching off.
- The log timeout plus the spill write must fit within GitHub's 10-second limit.
- Accepted ADRs are immutable: supersede, do not edit.
- User preference: consult official docs before technical suggestions, and name them. Most docs so far were read as search summaries.
- The repo is public: nothing private in commits, issues or docs.

## Conventions
No conventions cards used; docs/rules/ is empty.

## Lessons → memory
none
