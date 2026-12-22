# 0004. Do not guarantee event order

- Status: accepted
- Date: 2026-12-22
- Supersedes: —
- Superseded-by: —

## Context

Stripe does not guarantee delivery order, so arrival order may already be wrong.
Ordering per entity would need the entity as the log key, which creates
hotspots and lets one failing event hold up the rest.

## Decision

Events are processed in no guaranteed order. The log is keyed by event ID.
Consumers that care compare versions or fetch the current state.

## Consequences

- Load spreads evenly, and a failing event can move to delayed retry without blocking others.
- Consumers must tolerate an update arriving before the create.
- Changing this later means re-keying the log and would undo the colocation ADR 0002 uses.

Options compared in the [brainstorm](../phases/2026-12-22-webhook-ingestion-design/brainstorm.md).
