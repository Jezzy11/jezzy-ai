import {
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";

export interface ObjectStorageConfig {
  bucket: string;
  endpoint: string;
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  forcePathStyle: boolean;
  prefix: string;
}

declare global {
  var __jezzyObjectStorageClient:
    | { fingerprint: string; client: S3Client }
    | undefined;
}

export class ObjectStorageConfigurationError extends Error {
  readonly status = 503;

  constructor(message: string) {
    super(message);
    this.name = "ObjectStorageConfigurationError";
  }
}

function normalizePrefix(raw: string | undefined): string {
  const cleaned = (raw ?? "").trim().replace(/^\/+|\/+$/g, "");
  return cleaned ? `${cleaned}/` : "";
}

export function isStrictProductionStorageRequired(): boolean {
  if (process.env.ALLOW_LOCAL_FILE_STORAGE === "true") {
    return false;
  }
  return (
    process.env.VERCEL === "1" ||
    Boolean(process.env.VERCEL_ENV?.trim()) ||
    process.env.NODE_ENV === "production"
  );
}

export function getObjectStorageConfig(): ObjectStorageConfig | null {
  const bucket = process.env.OBJECT_STORAGE_BUCKET?.trim();
  const endpoint = process.env.OBJECT_STORAGE_ENDPOINT?.trim();
  const accessKeyId = process.env.OBJECT_STORAGE_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.OBJECT_STORAGE_SECRET_ACCESS_KEY?.trim();

  const providedCount = [bucket, endpoint, accessKeyId, secretAccessKey].filter(
    Boolean
  ).length;

  if (providedCount > 0 && providedCount < 4) {
    throw new ObjectStorageConfigurationError(
      "Incomplete object storage configuration. Provide OBJECT_STORAGE_BUCKET, OBJECT_STORAGE_ENDPOINT, OBJECT_STORAGE_ACCESS_KEY_ID, and OBJECT_STORAGE_SECRET_ACCESS_KEY."
    );
  }

  if (providedCount === 0) {
    return null;
  }

  const region = process.env.OBJECT_STORAGE_REGION?.trim() || "auto";
  const forcePathStyle =
    process.env.OBJECT_STORAGE_FORCE_PATH_STYLE?.trim().toLowerCase() !== "false";
  const prefix = normalizePrefix(process.env.OBJECT_STORAGE_PREFIX);

  return {
    bucket: bucket!,
    endpoint: endpoint!,
    accessKeyId: accessKeyId!,
    secretAccessKey: secretAccessKey!,
    region,
    forcePathStyle,
    prefix,
  };
}

export function isObjectStorageConfigured(): boolean {
  return getObjectStorageConfig() !== null;
}

/**
 * Ensures production deployments never silently fall back to ephemeral /tmp storage.
 * Returns true when S3/R2 object storage should be used, or false only in local dev.
 */
export function shouldUseObjectStorage(): boolean {
  if (isObjectStorageConfigured()) {
    return true;
  }
  if (isStrictProductionStorageRequired()) {
    throw new ObjectStorageConfigurationError(
      "Persistent object storage (Cloudflare R2 / S3) is not configured for production. Temporary /tmp fallback is disabled in production."
    );
  }
  return false;
}

export function getObjectStorageStatus(): {
  configured: boolean;
  provider: string;
  region: string | null;
} {
  const cfg = getObjectStorageConfig();
  if (!cfg) {
    return {
      configured: false,
      provider: "local-tmp-fallback",
      region: null,
    };
  }
  return {
    configured: true,
    provider: cfg.endpoint.includes("r2.cloudflarestorage.com")
      ? "cloudflare-r2"
      : "s3-compatible",
    region: cfg.region,
  };
}

function getS3Client(): { client: S3Client; config: ObjectStorageConfig } | null {
  const config = getObjectStorageConfig();
  if (!config) return null;

  const fingerprint = `${config.endpoint}|${config.region}|${config.bucket}|${config.accessKeyId}|${config.forcePathStyle}`;
  if (globalThis.__jezzyObjectStorageClient?.fingerprint === fingerprint) {
    return {
      client: globalThis.__jezzyObjectStorageClient.client,
      config,
    };
  }

  const client = new S3Client({
    region: config.region,
    endpoint: config.endpoint,
    forcePathStyle: config.forcePathStyle,
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
    requestHandler: {
      requestTimeout: 25_000,
    },
  });

  globalThis.__jezzyObjectStorageClient = { fingerprint, client };
  return { client, config };
}

export function buildStorageObjectKey(...segments: string[]): string {
  const config = getObjectStorageConfig();
  const cleanSegments = segments
    .map((s) => s.replace(/^\/+|\/+$/g, "").replace(/\.\./g, "_"))
    .filter(Boolean);
  return `${config?.prefix ?? ""}${cleanSegments.join("/")}`;
}

export async function putObjectBuffer(
  key: string,
  body: Buffer,
  contentType = "application/octet-stream"
): Promise<void> {
  const handle = getS3Client();
  if (!handle) {
    throw new Error("Object storage is not configured.");
  }

  await handle.client.send(
    new PutObjectCommand({
      Bucket: handle.config.bucket,
      Key: key,
      Body: body,
      ContentType: contentType,
      ContentLength: body.length,
    })
  );
}

export async function getObjectBuffer(key: string): Promise<Buffer | null> {
  const handle = getS3Client();
  if (!handle) {
    return null;
  }

  try {
    const response = await handle.client.send(
      new GetObjectCommand({
        Bucket: handle.config.bucket,
        Key: key,
      })
    );
    if (!response.Body) return null;
    const bytes = await response.Body.transformToByteArray();
    return Buffer.from(bytes);
  } catch (error) {
    const errObj = error as { name?: string; $metadata?: { httpStatusCode?: number } };
    if (
      errObj?.name === "NoSuchKey" ||
      errObj?.name === "NotFound" ||
      errObj?.$metadata?.httpStatusCode === 404
    ) {
      return null;
    }
    throw error;
  }
}

export async function deleteObject(key: string): Promise<void> {
  const handle = getS3Client();
  if (!handle) return;

  await handle.client
    .send(
      new DeleteObjectCommand({
        Bucket: handle.config.bucket,
        Key: key,
      })
    )
    .catch((error) => {
      console.error(
        "[storage/object-storage] Failed to delete object:",
        error instanceof Error ? error.name : "UnknownError"
      );
    });
}

export async function deleteObjectsByPrefix(prefix: string): Promise<void> {
  const handle = getS3Client();
  if (!handle) return;

  try {
    let continuationToken: string | undefined;
    do {
      const list = await handle.client.send(
        new ListObjectsV2Command({
          Bucket: handle.config.bucket,
          Prefix: prefix,
          ContinuationToken: continuationToken,
        })
      );

      const keys =
        list.Contents?.map((item) => item.Key).filter((k): k is string => Boolean(k)) ??
        [];
      if (keys.length > 0) {
        await handle.client.send(
          new DeleteObjectsCommand({
            Bucket: handle.config.bucket,
            Delete: {
              Objects: keys.map((Key) => ({ Key })),
              Quiet: true,
            },
          })
        );
      }

      continuationToken = list.IsTruncated ? list.NextContinuationToken : undefined;
    } while (continuationToken);
  } catch (error) {
    console.error(
      "[storage/object-storage] Failed to delete objects by prefix:",
      error instanceof Error ? error.name : "UnknownError"
    );
  }
}
