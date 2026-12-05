import {
  CreateBucketCommand,
  DeleteObjectCommand,
  HeadBucketCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { TransientIngestionError } from '../domain/failures.js';
import {
  ObjectNotFoundError,
  type ObjectStorage,
  type SignedUrlOptions,
} from '../ports/index.js';

export interface S3StorageConfig {
  /** Leave empty for AWS; MinIO and other S3-compatible servers need it. */
  endpoint?: string;
  /**
   * Origin the BROWSER can reach, when it differs from `endpoint` (for example
   * `http://localhost:9000` vs `http://minio:9000` inside Docker). Only used to
   * sign download links.
   */
  publicEndpoint?: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
  /** Create the bucket at startup when missing (local development only). */
  autoCreateBucket: boolean;
}

/** Reads S3_* settings; a missing required one stops the process at startup. */
export function loadS3StorageConfig(env: NodeJS.ProcessEnv): S3StorageConfig {
  const need = (name: string): string => {
    const value = env[name]?.trim();
    if (!value) throw new Error(`${name} is not set (private file storage)`);
    return value;
  };
  const endpoint = env.S3_ENDPOINT?.trim();
  const publicEndpoint = env.S3_PUBLIC_ENDPOINT?.trim();
  return {
    ...(endpoint ? { endpoint } : {}),
    ...(publicEndpoint ? { publicEndpoint } : {}),
    region: env.S3_REGION?.trim() || 'us-east-1',
    bucket: need('S3_BUCKET'),
    accessKeyId: need('S3_ACCESS_KEY_ID'),
    secretAccessKey: need('S3_SECRET_ACCESS_KEY'),
    forcePathStyle:
      (env.S3_FORCE_PATH_STYLE ?? 'false').toLowerCase() === 'true',
    autoCreateBucket:
      (env.S3_AUTO_CREATE_BUCKET ?? 'false').toLowerCase() === 'true',
  };
}

const isNotFound = (error: unknown): boolean => {
  const e = error as { name?: string; $metadata?: { httpStatusCode?: number } };
  return e?.name === 'NoSuchKey' || e?.$metadata?.httpStatusCode === 404;
};

/**
 * Private S3-compatible storage (MinIO in development). Objects are only
 * reachable through short-lived signed links the API issues after checking the
 * owner; the bucket itself stays private.
 */
export class S3ObjectStorage implements ObjectStorage {
  private readonly client: S3Client;
  private readonly signer: S3Client;

  constructor(private readonly config: S3StorageConfig) {
    const credentials = {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    };
    const base = {
      region: config.region,
      credentials,
      forcePathStyle: config.forcePathStyle,
    };
    this.client = new S3Client({
      ...base,
      ...(config.endpoint ? { endpoint: config.endpoint } : {}),
    });
    const signingEndpoint = config.publicEndpoint ?? config.endpoint;
    this.signer = new S3Client({
      ...base,
      ...(signingEndpoint ? { endpoint: signingEndpoint } : {}),
    });
  }

  /** Creates the (private) bucket when it does not exist. Development aid. */
  async ensureBucket(): Promise<void> {
    try {
      await this.client.send(
        new HeadBucketCommand({ Bucket: this.config.bucket }),
      );
    } catch {
      await this.client.send(
        new CreateBucketCommand({ Bucket: this.config.bucket }),
      );
    }
  }

  async put(
    key: string,
    bytes: Uint8Array,
    contentType: string,
  ): Promise<void> {
    try {
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.config.bucket,
          Key: key,
          Body: bytes,
          ContentType: contentType,
          // Never served inline by the storage itself.
          ContentDisposition: 'attachment',
        }),
      );
    } catch (error) {
      throw new TransientIngestionError('storage put failed', { cause: error });
    }
  }

  async get(key: string): Promise<Uint8Array> {
    try {
      const result = await this.client.send(
        new GetObjectCommand({ Bucket: this.config.bucket, Key: key }),
      );
      if (!result.Body) throw new ObjectNotFoundError(key);
      return await result.Body.transformToByteArray();
    } catch (error) {
      if (error instanceof ObjectNotFoundError) throw error;
      if (isNotFound(error)) throw new ObjectNotFoundError(key);
      throw new TransientIngestionError('storage get failed', { cause: error });
    }
  }

  async delete(key: string): Promise<void> {
    try {
      await this.client.send(
        new DeleteObjectCommand({ Bucket: this.config.bucket, Key: key }),
      );
    } catch (error) {
      if (isNotFound(error)) return;
      throw new TransientIngestionError('storage delete failed', {
        cause: error,
      });
    }
  }

  async signedDownloadUrl(
    key: string,
    options: SignedUrlOptions,
  ): Promise<string> {
    const disposition = options.filename
      ? `attachment; filename*=UTF-8''${encodeURIComponent(options.filename)}`
      : 'attachment';
    try {
      return await getSignedUrl(
        this.signer,
        new GetObjectCommand({
          Bucket: this.config.bucket,
          Key: key,
          ResponseContentDisposition: disposition,
          ...(options.contentType
            ? { ResponseContentType: options.contentType }
            : {}),
        }),
        { expiresIn: options.expiresInSeconds },
      );
    } catch (error) {
      // Signing needs the credentials provider; an outage there is transient.
      throw new TransientIngestionError('storage sign failed', {
        cause: error,
      });
    }
  }
}

/** In-memory storage for tests and local experiments. */
export class MemoryObjectStorage implements ObjectStorage {
  readonly objects = new Map<
    string,
    { bytes: Uint8Array; contentType: string }
  >();
  /** Keys for which put/get/delete fail, to exercise transient errors. */
  failing: {
    get?: boolean;
    put?: boolean;
    delete?: boolean;
    sign?: boolean;
  } = {};

  constructor(private readonly now: () => Date = () => new Date()) {}

  put(key: string, bytes: Uint8Array, contentType: string): Promise<void> {
    if (this.failing.put) {
      return Promise.reject(new TransientIngestionError('storage put failed'));
    }
    this.objects.set(key, { bytes: new Uint8Array(bytes), contentType });
    return Promise.resolve();
  }

  get(key: string): Promise<Uint8Array> {
    if (this.failing.get) {
      return Promise.reject(new TransientIngestionError('storage get failed'));
    }
    const found = this.objects.get(key);
    return found
      ? Promise.resolve(new Uint8Array(found.bytes))
      : Promise.reject(new ObjectNotFoundError(key));
  }

  delete(key: string): Promise<void> {
    if (this.failing.delete) {
      return Promise.reject(
        new TransientIngestionError('storage delete failed'),
      );
    }
    this.objects.delete(key);
    return Promise.resolve();
  }

  signedDownloadUrl(key: string, options: SignedUrlOptions): Promise<string> {
    if (this.failing.sign) {
      return Promise.reject(new TransientIngestionError('storage sign failed'));
    }
    const expires =
      Math.floor(this.now().getTime() / 1000) + options.expiresInSeconds;
    return Promise.resolve(
      `https://storage.test/${key}?X-Amz-Expires=${options.expiresInSeconds}&expires=${expires}`,
    );
  }
}
