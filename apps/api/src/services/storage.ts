import { createHmac } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { LRUCache } from "lru-cache";
import type { Env } from "../lib/env.js";

export const DEFAULT_SIGNED_URL_EXPIRES_SEC = 3600;
const SIGNED_URL_CACHE_MAX_ITEMS = 1000;
const SIGNED_URL_CACHE_TTL_MS = 10 * 60 * 1000;

export interface PutObjectInput {
  key: string;
  body: Buffer | Readable;
  contentType: string;
  contentLength?: number;
}

export interface StoredObjectStat {
  size: number;
  contentType?: string;
}

export interface StorageStreamResult {
  stream: Readable;
  contentLength: number;
  totalSize: number;
  start: number;
  end: number;
  isRange: boolean;
  contentType?: string;
}

export interface StorageProvider {
  readonly mode: "local" | "s3";
  putObject(input: PutObjectInput): Promise<void>;
  exists(key: string): Promise<boolean>;
  deleteObject(key: string): Promise<void>;
  getSignedReadUrl(key: string, expiresInSeconds?: number): Promise<string | null>;
  statObject(key: string): Promise<StoredObjectStat | null>;
  openReadStream(
    key: string,
    range?: { start: number; end?: number }
  ): Promise<StorageStreamResult>;
}

export interface ByteRange {
  start: number;
  end: number;
}

/**
 * Parses a single HTTP Range header ("bytes=start-end", "bytes=start-", or "bytes=-suffix").
 * Returns null if no Range header is present, or "invalid" for malformed/unsatisfiable ranges.
 */
export function parseByteRange(
  rangeHeader: string | undefined,
  totalSize: number
): ByteRange | "invalid" | null {
  if (!rangeHeader) {
    return null;
  }

  const trimmed = rangeHeader.trim();
  if (!trimmed.toLowerCase().startsWith("bytes=")) {
    return "invalid";
  }

  const spec = trimmed.slice(6).trim();
  if (!spec || spec.includes(",")) {
    return "invalid";
  }

  const dashIndex = spec.indexOf("-");
  if (dashIndex === -1) {
    return "invalid";
  }

  if (totalSize <= 0) {
    return "invalid";
  }

  const rawStart = spec.slice(0, dashIndex).trim();
  const rawEnd = spec.slice(dashIndex + 1).trim();

  if (rawStart === "") {
    if (!/^\d+$/.test(rawEnd)) {
      return "invalid";
    }
    const suffixLength = Number(rawEnd);
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) {
      return "invalid";
    }
    const start = Math.max(totalSize - suffixLength, 0);
    return { start, end: totalSize - 1 };
  }

  if (!/^\d+$/.test(rawStart)) {
    return "invalid";
  }
  const start = Number(rawStart);
  if (!Number.isSafeInteger(start) || start < 0 || start >= totalSize) {
    return "invalid";
  }

  if (rawEnd === "") {
    return { start, end: totalSize - 1 };
  }

  if (!/^\d+$/.test(rawEnd)) {
    return "invalid";
  }
  const requestedEnd = Number(rawEnd);
  if (!Number.isSafeInteger(requestedEnd) || requestedEnd < start) {
    return "invalid";
  }

  return {
    start,
    end: Math.min(requestedEnd, totalSize - 1),
  };
}

function isEnoent(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: unknown }).code === "ENOENT"
  );
}

function isS3NotFound(error: unknown): boolean {
  if (typeof error !== "object" || error === null) {
    return false;
  }
  const err = error as { name?: unknown; $metadata?: { httpStatusCode?: number } };
  return err.name === "NotFound" || err.name === "NoSuchKey" || err.$metadata?.httpStatusCode === 404;
}

export class LocalStorageProvider implements StorageProvider {
  readonly mode = "local" as const;
  private readonly baseDir: string;

  constructor(baseDir: string) {
    this.baseDir = path.resolve(baseDir);
  }

  private resolveKeyPath(key: string): string {
    const normalized = key.replace(/\\/g, "/").replace(/^\/+/, "");
    if (!normalized || normalized.includes("\0")) {
      throw new Error("Invalid storage key");
    }
    const resolved = path.resolve(this.baseDir, normalized);
    const relative = path.relative(this.baseDir, resolved);
    if (relative.startsWith("..") || path.isAbsolute(relative) || relative === "") {
      throw new Error("Storage key escapes base directory");
    }
    return resolved;
  }

  async putObject(input: PutObjectInput): Promise<void> {
    const targetPath = this.resolveKeyPath(input.key);
    await fsp.mkdir(path.dirname(targetPath), { recursive: true });
    if (Buffer.isBuffer(input.body)) {
      await fsp.writeFile(targetPath, input.body);
      return;
    }
    const writeStream = fs.createWriteStream(targetPath);
    await pipeline(input.body, writeStream);
  }

  async exists(key: string): Promise<boolean> {
    const stat = await this.statObject(key);
    return stat !== null;
  }

  async deleteObject(key: string): Promise<void> {
    const targetPath = this.resolveKeyPath(key);
    await fsp.rm(targetPath, { force: true });
  }

  async getSignedReadUrl(_key: string, _expiresInSeconds?: number): Promise<string | null> {
    return null;
  }

  async statObject(key: string): Promise<StoredObjectStat | null> {
    const targetPath = this.resolveKeyPath(key);
    try {
      const stat = await fsp.stat(targetPath);
      if (!stat.isFile()) {
        return null;
      }
      return { size: stat.size };
    } catch (error) {
      if (isEnoent(error)) {
        return null;
      }
      throw error;
    }
  }

  async openReadStream(
    key: string,
    range?: { start: number; end?: number }
  ): Promise<StorageStreamResult> {
    const targetPath = this.resolveKeyPath(key);
    const stat = await fsp.stat(targetPath);
    const totalSize = stat.size;
    const isRange = range !== undefined;

    if (totalSize === 0) {
      return {
        stream: Readable.from(Buffer.alloc(0)),
        contentLength: 0,
        totalSize: 0,
        start: 0,
        end: 0,
        isRange,
      };
    }

    const start = range ? range.start : 0;
    const end = range ? Math.min(range.end ?? totalSize - 1, totalSize - 1) : totalSize - 1;
    const stream = fs.createReadStream(targetPath, { start, end });

    return {
      stream,
      contentLength: end - start + 1,
      totalSize,
      start,
      end,
      isRange,
    };
  }
}

export interface S3StorageConfig {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  cdnBaseUrl?: string;
  cdnSigningSecret?: string;
}

export class S3StorageProvider implements StorageProvider {
  readonly mode = "s3" as const;
  private readonly client: S3Client;
  private readonly bucket: string;
  private readonly cdnBaseUrl: string | null;
  private readonly cdnSigningSecret: string | null;
  private readonly signedUrlCache = new LRUCache<string, string>({
    max: SIGNED_URL_CACHE_MAX_ITEMS,
    ttl: SIGNED_URL_CACHE_TTL_MS,
  });

  constructor(config: S3StorageConfig) {
    this.bucket = config.bucket;
    this.cdnBaseUrl = config.cdnBaseUrl?.trim()
      ? config.cdnBaseUrl.trim().replace(/\/+$/, "")
      : null;
    this.cdnSigningSecret = config.cdnSigningSecret?.trim() || null;
    this.client = new S3Client({
      endpoint: config.endpoint,
      region: config.region,
      credentials: {
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
      },
      forcePathStyle: true,
    });
  }

  async putObject(input: PutObjectInput): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: input.key,
        Body: input.body,
        ContentType: input.contentType,
        ContentLength: input.contentLength,
      })
    );
    this.signedUrlCache.delete(input.key);
  }

  async exists(key: string): Promise<boolean> {
    const stat = await this.statObject(key);
    return stat !== null;
  }

  async deleteObject(key: string): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({
        Bucket: this.bucket,
        Key: key,
      })
    );
    this.signedUrlCache.delete(key);
  }

  private signCdnReadUrl(key: string, expiresInSeconds: number): string {
    const normalizedKey = key.replace(/\\/g, "/").replace(/^\/+/, "");
    const exp = Math.floor(Date.now() / 1000) + expiresInSeconds;
    const sig = createHmac("sha256", this.cdnSigningSecret!)
      .update(`${normalizedKey}:${exp}`)
      .digest("base64url");
    const encodedKey = normalizedKey.split("/").map(encodeURIComponent).join("/");
    return `${this.cdnBaseUrl}/${encodedKey}?exp=${exp}&sig=${sig}`;
  }

  async getSignedReadUrl(
    key: string,
    expiresInSeconds = DEFAULT_SIGNED_URL_EXPIRES_SEC
  ): Promise<string> {
    const canCache = expiresInSeconds === DEFAULT_SIGNED_URL_EXPIRES_SEC;
    if (canCache) {
      const cached = this.signedUrlCache.get(key);
      if (cached) {
        return cached;
      }
    }

    const url =
      this.cdnBaseUrl && this.cdnSigningSecret
        ? this.signCdnReadUrl(key, expiresInSeconds)
        : await getSignedUrl(
            this.client,
            new GetObjectCommand({
              Bucket: this.bucket,
              Key: key,
            }),
            { expiresIn: expiresInSeconds }
          );

    if (canCache) {
      this.signedUrlCache.set(key, url);
    }
    return url;
  }

  async statObject(key: string): Promise<StoredObjectStat | null> {
    try {
      const head = await this.client.send(
        new HeadObjectCommand({
          Bucket: this.bucket,
          Key: key,
        })
      );
      return {
        size: head.ContentLength ?? 0,
        contentType: head.ContentType,
      };
    } catch (error) {
      if (isS3NotFound(error)) {
        return null;
      }
      throw error;
    }
  }

  async openReadStream(
    key: string,
    range?: { start: number; end?: number }
  ): Promise<StorageStreamResult> {
    const rangeHeader =
      range !== undefined
        ? `bytes=${range.start}-${range.end !== undefined ? range.end : ""}`
        : undefined;

    const response = await this.client.send(
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Range: rangeHeader,
      })
    );

    if (!response.Body || !(response.Body instanceof Readable)) {
      throw new Error("S3 response body is not a readable stream");
    }

    const contentLength = response.ContentLength ?? 0;
    const totalSize = contentLength;
    const start = range?.start ?? 0;
    const end = range?.end ?? Math.max(totalSize - 1, 0);

    return {
      stream: response.Body,
      contentLength,
      totalSize,
      start,
      end,
      isRange: range !== undefined,
      contentType: response.ContentType,
    };
  }
}

export function createStorageProvider(env: Env): StorageProvider {
  if (env.STORAGE_PROVIDER === "s3") {
    return new S3StorageProvider({
      endpoint: env.S3_ENDPOINT!,
      region: env.S3_REGION!,
      bucket: env.S3_BUCKET!,
      accessKeyId: env.S3_ACCESS_KEY_ID!,
      secretAccessKey: env.S3_SECRET_ACCESS_KEY!,
      cdnBaseUrl: env.CDN_BASE_URL,
      cdnSigningSecret: env.CDN_SIGNING_SECRET,
    });
  }
  return new LocalStorageProvider(env.LOCAL_STORAGE_DIR);
}
