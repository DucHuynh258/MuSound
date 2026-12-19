import { randomUUID } from "node:crypto";
import fsp from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { cacheTriggerResponseSchema, trackResponseSchema } from "@musound/shared";
import { eq, inArray } from "drizzle-orm";
import request from "supertest";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { db, pool } from "./db/index.js";
import { tracks, users } from "./db/schema.js";
import { createCacheManager, resetStaleCachingTracks } from "./services/cacheManager.js";
import {
  type DirectStreamInfo,
  type DownloadedAudioResult,
  type MusicProvider,
  type MusicStreamResult,
  StreamUnavailableError,
} from "./services/music.js";
import type {
  PutObjectInput,
  StorageProvider,
  StorageStreamResult,
  StoredObjectStat,
} from "./services/storage.js";

class InMemoryStorageProvider implements StorageProvider {
  readonly mode = "local" as const;
  readonly objects = new Map<string, { data: Buffer; contentType: string }>();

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

  async getSignedReadUrl(): Promise<string | null> {
    return null;
  }

  async statObject(key: string): Promise<StoredObjectStat | null> {
    const obj = this.objects.get(key);
    return obj ? { size: obj.data.length, contentType: obj.contentType } : null;
  }

  async openReadStream(key: string): Promise<StorageStreamResult> {
    const obj = this.objects.get(key);
    if (!obj) {
      throw new Error(`Missing object: ${key}`);
    }
    return {
      stream: Readable.from(obj.data),
      contentLength: obj.data.length,
      totalSize: obj.data.length,
      start: 0,
      end: Math.max(obj.data.length - 1, 0),
      isRange: false,
      contentType: obj.contentType,
    };
  }
}

class Deferred<T> {
  readonly promise: Promise<T>;
  resolve!: (value: T) => void;
  reject!: (reason?: unknown) => void;

  constructor() {
    this.promise = new Promise<T>((res, rej) => {
      this.resolve = res;
      this.reject = rej;
    });
  }
}

class FakeCacheMusicProvider implements MusicProvider {
  downloadCalls: string[] = [];
  streamCalls: string[] = [];
  failDownloadForIds = new Set<string>();
  deferredDownloads = new Map<string, Deferred<void>>();
  downloadStarted = new Map<string, Deferred<void>>();
  downloadPayloads = new Map<string, { data: Buffer; mimeType: string; fileExt?: string }>();

  async search() {
    return [];
  }

  async getRelated() {
    return [];
  }

  async resolveUrl(url: string) {
    const idMatch = url.match(/(?:v=|youtu\.be\/)([A-Za-z0-9_-]+)/);
    const sourceId = idMatch?.[1] ?? "yt-cache-default";
    return {
      sourceId,
      title: "Bài hát cần lưu đệm",
      artist: "Ca sĩ Demo",
      durationSec: 215,
      thumbnailUrl: `https://i.ytimg.com/vi/${sourceId}/hqdefault.jpg`,
      webpageUrl: `https://www.youtube.com/watch?v=${sourceId}`,
    };
  }

  async resolvePlaylist() {
    return {
      playlistId: "PL-cache-stub",
      title: "Stub Playlist",
      description: null,
      entries: [],
      truncated: false,
    };
  }

  async getDirectStreamUrl(sourceId: string): Promise<DirectStreamInfo> {
    return {
      url: `https://cdn.example.test/${sourceId}.m4a`,
      contentType: "audio/mp4",
    };
  }

  async openStreamProxy(sourceId: string): Promise<MusicStreamResult> {
    this.streamCalls.push(sourceId);
    const data = Buffer.from(`PROXY-STREAM-${sourceId}`, "utf8");
    return {
      stream: Readable.from(data),
      contentType: "audio/mp4",
      contentLength: data.length,
    };
  }

  async downloadLightweightAudio(
    sourceId: string,
    targetPath: string
  ): Promise<DownloadedAudioResult> {
    this.downloadCalls.push(sourceId);
    this.downloadStarted.get(sourceId)?.resolve();

    const gate = this.deferredDownloads.get(sourceId);
    if (gate) {
      await gate.promise;
    }

    if (this.failDownloadForIds.has(sourceId)) {
      throw new StreamUnavailableError("Không thể tải tệp âm thanh nhẹ từ YouTube");
    }

    const payload = this.downloadPayloads.get(sourceId) ?? {
      data: Buffer.from(`CACHED-LIGHTWEIGHT-AUDIO-${sourceId}`, "utf8"),
      mimeType: "audio/mp4",
    };

    await fsp.mkdir(path.dirname(targetPath), { recursive: true });
    if (payload.fileExt) {
      const actualPath = `${targetPath}.${payload.fileExt}`;
      await fsp.writeFile(actualPath, payload.data);
      return {
        mimeType: payload.mimeType,
        fileSizeBytes: payload.data.length,
        filePath: actualPath,
      };
    }
    await fsp.writeFile(targetPath, payload.data);

    return {
      mimeType: payload.mimeType,
      fileSizeBytes: payload.data.length,
    };
  }
}

describe("Background CacheManager & POST /api/tracks/:id/cache HTTP seam", () => {
  const createdEmails: string[] = [];
  const createdTrackIds: string[] = [];

  async function registerAuthenticatedAgent(app: ReturnType<typeof createApp>, label = "cache") {
    const email = `cache-test-${label}-${randomUUID()}@example.com`;
    createdEmails.push(email);
    const agent = request.agent(app);
    const res = await agent.post("/api/auth/register").send({
      email,
      password: "secret-password",
      displayName: `Listener ${label}`,
    });
    expect(res.status).toBe(201);
    return { agent, userId: res.body.user.id as string };
  }

  async function insertYouTubeTrack(
    overrides: Partial<typeof tracks.$inferInsert> = {}
  ) {
    const sourceId = overrides.sourceId ?? `yt${randomUUID().replace(/-/g, "").slice(0, 10)}`;
    const [inserted] = await db!
      .insert(tracks)
      .values({
        sourceType: "youtube",
        sourceId,
        title: "Track Test",
        artist: "Artist Test",
        durationSec: 210,
        thumbnailUrl: `https://i.ytimg.com/vi/${sourceId}/hqdefault.jpg`,
        storageKey: null,
        mimeType: null,
        fileSizeBytes: null,
        cacheStatus: "none",
        uploadedBy: null,
        ...overrides,
      })
      .returning();
    createdTrackIds.push(inserted!.id);
    return inserted!;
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

  it("resetStaleCachingTracks() resets only rows stuck in cache_status='caching' back to 'none'", async () => {
    const inserted = await db!
      .insert(tracks)
      .values([
        {
          sourceType: "youtube",
          sourceId: `yt${randomUUID().replace(/-/g, "").slice(0, 10)}`,
          title: "Stale Track",
          artist: "Artist",
          durationSec: 180,
          cacheStatus: "caching",
        },
        {
          sourceType: "youtube",
          sourceId: `yt${randomUUID().replace(/-/g, "").slice(0, 10)}`,
          title: "Cached Track",
          artist: "Artist",
          durationSec: 180,
          cacheStatus: "cached",
          storageKey: `tracks/youtube/keep-${randomUUID()}.m4a`,
        },
        {
          sourceType: "youtube",
          sourceId: `yt${randomUUID().replace(/-/g, "").slice(0, 10)}`,
          title: "Failed Track",
          artist: "Artist",
          durationSec: 180,
          cacheStatus: "failed",
        },
      ])
      .returning();

    const [staleTrack, cachedTrack, failedTrack] = inserted;
    createdTrackIds.push(staleTrack!.id, cachedTrack!.id, failedTrack!.id);

    const resetCount = await resetStaleCachingTracks();
    expect(resetCount).toBeGreaterThanOrEqual(1);

    const reloaded = await db!
      .select()
      .from(tracks)
      .where(inArray(tracks.id, [staleTrack!.id, cachedTrack!.id, failedTrack!.id]));
    const byId = new Map(reloaded.map((row) => [row.id, row]));

    expect(byId.get(staleTrack!.id)?.cacheStatus).toBe("none");
    expect(byId.get(cachedTrack!.id)?.cacheStatus).toBe("cached");
    expect(byId.get(failedTrack!.id)?.cacheStatus).toBe("failed");
  });

  it("requires auth, validates UUID, and returns 404 for unknown tracks on POST /api/tracks/:id/cache", async () => {
    const fakeStorage = new InMemoryStorageProvider();
    const fakeMusic = new FakeCacheMusicProvider();
    const app = createApp({ storageProvider: fakeStorage, musicProvider: fakeMusic });

    const unauth = await request(app).post(`/api/tracks/${randomUUID()}/cache`);
    expect(unauth.status).toBe(401);

    const { agent } = await registerAuthenticatedAgent(app, "validation");

    const invalidId = await agent.post("/api/tracks/not-a-uuid/cache");
    expect(invalidId.status).toBe(400);

    const missing = await agent.post(`/api/tracks/${randomUUID()}/cache`);
    expect(missing.status).toBe(404);
  });

  it("deduplicates concurrent POST /api/tracks/:id/cache requests, returns 202 immediately, and serves subsequent stream from StorageProvider", async () => {
    const fakeStorage = new InMemoryStorageProvider();
    const fakeMusic = new FakeCacheMusicProvider();
    const cacheManager = createCacheManager({
      storageProvider: fakeStorage,
      musicProvider: fakeMusic,
    });
    const app = createApp({
      storageProvider: fakeStorage,
      musicProvider: fakeMusic,
      cacheManager,
    });

    const { agent: alice } = await registerAuthenticatedAgent(app, "alice");
    const { agent: bob } = await registerAuthenticatedAgent(app, "bob");
    const track = await insertYouTubeTrack();
    const sourceId = track.sourceId!;
    const cachedBytes = Buffer.from(`M4A-DATA-${sourceId}`, "utf8");
    fakeMusic.downloadPayloads.set(sourceId, { data: cachedBytes, mimeType: "audio/mp4" });

    const downloadStarted = new Deferred<void>();
    const downloadGate = new Deferred<void>();
    fakeMusic.downloadStarted.set(sourceId, downloadStarted);
    fakeMusic.deferredDownloads.set(sourceId, downloadGate);

    // Trigger two concurrent cache requests before download completes
    const [res1, res2] = await Promise.all([
      alice.post(`/api/tracks/${track.id}/cache`),
      bob.post(`/api/tracks/${track.id}/cache`),
    ]);

    expect(res1.status).toBe(202);
    expect(res2.status).toBe(202);

    const parsed1 = cacheTriggerResponseSchema.parse(res1.body);
    const parsed2 = cacheTriggerResponseSchema.parse(res2.body);
    expect(parsed1.accepted).toBe(true);
    expect(parsed2.accepted).toBe(true);

    // Wait for background job to reach MusicProvider while still blocked on downloadGate
    await downloadStarted.promise;
    expect(fakeMusic.downloadCalls).toEqual([sourceId]);

    // Unblock download and wait for background task completion
    downloadGate.resolve();
    await cacheManager.waitForIdle(track.id);

    // Only ONE download was ever initiated across both concurrent requests
    expect(fakeMusic.downloadCalls).toEqual([sourceId]);

    // Verify DB updated to cached with storage_key and metadata
    const [updatedRow] = await db!.select().from(tracks).where(eq(tracks.id, track.id));
    expect(updatedRow?.cacheStatus).toBe("cached");
    expect(updatedRow?.storageKey).toBe(`tracks/youtube/${sourceId}.m4a`);
    expect(updatedRow?.mimeType).toBe("audio/mp4");
    expect(updatedRow?.fileSizeBytes).toBe(cachedBytes.length);

    // Verify GET /api/tracks/:id reflects cached status
    const getRes = await alice.get(`/api/tracks/${track.id}`);
    expect(getRes.status).toBe(200);
    const parsedTrack = trackResponseSchema.parse(getRes.body);
    expect(parsedTrack.track.isCached).toBe(true);
    expect(parsedTrack.track.cacheStatus).toBe("cached");

    // Verify StorageProvider received the exact file
    expect(await fakeStorage.exists(updatedRow!.storageKey!)).toBe(true);

    // Subsequent GET /api/tracks/:id/stream serves from StorageProvider (not StreamProxy)
    const streamRes = await bob.get(`/api/tracks/${track.id}/stream`);
    expect(streamRes.status).toBe(200);
    expect(Buffer.from(streamRes.body).toString("utf8")).toBe(cachedBytes.toString("utf8"));
    expect(fakeMusic.streamCalls).toHaveLength(0);

    // Subsequent POST /api/tracks/:id/cache skips cleanly since track is already cached
    const repeatRes = await alice.post(`/api/tracks/${track.id}/cache`);
    expect(repeatRes.status).toBe(202);
    const parsedRepeat = cacheTriggerResponseSchema.parse(repeatRes.body);
    expect(parsedRepeat.accepted).toBe(false);
    expect(parsedRepeat.track.isCached).toBe(true);
    expect(fakeMusic.downloadCalls).toEqual([sourceId]);
  });

  it("sets cache_status='failed' on extraction failure and releases RAM lock so retry succeeds", async () => {
    const fakeStorage = new InMemoryStorageProvider();
    const fakeMusic = new FakeCacheMusicProvider();
    const cacheManager = createCacheManager({
      storageProvider: fakeStorage,
      musicProvider: fakeMusic,
    });
    const app = createApp({
      storageProvider: fakeStorage,
      musicProvider: fakeMusic,
      cacheManager,
    });

    const { agent } = await registerAuthenticatedAgent(app, "retry");
    const track = await insertYouTubeTrack();
    const sourceId = track.sourceId!;

    fakeMusic.failDownloadForIds.add(sourceId);

    const failRes = await agent.post(`/api/tracks/${track.id}/cache`);
    expect(failRes.status).toBe(202);
    await cacheManager.waitForIdle(track.id);

    const [failedRow] = await db!.select().from(tracks).where(eq(tracks.id, track.id));
    expect(failedRow?.cacheStatus).toBe("failed");
    expect(failedRow?.storageKey).toBeNull();
    expect(cacheManager.isCaching(track.id)).toBe(false);

    // Clear failure and retry
    fakeMusic.failDownloadForIds.delete(sourceId);
    const retryRes = await agent.post(`/api/tracks/${track.id}/cache`);
    expect(retryRes.status).toBe(202);
    expect(cacheTriggerResponseSchema.parse(retryRes.body).accepted).toBe(true);

    await cacheManager.waitForIdle(track.id);

    const [retriedRow] = await db!.select().from(tracks).where(eq(tracks.id, track.id));
    expect(retriedRow?.cacheStatus).toBe("cached");
    expect(retriedRow?.storageKey).toBe(`tracks/youtube/${sourceId}.m4a`);
    expect(fakeMusic.downloadCalls).toEqual([sourceId, sourceId]);
  });

  it("preserves .webm and .opus mimeType and storageKey extension when downloading non-.m4a audio", async () => {
    const fakeStorage = new InMemoryStorageProvider();
    const fakeMusic = new FakeCacheMusicProvider();
    const cacheManager = createCacheManager({
      storageProvider: fakeStorage,
      musicProvider: fakeMusic,
    });
    const app = createApp({
      storageProvider: fakeStorage,
      musicProvider: fakeMusic,
      cacheManager,
    });

    const { agent } = await registerAuthenticatedAgent(app, "webm-opus");
    const webmTrack = await insertYouTubeTrack();
    const opusTrack = await insertYouTubeTrack();

    const webmBytes = Buffer.from("WEBM-OPUS-AUDIO-DATA", "utf8");
    fakeMusic.downloadPayloads.set(webmTrack.sourceId!, {
      data: webmBytes,
      mimeType: "audio/webm",
    });

    const opusBytes = Buffer.from("OGG-OPUS-AUDIO-DATA", "utf8");
    fakeMusic.downloadPayloads.set(opusTrack.sourceId!, {
      data: opusBytes,
      mimeType: "audio/ogg",
      fileExt: "opus",
    });

    const [res1, res2] = await Promise.all([
      agent.post(`/api/tracks/${webmTrack.id}/cache`),
      agent.post(`/api/tracks/${opusTrack.id}/cache`),
    ]);
    expect(res1.status).toBe(202);
    expect(res2.status).toBe(202);

    await cacheManager.waitForIdle();

    const [updatedWebm] = await db!.select().from(tracks).where(eq(tracks.id, webmTrack.id));
    expect(updatedWebm?.cacheStatus).toBe("cached");
    expect(updatedWebm?.mimeType).toBe("audio/webm");
    expect(updatedWebm?.storageKey).toBe(`tracks/youtube/${webmTrack.sourceId}.webm`);
    expect(await fakeStorage.exists(updatedWebm!.storageKey!)).toBe(true);

    const [updatedOpus] = await db!.select().from(tracks).where(eq(tracks.id, opusTrack.id));
    expect(updatedOpus?.cacheStatus).toBe("cached");
    expect(updatedOpus?.mimeType).toBe("audio/ogg");
    expect(updatedOpus?.storageKey).toBe(`tracks/youtube/${opusTrack.sourceId}.ogg`);
    expect(await fakeStorage.exists(updatedOpus!.storageKey!)).toBe(true);
  });
});
