# Implement — webhook-ingestion-design

_Entered 2026-12-22._

## Built

Intake, log producer and consumer, spill and re-feed, transactional worker,
external worker with circuit breaker, retry worker, dead-letter replay, archiver,
inbox expiry, operator commands (`npm run ops`), fake downstream, load generator,
local stack.

## Test status

All of T1–T12 pass. The T12 numbers and their limits are in DESIGN.md section 11. Its first run was cut off by a Windows crash (stop code 0x9F, a driver fault this laptop also had before the test); the second run completed.

| Test | Where | Last result, 2026-12-22 |
|---|---|---|
| T1 intake killed twice | `test/failure` | 8,982 accepted, 0 missing, 0 twice |
| T2 workers killed twice | `test/failure` and `test/integration` | 28,788 accepted, 0 missing, 0 twice |
| T6 PostgreSQL killed | `test/failure` | 58,564 accepted, only 202s, 0 missing, 0 twice |
| T7 two of three brokers killed | `test/failure` | 68,254 accepted, only 202s, 0 missing, 0 twice |
| T3, T4, T5, T8, T9, T11, archiver | `test/integration` | pass |
| T10, archiver memory limit | `test/unit` | pass |
| T12 load test | `src/demo/load.ts` | 121,087 accepted, 0 missing, 0 twice |
| Every `npm run` entry point started by hand | – | works, including replay of a dead event |

"Accepted" counts distinct events that got a 202. About 10% of requests were
deliberate repeats. Run time was shared with other tests, so these are not speeds. T12 ran alone.

## Found while building

- A database connection lost mid-transaction crashed the worker process through an unhandled `error` event. T2 caught it; fixed in `transaction()`.
- A worker waiting for PostgreSQL stopped polling the log. After 5 minutes (`max.poll.interval.ms`) it would have lost its partitions. It now pauses them and keeps polling. An outage that long has not been tested.
- A broker error during a rebalance ended the worker process. It now waits and tries again.
- The breaker needs 20 results, so the first few failures of an outage go to retry. T8 first claimed none would; the test and DESIGN.md now state the real behaviour.
- Two brokers restarted together swapped IP addresses in Docker, and the cluster never regained a majority. This belongs to the demo network, not the design. `compose.yaml` now gives brokers fixed addresses.
- The archiver could hold up to 3 GB in memory (64 MB for each of 48 partitions). It now has a total limit of 256 MB of event bodies; its process peaked at 817 MB while clearing a backlog.
- GitHub sends the event type only in the `X-GitHub-Event` header, and it was not stored. It now travels through the log, spill store, archive and retries, and is sent to outside services. The pipeline test covers the log and spill paths.
- An inbox row with its index takes about 125 bytes, not the 100 first estimated.
- Expiry compares positions with the end of the log instead of using append times. It is simpler and also covers idle partitions.

## Not built

Metrics and alerts, reconciliation job, replay from the archive.
