import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import type { config } from '../config.ts';

/** The few S3 operations we need, against any S3-compatible store. */
export class ObjectStore {
  #s3: S3Client;
  #bucket: string;

  constructor(s3: (typeof config)['s3']) {
    this.#bucket = s3.bucket;
    this.#s3 = new S3Client({
      endpoint: s3.endpoint,
      region: s3.region,
      credentials: { accessKeyId: s3.accessKeyId, secretAccessKey: s3.secretAccessKey },
      forcePathStyle: true,
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    });
  }

  async put(name: string, body: string | Buffer, timeoutMs: number): Promise<void> {
    await this.#s3.send(new PutObjectCommand({ Bucket: this.#bucket, Key: name, Body: body }), {
      abortSignal: AbortSignal.timeout(timeoutMs),
    });
  }

  async get(name: string): Promise<Buffer> {
    const object = await this.#s3.send(new GetObjectCommand({ Bucket: this.#bucket, Key: name }));
    return Buffer.from((await object.Body?.transformToByteArray()) ?? []);
  }

  /** Names in alphabetical order. One page only: at most 1,000. */
  async list(prefix: string, limit = 1_000): Promise<string[]> {
    const page = await this.#s3.send(
      new ListObjectsV2Command({ Bucket: this.#bucket, Prefix: prefix, MaxKeys: limit }),
    );
    return (page.Contents ?? []).map((o) => o.Key ?? '').filter(Boolean);
  }

  async remove(name: string): Promise<void> {
    await this.#s3.send(new DeleteObjectCommand({ Bucket: this.#bucket, Key: name }));
  }

  async createBucket(): Promise<void> {
    try {
      await this.#s3.send(new CreateBucketCommand({ Bucket: this.#bucket }));
    } catch (error) {
      if (!/BucketAlready/.test((error as Error).name)) throw error;
    }
  }
}
