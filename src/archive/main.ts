import { config } from '../config.ts';
import { createPool } from '../ops/database.ts';
import { ObjectStore } from '../storage/objects.ts';
import { runUntilStopped } from '../worker/worker.ts';
import { archiveProcessor } from './archiver.ts';

const pool = createPool(config.databaseUrl);
const { brokers, topic } = config;
const consumer = 'archive';
const processor = archiveProcessor(pool, consumer, topic, new ObjectStore(config.s3));
await runUntilStopped({ pool, brokers, topic, consumer, processor });
