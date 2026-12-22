import { config } from '../config.ts';
import { createPool } from '../ops/database.ts';
import { Breaker } from './breaker.ts';
import { externalProcessor, httpCall } from './external.ts';
import { runUntilStopped } from './worker.ts';

const pool = createPool(config.databaseUrl);
const consumer = process.env.CONSUMER ?? 'external';
await runUntilStopped({
  brokers: config.brokers,
  topic: config.topic,
  consumer,
  pool,
  processor: externalProcessor(pool, consumer, httpCall(config.downstreamUrl), new Breaker()),
});
