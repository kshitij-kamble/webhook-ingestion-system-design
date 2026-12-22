# 0003. Spill to object storage when the log is unavailable

- Status: accepted
- Date: 2026-12-22
- Supersedes: —
- Superseded-by: —

## Context

Stripe retries failed deliveries for up to three days, but GitHub does not retry
automatically. Returning a 503 during a log outage would lose those events
unless we request redelivery.

## Decision

If the log does not confirm in time, intake writes the event to object storage
and returns a 2xx once that write succeeds. A re-feed job appends spilled events
to the log after recovery. If both stores fail, intake returns a 503.

## Consequences

- One store outage no longer loses events from providers that never retry.
- A timed-out append may still have succeeded, so spilling can create duplicates. The inbox (ADR 0002) absorbs them.
- The log timeout plus the spill write must fit within the strictest provider's response limit (GitHub: 10 seconds).
- This path rarely runs, so it needs its own failure test and an alert whenever it is used.

Options compared in the [brainstorm](../phases/2026-12-22-webhook-ingestion-design/brainstorm.md).
