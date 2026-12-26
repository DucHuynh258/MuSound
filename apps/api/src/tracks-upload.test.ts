import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import {
  MAX_UPLOAD_SIZE_BYTES,
  apiErrorSchema,
  trackListResponseSchema,
  uploadTrackResponseSchema,
} from "@musound/shared";
import { inArray } from "drizzle-orm";
import request from "supertest";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { db, pool } from "./db/index.js";
import { tracks, users } from "./db/schema.js";
import type {
  PutObjectInput,
  StorageProvider,
  StorageStreamResult,
  StoredObjectStat,
} from "./services/storage.js";

class InMemoryStorageProvider implements StorageProvider {
  readonly mode: "local" | "s3";
  readonly objects = new Map<string, { data: Buffer; contentType: string }>();
  private readonly signedUrlPrefix?: string;

  constructor(options?: { mode?: "local" | "s3"; signedUrlPrefix?: string }) {
    this.mode = options?.mode ?? "local";
    this.signedUrlPrefix = options?.signedUrlPrefix;
  }

  async putObject(input: PutObjectInput): Promise<void> {
    let data: Buffer;
    if (Buffer.isBuffer(input.body)) {
      data = Buffer.from(input.body);
    } else {
      const chunks: Buffer[] = [];
      for await (const chunk of input.body) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      data = Buffer.concat(chunks);
    }
    this.objects.set(input.key, { data, contentType: input.contentType });
  }

  async exists(key: string): Promise<boolean> {
    return this.objects.has(key);
  }

  async deleteObject(key: string): Promise<void> {
    this.objects.delete(key);
  }

  async getSignedReadUrl(key: string, expiresInSeconds = 3600): Promise<string | null> {
    if (this.mode === "s3" && this.signedUrlPrefix) {
      return `${this.signedUrlPrefix}/${encodeURIComponent(key)}?X-Amz-Expires=${expiresInSeconds}`;
    }
    return null;
  }

  async statObject(key: string): Promise<StoredObjectStat | null> {
    const obj = this.objects.get(key);
    if (!obj) {
      return null;
    }
    return { size: obj.data.length, contentType: obj.contentType };
  }

  async openReadStream(
    key: string,
    range?: { start: number; end?: number }
  ): Promise<StorageStreamResult> {
    const obj = this.objects.get(key);
    if (!obj) {
      throw new Error(`Object not found: ${key}`);
    }
    const totalSize = obj.data.length;
    const isRange = range !== undefined;
    const start = range ? range.start : 0;
    const end = range ? Math.min(range.end ?? totalSize - 1, totalSize - 1) : Math.max(totalSize - 1, 0);
    const slice = totalSize === 0 ? Buffer.alloc(0) : obj.data.subarray(start, end + 1);
    return {
      stream: Readable.from(slice),
      contentLength: slice.length,
      totalSize,
      start,
      end,
      isRange,
      contentType: obj.contentType,
    };
  }
}

describe("Tracks Upload & Stream HTTP seam (/api/tracks/*)", () => {
  const createdEmails: string[] = [];
  const createdTrackIds: string[] = [];

  async function registerAuthenticatedAgent(app: ReturnType<typeof createApp>, label = "user") {
    const email = `tracks-test-${label}-${randomUUID()}@example.com`;
    createdEmails.push(email);
    const agent = request.agent(app);
    const res = await agent.post("/api/auth/register").send({
      email,
      password: "secret-password",
      displayName: `Người nghe ${label}`,
    });
    expect(res.status).toBe(201);
    return { agent, userId: res.body.user.id as string };
  }

  afterEach(async () => {
    if (db && createdTrackIds.length > 0) {
      await db.delete(tracks).where(inArray(tracks.id, createdTrackIds));
      createdTrackIds.length = 0;
    }
    if (db && createdEmails.length > 0) {
      await db.delete(users).where(inArray(users.email, createdEmails));
      createdEmails.length = 0;
    }
  });

  afterAll(async () => {
    if (pool) {
      await pool.end();
    }
  });

  it("requires authentication on upload, list, and stream endpoints", async () => {
    const fakeStorage = new InMemoryStorageProvider();
    const app = createApp({ storageProvider: fakeStorage });

    const uploadRes = await request(app)
      .post("/api/tracks/upload")
      .attach("file", Buffer.from("fake-mp3"), "song.mp3");
    expect(uploadRes.status).toBe(401);

    const listRes = await request(app).get("/api/tracks");
    expect(listRes.status).toBe(401);

    const streamRes = await request(app).get(`/api/tracks/${randomUUID()}/stream`);
    expect(streamRes.status).toBe(401);
  });

  it("POST /api/tracks/upload saves valid audio file via StorageProvider, inserts track row, and returns 201", async () => {
    const fakeStorage = new InMemoryStorageProvider();
    const app = createApp({ storageProvider: fakeStorage });
    const { agent } = await registerAuthenticatedAgent(app, "uploader");

    const audioBytes = Buffer.from("ID3-MOCK-MP3-PAYLOAD-0123456789ABCDEF", "utf8");
    const res = await agent
      .post("/api/tracks/upload")
      .field("title", "Chiều Hôm Ấy")
      .field("artist", "JayKii")
      .field("durationSec", "245")
      .attach("file", audioBytes, { filename: "chieu-hom-ay.mp3", contentType: "audio/mpeg" });

    expect(res.status).toBe(201);
    const parsed = uploadTrackResponseSchema.parse(res.body);
    createdTrackIds.push(parsed.track.id);

    expect(parsed.track.sourceType).toBe("upload");
    expect(parsed.track.sourceId).toBeNull();
    expect(parsed.track.title).toBe("Chiều Hôm Ấy");
    expect(parsed.track.artist).toBe("JayKii");
    expect(parsed.track.durationSec).toBe(245);
    expect(parsed.track.cacheStatus).toBe("cached");
    expect(parsed.track.isCached).toBe(true);
    expect(parsed.track.fileSizeBytes).toBe(audioBytes.length);
    expect(fakeStorage.objects.size).toBe(1);

    const [storedObj] = Array.from(fakeStorage.objects.values());
    expect(storedObj?.data.equals(audioBytes)).toBe(true);
  });

  it("POST /api/tracks/upload derives default title and artist when omitted and supports .m4a, .flac, .wav", async () => {
    const fakeStorage = new InMemoryStorageProvider();
    const app = createApp({ storageProvider: fakeStorage });
    const { agent } = await registerAuthenticatedAgent(app, "formats");

    for (const filename of ["track-one.m4a", "lossless.flac", "studio.wav"]) {
      const res = await agent
        .post("/api/tracks/upload")
        .attach("file", Buffer.from(`bytes-${filename}`), filename);
      expect(res.status).toBe(201);
      const parsed = uploadTrackResponseSchema.parse(res.body);
      createdTrackIds.push(parsed.track.id);
      expect(parsed.track.title).toBe(filename.replace(/\.[^.]+$/, ""));
      expect(parsed.track.artist.length).toBeGreaterThan(0);
    }

    expect(fakeStorage.objects.size).toBe(3);
  });

  it("POST /api/tracks/upload rejects invalid formats with 400 and >50MB files with 413", async () => {
    const fakeStorage = new InMemoryStorageProvider();
    const app = createApp({ storageProvider: fakeStorage });
    const { agent } = await registerAuthenticatedAgent(app, "validation");

    const badFormat = await agent
      .post("/api/tracks/upload")
      .attach("file", Buffer.from("not audio"), { filename: "script.exe", contentType: "application/octet-stream" });

    expect(badFormat.status).toBe(400);
    const badFormatErr = apiErrorSchema.parse(badFormat.body);
    expect(badFormatErr.error).toContain(".mp3");
    expect(fakeStorage.objects.size).toBe(0);

    const oversized = Buffer.alloc(MAX_UPLOAD_SIZE_BYTES + 1024, 0x61);
    const tooLarge = await agent
      .post("/api/tracks/upload")
      .attach("file", oversized, { filename: "huge.mp3", contentType: "audio/mpeg" });

    expect(tooLarge.status).toBe(413);
    const tooLargeErr = apiErrorSchema.parse(tooLarge.body);
    expect(tooLargeErr.error).toContain("50 MB");
    expect(fakeStorage.objects.size).toBe(0);
  });

  it("GET /api/tracks isolates personal uploads per user while sharing cached YouTube tracks", async () => {
    const fakeStorage = new InMemoryStorageProvider();
    const app = createApp({ storageProvider: fakeStorage });
    const { agent: alice } = await registerAuthenticatedAgent(app, "alice");
    const { agent: bob } = await registerAuthenticatedAgent(app, "bob");

    const aliceUpload = await alice
      .post("/api/tracks/upload")
      .field("title", "Bài riêng của Alice")
      .attach("file", Buffer.from("alice-audio"), "alice.mp3");
    expect(aliceUpload.status).toBe(201);
    const aliceTrackId = aliceUpload.body.track.id as string;
    createdTrackIds.push(aliceTrackId);

    const bobUpload = await bob
      .post("/api/tracks/upload")
      .field("title", "Bài riêng của Bob")
      .attach("file", Buffer.from("bob-audio"), "bob.mp3");
    expect(bobUpload.status).toBe(201);
    const bobTrackId = bobUpload.body.track.id as string;
    createdTrackIds.push(bobTrackId);

    // Seed a shared cached YouTube track directly for visibility verification
    const ytSourceId = `yt-${randomUUID()}`;
    const [sharedYt] = await db!
      .insert(tracks)
      .values({
        sourceType: "youtube",
        sourceId: ytSourceId,
        title: "Shared Cached Track",
        artist: "Artist",
        durationSec: 180,
        storageKey: `youtube/${ytSourceId}.m4a`,
        mimeType: "audio/mp4",
        cacheStatus: "cached",
      })
      .returning();
    createdTrackIds.push(sharedYt!.id);

    const aliceListRes = await alice.get("/api/tracks");
    expect(aliceListRes.status).toBe(200);
    const aliceList = trackListResponseSchema.parse(aliceListRes.body);
    const aliceIds = aliceList.tracks.map((t) => t.id);

    expect(aliceIds).toContain(aliceTrackId);
    expect(aliceIds).toContain(sharedYt!.id);
    expect(aliceIds).not.toContain(bobTrackId);

    const aliceUploadsOnlyRes = await alice.get("/api/tracks?sourceType=upload");
    expect(aliceUploadsOnlyRes.status).toBe(200);
    const aliceUploadsOnly = trackListResponseSchema.parse(aliceUploadsOnlyRes.body);
    const aliceUploadIds = aliceUploadsOnly.tracks.map((t) => t.id);

    expect(aliceUploadIds).toContain(aliceTrackId);
    expect(aliceUploadIds).not.toContain(sharedYt!.id);
    expect(aliceUploadIds).not.toContain(bobTrackId);
  });

  it("GET /api/tracks/:id/stream enforces ownership, serves full & HTTP Range bytes in local mode", async () => {
    const fakeStorage = new InMemoryStorageProvider({ mode: "local" });
    const app = createApp({ storageProvider: fakeStorage });
    const { agent: owner } = await registerAuthenticatedAgent(app, "owner");
    const { agent: stranger } = await registerAuthenticatedAgent(app, "stranger");

    const payload = Buffer.from("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ", "utf8");
    const uploadRes = await owner
      .post("/api/tracks/upload")
      .attach("file", payload, { filename: "range-test.mp3", contentType: "audio/mpeg" });
    expect(uploadRes.status).toBe(201);
    const trackId = uploadRes.body.track.id as string;
    createdTrackIds.push(trackId);

    const forbidden = await stranger.get(`/api/tracks/${trackId}/stream`);
    expect(forbidden.status).toBe(403);

    const full = await owner.get(`/api/tracks/${trackId}/stream`);
    expect(full.status).toBe(200);
    expect(full.headers["accept-ranges"]).toBe("bytes");
    expect(full.headers["content-type"]).toContain("audio/mpeg");
    expect(Buffer.from(full.body).toString("utf8")).toBe(payload.toString("utf8"));

    const partial = await owner
      .get(`/api/tracks/${trackId}/stream`)
      .set("Range", "bytes=10-15");
    expect(partial.status).toBe(206);
    expect(partial.headers["accept-ranges"]).toBe("bytes");
    expect(partial.headers["content-range"]).toBe(`bytes 10-15/${payload.length}`);
    expect(partial.headers["content-length"]).toBe("6");
    expect(Buffer.from(partial.body).toString("utf8")).toBe("ABCDEF");

    const invalidRange = await owner
      .get(`/api/tracks/${trackId}/stream`)
      .set("Range", "bytes=999-1000");
    expect(invalidRange.status).toBe(416);
    expect(invalidRange.headers["content-range"]).toBe(`bytes */${payload.length}`);
  });

  it("GET /api/tracks/:id/stream returns 302 Redirect to presigned URL when StorageProvider returns a signed URL (S3 mode)", async () => {
    const fakeS3Storage = new InMemoryStorageProvider({
      mode: "s3",
      signedUrlPrefix: "https://s3.us-west-004.backblazeb2.com/musound-private",
    });
    const app = createApp({ storageProvider: fakeS3Storage });
    const { agent } = await registerAuthenticatedAgent(app, "s3user");

    const uploadRes = await agent
      .post("/api/tracks/upload")
      .attach("file", Buffer.from("s3-audio-bytes"), { filename: "cloud.m4a", contentType: "audio/mp4" });
    expect(uploadRes.status).toBe(201);
    const trackId = uploadRes.body.track.id as string;
    createdTrackIds.push(trackId);

    const streamRes = await agent.get(`/api/tracks/${trackId}/stream`);
    expect(streamRes.status).toBe(302);
    expect(streamRes.headers.location).toContain(
      "https://s3.us-west-004.backblazeb2.com/musound-private/"
    );
    expect(streamRes.headers.location).toContain("X-Amz-Expires=3600");
  });

  it("POST /api/tracks/upload enforces per-user upload quota with 413 UPLOAD_QUOTA_EXCEEDED", async () => {
    const fakeStorage = new InMemoryStorageProvider();
    const app = createApp({ storageProvider: fakeStorage, maxUserUploadBytes: 20 });
    const { agent } = await registerAuthenticatedAgent(app, "quota");

    const first = await agent
      .post("/api/tracks/upload")
      .attach("file", Buffer.alloc(12, 0x41), { filename: "first.mp3", contentType: "audio/mpeg" });
    expect(first.status).toBe(201);
    createdTrackIds.push(first.body.track.id as string);

    const second = await agent
      .post("/api/tracks/upload")
      .attach("file", Buffer.alloc(12, 0x42), { filename: "second.mp3", contentType: "audio/mpeg" });
    expect(second.status).toBe(413);
    expect(second.body.code).toBe("UPLOAD_QUOTA_EXCEEDED");
    expect(fakeStorage.objects.size).toBe(1);
  });

  it("GET /api/tracks/:id/stream authenticates Desktop streamToken query param without cookies or Bearer header", async () => {
    const fakeStorage = new InMemoryStorageProvider({ mode: "local" });
    const app = createApp({ storageProvider: fakeStorage });
    const email = `tracks-test-streamtoken-${randomUUID()}@example.com`;
    createdEmails.push(email);

    const regRes = await request(app)
      .post("/api/auth/register")
      .set("x-musound-client", "desktop")
      .send({
        email,
        password: "secret-password",
        displayName: "Desktop Streamer",
      });
    expect(regRes.status).toBe(201);
    const token = regRes.body.token as string;
    const streamToken = regRes.body.streamToken as string;
    expect(typeof streamToken).toBe("string");

    const payload = Buffer.from("STREAM-TOKEN-AUDIO-BYTES", "utf8");
    const uploadRes = await request(app)
      .post("/api/tracks/upload")
      .set("Authorization", `Bearer ${token}`)
      .attach("file", payload, { filename: "desktop.mp3", contentType: "audio/mpeg" });
    expect(uploadRes.status).toBe(201);
    const trackId = uploadRes.body.track.id as string;
    createdTrackIds.push(trackId);

    const unauth = await request(app).get(`/api/tracks/${trackId}/stream`);
    expect(unauth.status).toBe(401);

    const regularTokenQuery = await request(app)
      .get(`/api/tracks/${trackId}/stream`)
      .query({ st: token });
    expect(regularTokenQuery.status).toBe(401);

    const streamRes = await request(app)
      .get(`/api/tracks/${trackId}/stream`)
      .query({ st: streamToken });
    expect(streamRes.status).toBe(200);
    expect(Buffer.from(streamRes.body).toString("utf8")).toBe(payload.toString("utf8"));
  });
});
