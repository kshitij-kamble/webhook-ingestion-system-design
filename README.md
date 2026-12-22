# Webhook Ingestion System Design

A portfolio-grade system design for ingesting 1 TB of webhooks a day: ignore duplicate deliveries so no event takes effect twice, and keep every accepted event safe even when downstream services crash. A small reference implementation proves the key ideas on a laptop.

## Status

Design in progress ([arc](docs/phases/2026-12-22-webhook-ingestion-design/index.md)); no code yet. See [the current state](docs/STATE.md) and
[the decision records](docs/adr/).

## Goals

- **No event loss:** store an event durably before acknowledging it.
- **Duplicate-safe:** a repeated delivery has the effect of a single one.
- **Signatures verified:** reject unsigned, tampered or replayed requests.
- **Failures are visible:** retry, then dead-letter, inspect and replay.

## Getting started

The reference implementation will use TypeScript on Node.js. Setup steps will be
added once the rest of the stack is chosen.

## Project docs

- [Backlog](docs/backlog.md)
- [Acceptance criteria](docs/acceptance-criteria.md)
- [Definition of done](docs/definition-of-done.md)
- [Decisions (ADRs)](docs/adr/)
- [Rules](docs/rules/README.md)
- [State](docs/STATE.md) and [activity](docs/activity.md)

## License

[MIT](LICENSE)

Bootstrapped from [claude-project-starter](https://github.com/kshitij-kamble/claude-project-starter).
