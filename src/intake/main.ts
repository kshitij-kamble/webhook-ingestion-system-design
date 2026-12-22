import { readFileSync } from 'node:fs';
import { config } from '../config.ts';
import { LogProducer } from '../log/producer.ts';
import { refeed } from '../spill/refeed.ts';
import { SpillStore } from '../spill/store.ts';
import { ObjectStore } from '../storage/objects.ts';
import { createIntake } from './server.ts';
import { DurableStore } from './store.ts';

const log = new LogProducer(config.brokers, config.topic);
const spill = new SpillStore(new ObjectStore(config.s3));
const store = new DurableStore(
  (e) => log.append(e),
  (e) => spill.append(e),
);
const server = createIntake(JSON.parse(readFileSync(config.sourcesFile, 'utf8')), store);

server.listen(config.port, () => console.log(`intake listening on ${config.port}`));

// Every instance may run this: two re-feeds of one object only create duplicates.
let refeeding = false;
const timer = setInterval(async () => {
  if (refeeding) return;
  refeeding = true;
  try {
    const n = await refeed(spill, (e) => log.append(e));
    if (n > 0) console.log(JSON.stringify({ msg: 're-fed spilled events', count: n }));
  } catch (error) {
    console.warn(JSON.stringify({ msg: 're-feed will retry', error: String(error) }));
  } finally {
    refeeding = false;
  }
}, 5_000);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    clearInterval(timer);
    server.close(async () => {
      await log.close();
      process.exit(0);
    });
    server.closeIdleConnections();
  });
}
