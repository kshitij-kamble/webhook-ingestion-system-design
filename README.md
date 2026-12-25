# Webhook Ingestion System Design

A portfolio-grade system design for ingesting 1 TB of webhooks a day: ignore duplicate deliveries so no event takes effect twice, and keep every accepted event safe even when downstream services crash. A small reference implementation proves the key ideas on a laptop.

## Status

The [design document](docs/DESIGN.md) is complete, and the reference implementation runs
locally. Its correctness and failure tests pass; a first load test
has run on a laptop. See [the evidence](docs/DESIGN.md#11-evidence) and [the decision records](docs/adr/).

## Goals

- **No event loss:** store an event durably before acknowledging it.
- **Duplicate-safe:** a repeated delivery has the effect of a single one.
- **Signatures verified:** reject unsigned, tampered or replayed requests.
- **Failures are visible:** retry, then dead-letter, inspect and replay.

## Getting started

You need Node.js 24 or later and Docker. The local stack runs three Redpanda
brokers, PostgreSQL and SeaweedFS (S3-compatible storage).

```sh
npm install
npm run up       # start the stack
npm run setup    # create the topic, tables and bucket
npm run intake   # receive webhooks on port 8080
npm run worker   # in a second terminal: apply events
npm run load     # in a third: send signed test webhooks for 20 s
npm run down     # stop the stack, keep its data
```

The load generator uses all the CPU it can get, so close other heavy programs first.

| Check | Command |
|---|---|
| Unit tests | `npm test` |
| Integration tests (stack running) | `npm run test:integration` |
| Failure tests, which kill processes and containers | `npm run test:failure` |
| Failed events: list and replay | `npm run ops` |

## Project docs

- [Design document](docs/DESIGN.md)
- [AI chat history](https://kshitij-kamble.github.io/webhook-ingestion-system-design/chat-history.html)
- [Backlog](docs/backlog.md)
- [Acceptance criteria](docs/acceptance-criteria.md)
- [Definition of done](docs/definition-of-done.md)
- [Decisions (ADRs)](docs/adr/)
- [Rules](docs/rules/README.md)
- [State](docs/STATE.md) and [activity](docs/activity.md)

## License

[MIT](LICENSE)

Bootstrapped from [claude-project-starter](https://github.com/kshitij-kamble/claude-project-starter).
