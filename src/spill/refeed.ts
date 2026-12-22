import type { Append } from '../intake/store.ts';
import type { SpillStore } from './store.ts';

/**
 * Appends spilled events to the log, oldest first. An object is deleted only after
 * the log has confirmed all its events, so a crash repeats events but loses none.
 */
export async function refeed(spill: SpillStore, append: Append): Promise<number> {
  let count = 0;
  for (const name of await spill.list()) {
    const events = await spill.read(name);
    await Promise.all(events.map(append));
    await spill.remove(name);
    count += events.length;
  }
  return count;
}
