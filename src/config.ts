const env = process.env;

export const config = {
  port: Number(env.PORT ?? 8080),
  brokers: env.BROKERS ?? '127.0.0.1:19092,127.0.0.1:29092,127.0.0.1:39092',
  topic: env.TOPIC ?? 'webhooks.events',
  databaseUrl: env.DATABASE_URL ?? 'postgres://demo:demo@127.0.0.1:5440/webhooks',
  s3: {
    endpoint: env.S3_ENDPOINT ?? 'http://127.0.0.1:8333',
    region: env.S3_REGION ?? 'us-east-1',
    accessKeyId: env.S3_ACCESS_KEY_ID ?? 'demo',
    secretAccessKey: env.S3_SECRET_ACCESS_KEY ?? 'demodemo',
    bucket: env.S3_BUCKET ?? 'webhooks',
  },
  sourcesFile: env.SOURCES_FILE ?? 'sources.demo.json',
  consumer: env.CONSUMER ?? 'ledger',
  downstreamUrl: env.DOWNSTREAM_URL ?? 'http://127.0.0.1:8090/',
};
