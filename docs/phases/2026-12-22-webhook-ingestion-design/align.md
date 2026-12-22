# Align — webhook-ingestion-design

_Entered 2026-12-22._

Every decision from the brainstorm has a home in prep, and each of the four
domain gates in the definition of done has at least one test (T1–T12).

## Patches found while checking

- **Fsync in the demo.** Redpanda's `dev-container` mode turns on write caching and bypasses fsync ([docs](https://docs.redpanda.com/streaming/26.1/reference/rpk/rpk-redpanda/rpk-redpanda-mode/)). That would void ADR 0005, so the demo sets its flags by hand and leaves fsync on.
- **Append time.** Expiry depends on when a record entered the log, so the topic uses `LogAppendTime`.
- **A signed event with no ID** gets a 400. Prep did not say.
- **Large bodies.** The demo refuses bodies over 900 KB with a 413, because it has no large-body storage.

Verdict: green light.
