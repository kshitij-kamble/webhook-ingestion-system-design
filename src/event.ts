import { createHash } from 'node:crypto';

/** Fixed: changing it moves keys between partitions and needs a full drain (ADR 0006). */
export const PARTITIONS = 48;

export interface EventMeta {
  source: string;
  provider: string;
  eventId: string;
  /** Set only when the provider sends the type outside the body, as GitHub does. Else ''. */
  eventType: string;
  /** When intake received it, in ms since the epoch. A re-fed event keeps its original time. */
  receivedAt: number;
  contentType: string;
}

export interface WebhookEvent extends EventMeta {
  key: Buffer;
  body: Buffer;
}

/** 16 bytes identifying one event of one source. Every copy of an event gets the same key. */
export function eventKey(source: string, eventId: string): Buffer {
  return createHash('sha256').update(source).update('\0').update(eventId).digest().subarray(0, 16);
}

export function partitionFor(key: Buffer): number {
  return key.readUInt32BE(0) % PARTITIONS;
}

export function metaOf(e: EventMeta): EventMeta {
  const { source, provider, eventId, eventType, receivedAt, contentType } = e;
  return { source, provider, eventId, eventType, receivedAt, contentType };
}

/** One event as a line of JSON, for object storage. */
export const toLine = (e: WebhookEvent): string =>
  JSON.stringify({ ...metaOf(e), body: e.body.toString('base64') });

export function fromLine(line: string): WebhookEvent {
  const e = JSON.parse(line);
  return { ...metaOf(e), key: eventKey(e.source, e.eventId), body: Buffer.from(e.body, 'base64') };
}
