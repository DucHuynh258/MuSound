import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import { LocalStorageProvider, S3StorageProvider, parseByteRange } from "./services/storage.js";

async function streamToBuffer(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

describe("parseByteRange", () => {
  it("returns null when no Range header is sent", () => {
    expect(parseByteRange(undefined, 100)).toBeNull();
  });

  it("parses explicit, open-ended, and suffix byte ranges", () => {
    expect(parseByteRange("bytes=0-9", 100)).toEqual({ start: 0, end: 9 });
    expect(parseByteRange("bytes=90-999", 100)).toEqual({ start: 90, end: 99 });
    expect(parseByteRange("bytes=25-", 100)).toEqual({ start: 25, end: 99 });
    expect(parseByteRange("bytes=-10", 100)).toEqual({ start: 90, end: 99 });
  });

  it("returns invalid for malformed or out-of-bounds ranges", () => {
    expect(parseByteRange("bytes=100-110", 100)).toBe("invalid");
    expect(parseByteRange("bytes=50-10", 100)).toBe("invalid");
    expect(parseByteRange("items=0-10", 100)).toBe("invalid");
    expect(parseByteRange("bytes=0-10,20-30", 100)).toBe("invalid");
    expect(parseByteRange("bytes=0-0", 0)).toBe("invalid");
  });
});

describe("LocalStorageProvider", () => {
  const tempDirs: string[] = [];

  function createTempStorage() {
    const dir = mkdtempSync(path.join(os.tmpdir(), "musound-storage-"));
    tempDirs.push(dir);
    return new LocalStorageProvider(dir);
  }

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it("stores, stats, streams full and byte-ranged content, returns null signed URL, and deletes", async () => {
    const storage = createTempStorage();
    const payload = Buffer.from("0123456789abcdefghijklmnopqrstuvwxyz", "utf8");

    await storage.putObject({
      key: "uploads/user-1/sample.mp3",
      body: payload,
      contentType: "audio/mpeg",
      contentLength: payload.length,
    });

    expect(await storage.exists("uploads/user-1/sample.mp3")).toBe(true);
    expect(await storage.getSignedReadUrl("uploads/user-1/sample.mp3")).toBeNull();

    const stat = await storage.statObject("uploads/user-1/sample.mp3");
    expect(stat?.size).toBe(payload.length);

    const full = await storage.openReadStream("uploads/user-1/sample.mp3");
    expect(full.isRange).toBe(false);
    expect((await streamToBuffer(full.stream)).toString("utf8")).toBe(payload.toString("utf8"));

    const partial = await storage.openReadStream("uploads/user-1/sample.mp3", {
      start: 10,
      end: 15,
    });
    expect(partial.isRange).toBe(true);
    expect(partial.contentLength).toBe(6);
    expect((await streamToBuffer(partial.stream)).toString("utf8")).toBe("abcdef");

    await storage.deleteObject("uploads/user-1/sample.mp3");
    expect(await storage.exists("uploads/user-1/sample.mp3")).toBe(false);
  });

  it("rejects path traversal keys", async () => {
    const storage = createTempStorage();
    await expect(
      storage.putObject({
        key: "../../etc/passwd",
        body: Buffer.from("bad"),
        contentType: "text/plain",
      })
    ).rejects.toThrow();
  });
});

describe("S3StorageProvider", () => {
  it("generates a 1-hour presigned GET URL locally without network calls", async () => {
    const s3 = new S3StorageProvider({
      endpoint: "https://s3.us-west-004.backblazeb2.com",
      region: "us-west-004",
      bucket: "musound-private",
      accessKeyId: "test-key-id",
      secretAccessKey: "test-secret-key",
    });

    const url = await s3.getSignedReadUrl("uploads/user-1/track.m4a", 3600);
    const parsed = new URL(url);

    expect(parsed.hostname).toBe("s3.us-west-004.backblazeb2.com");
    expect(parsed.pathname).toContain("/musound-private/uploads/user-1/track.m4a");
    expect(parsed.searchParams.get("X-Amz-Expires")).toBe("3600");
    expect(parsed.searchParams.get("X-Amz-Signature")).toBeTruthy();
  });

  it("caches default-TTL signed URLs and skips cache for custom TTLs", async () => {
    const s3 = new S3StorageProvider({
      endpoint: "https://s3.us-west-004.backblazeb2.com",
      region: "us-west-004",
      bucket: "musound-private",
      accessKeyId: "test-key-id",
      secretAccessKey: "test-secret-key",
    });

    const first = await s3.getSignedReadUrl("tracks/youtube/abc.m4a", 3600);
    const second = await s3.getSignedReadUrl("tracks/youtube/abc.m4a", 3600);
    expect(second).toBe(first);

    const customTtl = await s3.getSignedReadUrl("tracks/youtube/abc.m4a", 600);
    expect(customTtl).not.toBe(first);
    expect(new URL(customTtl).searchParams.get("X-Amz-Expires")).toBe("600");
  });

  it("generates verifiable HMAC-SHA256 CDN URLs when CDN config is provided", async () => {
    const secret = "super-secret-cdn-signing-key-1234";
    const s3 = new S3StorageProvider({
      endpoint: "https://s3.us-west-004.backblazeb2.com",
      region: "us-west-004",
      bucket: "musound-private",
      accessKeyId: "test-key-id",
      secretAccessKey: "test-secret-key",
      cdnBaseUrl: "https://cdn.musound.example.com/",
      cdnSigningSecret: secret,
    });

    const key = "tracks/youtube/dQw4w9WgXcQ.m4a";
    const url = await s3.getSignedReadUrl(key, 3600);
    const parsed = new URL(url);
    expect(parsed.origin).toBe("https://cdn.musound.example.com");
    expect(parsed.pathname).toBe(`/${key}`);

    const exp = parsed.searchParams.get("exp");
    const sig = parsed.searchParams.get("sig");
    expect(exp).toMatch(/^\d+$/);
    expect(sig).toBeTruthy();

    const expectedSig = createHmac("sha256", secret)
      .update(`${key}:${exp}`)
      .digest("base64url");
    expect(sig).toBe(expectedSig);

    // Default TTL returns the exact cached URL
    expect(await s3.getSignedReadUrl(key, 3600)).toBe(url);
  });
});
