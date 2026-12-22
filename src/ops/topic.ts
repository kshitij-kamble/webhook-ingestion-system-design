import kafka from '@confluentinc/kafka-javascript';
import { PARTITIONS } from '../event.ts';

export async function createTopic(brokers: string, topic: string): Promise<void> {
  const admin = kafka.AdminClient.create({ 'bootstrap.servers': brokers });
  try {
    await new Promise<void>((resolve, reject) => {
      admin.createTopic(
        {
          topic,
          num_partitions: PARTITIONS,
          replication_factor: 3,
          config: {
            'retention.ms': String(72 * 3_600_000),
            'message.timestamp.type': 'LogAppendTime',
            'write.caching': 'false',
          } as never,
        },
        15_000,
        (error) =>
          error && error.code !== kafka.CODES.ERRORS.ERR_TOPIC_ALREADY_EXISTS
            ? reject(error)
            : resolve(),
      );
    });
  } finally {
    admin.disconnect();
  }
}

export async function deleteTopic(brokers: string, topic: string): Promise<void> {
  const admin = kafka.AdminClient.create({ 'bootstrap.servers': brokers });
  try {
    await new Promise<void>((resolve, reject) => {
      admin.deleteTopic(topic, 15_000, (error) => (error ? reject(error) : resolve()));
    });
  } finally {
    admin.disconnect();
  }
}

/** The next offset of every partition that has held a record. */
export async function logEnds(brokers: string, topic: string): Promise<Map<number, number>> {
  const client = new kafka.KafkaConsumer({ 'bootstrap.servers': brokers, 'group.id': 'ops' }, {});
  await new Promise<void>((resolve, reject) => {
    client.connect({ timeout: 10_000 }, (e) => (e ? reject(e) : resolve()));
  });
  try {
    const ends = await Promise.all(
      Array.from(
        { length: PARTITIONS },
        (_, partition) =>
          new Promise<[number, number]>((resolve, reject) => {
            client.queryWatermarkOffsets(topic, partition, 5_000, (e, o) =>
              e ? reject(e) : resolve([partition, o.highOffset]),
            );
          }),
      ),
    );
    return new Map(ends.filter(([, end]) => end > 0));
  } finally {
    await new Promise<void>((resolve) => client.disconnect(() => resolve()));
  }
}
