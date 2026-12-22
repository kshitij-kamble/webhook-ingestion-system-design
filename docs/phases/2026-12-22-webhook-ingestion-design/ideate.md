# Ideate — webhook-ingestion-design

_Entered 2026-12-22._

## Problem

Third-party providers push events to us over HTTP on their schedule, not ours.
They retry, repeat and reorder deliveries. We must take in 1 TB a day, lose
nothing we acknowledged, and give each event its effect once, including while
the services that consume the events are down.

## Who is affected

- **Providers** see only our status code and latency. Too slow or an error counts as a failed delivery.
- **Downstream consumers** need each event's effect once, and a backlog they can absorb after an outage.
- **Operators** need to see what failed, why, and replay it safely.
- **Readers of this portfolio** need to see the trade-offs and run the proof on a laptop.

## Design load

Decided by the user: 5 KB average event, 5x peak, 7-day duplicate window.
Decimal units; derived by arithmetic, not measured.

| Quantity | Value |
|---|---|
| Average ingress | 11.6 MB/s |
| Peak ingress | 57.9 MB/s |
| Events per day | 200 million |
| Average / peak rate | 2,315/s / 11,574/s |
| Event IDs in the duplicate window | 1.4 billion |
| Raw payload over 7 days, one copy | 7 TB |
| Backlog from a 6-hour consumer outage, average / all at peak | 250 GB / 1.25 TB |

## Deliverables

1. A design document in Markdown (`docs/DESIGN.md`). It must stand alone; the arc files are working notes.
2. The complete AI chat history as HTML, in this repository.

The reference implementation supports the document and comes after both.

## What success looks like

1. A 2xx is sent only after the event is durably stored. Killing any one process at any point loses no acknowledged event.
2. The same event delivered again within 7 days has no second effect.
3. With every downstream consumer stopped, intake keeps accepting events; the backlog drains after recovery.
4. Unsigned, tampered or replayed-by-an-attacker requests are rejected before they are stored as events.
5. An event that keeps failing ends in a dead-letter store, visible and replayable, without blocking others.
6. A laptop load test reports measured throughput, and the extrapolation to 1 TB/day states its assumptions.

## Limits of the promise

- **"Never process twice" means one effect, not one attempt.** A worker can crash after acting but before recording it. The effect stays single only if it is committed together with the event ID, or the target accepts an idempotency key.
- **We can only protect events we accepted.** Stripe retries failed deliveries for up to three days, but GitHub does not retry automatically. If intake itself is down, some events never come back unless we ask for redelivery. Intake availability therefore matters as much as downstream safety.
- **Signed retries are legitimate.** Stripe signs each retry afresh, so replay protection and deduplication are separate checks.

## If we don't

Processing inside the request ties intake to the slowest consumer: an outage
becomes failed deliveries, then retries on top of normal traffic, then lost events.

## Out of scope

Sending webhooks, a user interface, multi-region operation, and running at the full 1 TB/day in a cloud.

## Open for brainstorm

- How long raw events are kept beyond the 7-day window (1 TB/day is 365 TB/year for one copy).
- Whether any consumer needs per-key ordering.
- What identifies an event for each provider, and what to do when a provider sends no ID.
- Behaviour when the durable store itself is unavailable.

## Sources

- [Stripe: webhooks](https://docs.stripe.com/webhooks)
- [GitHub: best practices](https://docs.github.com/en/webhooks/using-webhooks/best-practices-for-using-webhooks) and [failed deliveries](https://docs.github.com/en/webhooks/using-webhooks/handling-failed-webhook-deliveries)
- [Standard Webhooks spec](https://github.com/standard-webhooks/standard-webhooks)
