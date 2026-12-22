import { config } from '../config.ts';
import { ledgerEffect } from '../demo/ledger.ts';
import { createPool } from '../ops/database.ts';
import { transactionalProcessor } from './retry.ts';
import { runUntilStopped } from './worker.ts';

const pool = createPool(config.databaseUrl);
const { brokers, topic, consumer } = config;
const processor = transactionalProcessor(pool, consumer, ledgerEffect);
await runUntilStopped({ pool, brokers, topic, consumer, processor });
