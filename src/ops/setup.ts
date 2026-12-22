import { config } from '../config.ts';
import { ObjectStore } from '../storage/objects.ts';
import { createInboxDays, createPool, migrate } from './database.ts';
import { createTopic } from './topic.ts';

const pool = createPool(config.databaseUrl);
await Promise.all([
  migrate(pool).then(() => createInboxDays(pool)),
  createTopic(config.brokers, config.topic),
  new ObjectStore(config.s3).createBucket(),
]);
await pool.end();
console.log('setup done');
