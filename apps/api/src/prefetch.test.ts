import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { STREAM_UNAVAILABLE, prefetchTrackResponseSchema } from "@musound/shared";
import { eq, inArray } from "drizzle-orm";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "./app.js";
import { db } from "./db/index.js";
import { likes, playHistory, tracks, users } from "./db/schema.js";
import type { MusicProvider } from "./services/music.js";
import type { StorageProvider, StorageStreamResult } from "./services/storage.js";

class StubStorage implements StorageProvider {
  readonly mode = "local" as const;
  async putObject() {}
  async exists() {
    return false;
  }
  async deleteObject() {}
  async getSignedReadUrl() {
    return null;
  }
  async statObject() {
    return null;
  }
  async openReadStream(): Promise<StorageStreamResult> {
    return {
      stream: Readable.from([]),
      contentLength: 0,
      totalSize: 0,
      start: 0,
      end: 0,
      isRange: false,
      contentType: "audio/mpeg",
    };
  }
}

describe("POST /api/tracks/:id/prefetch", () => {
  const createdEmails: string[] = [];
  const createdTrackIds: string[] = [];

  afterEach(async () => {
    if (!db) return;
    if (createdTrackIds.length > 0) {
      await db.delete(likes).where(inArray(likes.trackId, createdTrackIds));
      await db.delete(playHistory).where(inArray(playHistory.trackId, createdTrackIds));
      await db.delete(tracks).where(inArray(tracks.id, createdTrackIds));
      createdTrackIds.length = 0;
    }
    if (createdEmails.length > 0) {
      await db.delete(users).where(inArray(users.email, createdEmails));
      createdEmails.length = 0;
    }
  });

  it("warms direct stream URL for uncached YouTube track without recording play_history, skips cached/upload tracks", async () => {
    const getDirectStreamUrl = vi.fn(async (sourceId: string) => ({
      url: `https://cdn.example.test/${sourceId}.m4a`,
      contentType: "audio/mp4",
    }));
    const musicProvider: MusicProvider = {
      search: async () => [],
      resolveUrl: async () => ({
        sourceId: "s",
        title: "S",
        artist: "A",
        durationSec: 180,
        thumbnailUrl: null,
        webpageUrl: "https://www.youtube.com/watch?v=s",
      }),
      resolvePlaylist: async () => ({
        playlistId: "PL",
        title: "PL",
        description: null,
        entries: [],
        truncated: false,
      }),
      getRelated: async () => [],
      getDirectStreamUrl,
      openStreamProxy: async () => ({
        stream: Readable.from([]),
        contentType: "audio/mp4",
        contentLength: 0,
      }),
      downloadLightweightAudio: async () => ({ mimeType: "audio/mp4", fileSizeBytes: 0 }),
    };

    const app = createApp({ storageProvider: new StubStorage(), musicProvider });
    const email = `prefetch-${randomUUID()}@example.com`;
    createdEmails.push(email);
    const agent = request.agent(app);
    const reg = await agent
      .post("/api/auth/register")
      .send({ email, password: "password123", displayName: "Prefetch User" });
    expect(reg.status).toBe(201);
    const userId = reg.body.user.id as string;

    const [uncachedYt] = await db!
      .insert(tracks)
      .values({
        sourceType: "youtube",
        sourceId: `pf-${randomUUID().slice(0, 10)}`,
        title: "Uncached YT",
        artist: "Artist",
        durationSec: 200,
        cacheStatus: "none",
      })
      .returning();
    const [cachedYt] = await db!
      .insert(tracks)
      .values({
        sourceType: "youtube",
        sourceId: `pfc-${randomUUID().slice(0, 9)}`,
        title: "Cached YT",
        artist: "Artist",
        durationSec: 200,
        cacheStatus: "cached",
        storageKey: "tracks/cached.m4a",
      })
      .returning();
    const [uploadTrack] = await db!
      .insert(tracks)
      .values({
        sourceType: "upload",
        title: "Upload Track",
        artist: "Artist",
        durationSec: 200,
        cacheStatus: "none",
        uploadedBy: userId,
      })
      .returning();
    createdTrackIds.push(uncachedYt.id, cachedYt.id, uploadTrack.id);

    const res1 = await agent.post(`/api/tracks/${uncachedYt.id}/prefetch`);
    expect(res1.status).toBe(200);
    expect(prefetchTrackResponseSchema.parse(res1.body)).toEqual({ warmed: true });
    expect(getDirectStreamUrl).toHaveBeenCalledTimes(1);
    expect(getDirectStreamUrl).toHaveBeenCalledWith(uncachedYt.sourceId);

    // Must NOT record play_history
    const historyRows = await db!
      .select()
      .from(playHistory)
      .where(eq(playHistory.trackId, uncachedYt.id));
    expect(historyRows).toHaveLength(0);

    // Cached and upload tracks return warmed: false without calling provider
    const res2 = await agent.post(`/api/tracks/${cachedYt.id}/prefetch`);
    expect(res2.status).toBe(200);
    expect(prefetchTrackResponseSchema.parse(res2.body)).toEqual({ warmed: false });

    const res3 = await agent.post(`/api/tracks/${uploadTrack.id}/prefetch`);
    expect(res3.status).toBe(200);
    expect(prefetchTrackResponseSchema.parse(res3.body)).toEqual({ warmed: false });
    expect(getDirectStreamUrl).toHaveBeenCalledTimes(1);
  });

  it("fails fast with 503 STREAM_UNAVAILABLE for uncached YouTube when youtubeServerStreamEnabled=false while still serving cached tracks", async () => {
    const getDirectStreamUrl = vi.fn(async (sourceId: string) => ({
      url: `https://cdn.example.test/${sourceId}.m4a`,
      contentType: "audio/mp4",
    }));
    const openStreamProxy = vi.fn(async () => ({
      stream: Readable.from([]),
      contentType: "audio/mp4",
      contentLength: 0,
    }));
    const probeStream = vi.fn(async () => ({
      contentType: "audio/mp4",
      contentLength: 0,
    }));
    const musicProvider: MusicProvider = {
      search: async () => [],
      resolveUrl: async () => ({
        sourceId: "s",
        title: "S",
        artist: "A",
        durationSec: 180,
        thumbnailUrl: null,
        webpageUrl: "https://www.youtube.com/watch?v=s",
      }),
      resolvePlaylist: async () => ({
        playlistId: "PL",
        title: "PL",
        description: null,
        entries: [],
        truncated: false,
      }),
      getRelated: async () => [],
      getDirectStreamUrl,
      probeStream,
      openStreamProxy,
      downloadLightweightAudio: async () => ({ mimeType: "audio/mp4", fileSizeBytes: 0 }),
    };

    class SignedUrlStorage extends StubStorage {
      override async getSignedReadUrl(storageKey: string) {
        return `https://b2.example.test/${storageKey}`;
      }
    }

    const app = createApp({
      storageProvider: new SignedUrlStorage(),
      musicProvider,
      youtubeServerStreamEnabled: false,
    });
    const email = `disabled-yt-${randomUUID()}@example.com`;
    createdEmails.push(email);
    const agent = request.agent(app);
    const reg = await agent
      .post("/api/auth/register")
      .send({ email, password: "password123", displayName: "Disabled Stream User" });
    expect(reg.status).toBe(201);

    const [uncachedYt] = await db!
      .insert(tracks)
      .values({
        sourceType: "youtube",
        sourceId: `off-${randomUUID().slice(0, 10)}`,
        title: "Uncached YT Off",
        artist: "Artist",
        durationSec: 200,
        cacheStatus: "none",
      })
      .returning();
    const [cachedYt] = await db!
      .insert(tracks)
      .values({
        sourceType: "youtube",
        sourceId: `offc-${randomUUID().slice(0, 9)}`,
        title: "Cached YT Off",
        artist: "Artist",
        durationSec: 200,
        cacheStatus: "cached",
        storageKey: "tracks/cached-off.m4a",
      })
      .returning();
    createdTrackIds.push(uncachedYt.id, cachedYt.id);

    const streamRes = await agent.get(`/api/tracks/${uncachedYt.id}/stream`);
    expect(streamRes.status).toBe(503);
    expect(streamRes.body.code).toBe(STREAM_UNAVAILABLE);

    const headRes = await agent.head(`/api/tracks/${uncachedYt.id}/stream`);
    expect(headRes.status).toBe(503);

    const cacheRes = await agent.post(`/api/tracks/${uncachedYt.id}/cache`);
    expect(cacheRes.status).toBe(202);
    expect(cacheRes.body.accepted).toBe(false);

    const prefetchRes = await agent.post(`/api/tracks/${uncachedYt.id}/prefetch`);
    expect(prefetchRes.status).toBe(200);
    expect(prefetchTrackResponseSchema.parse(prefetchRes.body)).toEqual({ warmed: false });

    const cachedRes = await agent.get(`/api/tracks/${cachedYt.id}/stream`).redirects(0);
    expect(cachedRes.status).toBe(302);
    expect(cachedRes.headers.location).toBe("https://b2.example.test/tracks/cached-off.m4a");

    expect(getDirectStreamUrl).not.toHaveBeenCalled();
    expect(probeStream).not.toHaveBeenCalled();
    expect(openStreamProxy).not.toHaveBeenCalled();
  });

  it("relays uncached YouTube tracks played/queued via cache-queue and cache-upload into StorageProvider even when youtubeServerStreamEnabled=false", async () => {
    const putObjects: Array<{ key: string; contentType: string; contentLength?: number }> = [];
    class RecordingStorage extends StubStorage {
      override async putObject(input: {
        key: string;
        body: NodeJS.ReadableStream;
        contentType: string;
        contentLength?: number;
      }) {
        for await (const _chunk of input.body) {
          // drain
        }
        putObjects.push({
          key: input.key,
          contentType: input.contentType,
          contentLength: input.contentLength,
        });
      }
      override async getSignedReadUrl(storageKey: string) {
        return `https://b2.example.test/${storageKey}`;
      }
    }

    const musicProvider: MusicProvider = {
      search: async () => [],
      resolveUrl: async () => ({
        sourceId: "s",
        title: "S",
        artist: "A",
        durationSec: 180,
        thumbnailUrl: null,
        webpageUrl: "https://www.youtube.com/watch?v=s",
      }),
      resolvePlaylist: async () => ({
        playlistId: "PL",
        title: "PL",
        description: null,
        entries: [],
        truncated: false,
      }),
      getRelated: async () => [],
      getDirectStreamUrl: vi.fn(async () => ({
        url: "https://cdn.example.test/never.m4a",
        contentType: "audio/mp4",
      })),
      openStreamProxy: async () => ({
        stream: Readable.from([]),
        contentType: "audio/mp4",
        contentLength: 0,
      }),
      downloadLightweightAudio: vi.fn(async () => ({ mimeType: "audio/mp4", fileSizeBytes: 0 })),
    };

    const app = createApp({
      storageProvider: new RecordingStorage(),
      musicProvider,
      youtubeServerStreamEnabled: false,
    });
    const email = `relay-${randomUUID()}@example.com`;
    createdEmails.push(email);
    const agent = request.agent(app);
    const reg = await agent
      .post("/api/auth/register")
      .send({ email, password: "password123", displayName: "Relay User" });
    expect(reg.status).toBe(201);
    const userId = reg.body.user.id as string;

    const ytSourceId = `ry-${randomUUID().slice(0, 9)}`;
    const [uncachedYt] = await db!
      .insert(tracks)
      .values({
        sourceType: "youtube",
        sourceId: ytSourceId,
        title: "Relay Track",
        artist: "Artist",
        durationSec: 200,
        cacheStatus: "none",
      })
      .returning();
    const [cachedYt] = await db!
      .insert(tracks)
      .values({
        sourceType: "youtube",
        sourceId: `ryc-${randomUUID().slice(0, 8)}`,
        title: "Already Cached",
        artist: "Artist",
        durationSec: 200,
        cacheStatus: "cached",
        storageKey: "tracks/already.m4a",
      })
      .returning();
    const [uploadTrack] = await db!
      .insert(tracks)
      .values({
        sourceType: "upload",
        title: "My Upload",
        artist: "Artist",
        durationSec: 200,
        cacheStatus: "cached",
        storageKey: "tracks/upload.mp3",
        uploadedBy: userId,
      })
      .returning();
    createdTrackIds.push(uncachedYt.id, cachedYt.id, uploadTrack.id);

    // 1. Trigger cache (as Web IFrame does after 60s / Like / Playlist add)
    const trig = await agent.post(`/api/tracks/${uncachedYt.id}/cache`);
    expect(trig.status).toBe(202);
    expect(trig.body.accepted).toBe(false);
    expect(musicProvider.downloadLightweightAudio).not.toHaveBeenCalled();

    // 2. Desktop polls cache-queue and sees only the uncached YouTube track
    const queueRes = await agent.get("/api/tracks/cache-queue?limit=5");
    expect(queueRes.status).toBe(200);
    expect(queueRes.body.tracks.map((t: { id: string }) => t.id)).toContain(uncachedYt.id);
    expect(queueRes.body.tracks.map((t: { id: string }) => t.id)).not.toContain(cachedYt.id);
    expect(queueRes.body.tracks.map((t: { id: string }) => t.id)).not.toContain(uploadTrack.id);

    // 3. Invalid non-MP4 buffer is rejected
    const badUpload = await agent
      .post(`/api/tracks/${uncachedYt.id}/cache-upload`)
      .set("Content-Type", "audio/mp4")
      .send(Buffer.from("not an mp4 file"));
    expect(badUpload.status).toBe(400);
    expect(badUpload.body.code).toBe("INVALID_AUDIO_FORMAT");

    // 4. Valid MP4 buffer uploads to StorageProvider, marks cached, and clears cache-queue
    const validMp4 = Buffer.alloc(2048);
    validMp4.writeUInt32BE(24, 0);
    validMp4.write("ftypM4A ", 4, "ascii");
    const goodUpload = await agent
      .post(`/api/tracks/${uncachedYt.id}/cache-upload`)
      .set("Content-Type", "audio/mp4")
      .send(validMp4);
    expect(goodUpload.status).toBe(200);
    expect(goodUpload.body.cached).toBe(true);
    expect(goodUpload.body.track.isCached).toBe(true);
    expect(goodUpload.body.track.cacheStatus).toBe("cached");
    expect(putObjects).toEqual([
      {
        key: `tracks/youtube/${ytSourceId}.m4a`,
        contentType: "audio/mp4",
        contentLength: 2048,
      },
    ]);

    const afterQueue = await agent.get("/api/tracks/cache-queue?limit=5");
    expect(afterQueue.status).toBe(200);
    expect(afterQueue.body.tracks.map((t: { id: string }) => t.id)).not.toContain(uncachedYt.id);

    // 5. Web/phone now streams straight from B2 even though youtubeServerStreamEnabled=false
    const streamRes = await agent.get(`/api/tracks/${uncachedYt.id}/stream`).redirects(0);
    expect(streamRes.status).toBe(302);
    expect(streamRes.headers.location).toBe(`https://b2.example.test/tracks/youtube/${ytSourceId}.m4a`);
  });

  it("skips B2 cache, cache-queue, cache-upload, and RapidAPI streaming for YouTube tracks > 15 minutes while keeping 15:00 eligible", async () => {
    const openStreamProxy = vi.fn(async () => ({
      stream: Readable.from([]),
      contentType: "audio/mp4",
      contentLength: 0,
    }));
    const probeStream = vi.fn(async () => ({
      contentType: "audio/mp4",
      contentLength: 0,
    }));
    const downloadLightweightAudio = vi.fn(async () => ({
      mimeType: "audio/mp4",
      fileSizeBytes: 0,
    }));
    const musicProvider: MusicProvider = {
      search: async () => [],
      resolveUrl: async () => ({
        sourceId: "s",
        title: "S",
        artist: "A",
        durationSec: 180,
        thumbnailUrl: null,
        webpageUrl: "https://www.youtube.com/watch?v=s",
      }),
      resolvePlaylist: async () => ({
        playlistId: "PL",
        title: "PL",
        description: null,
        entries: [],
        truncated: false,
      }),
      getRelated: async () => [],
      getDirectStreamUrl: vi.fn(async () => ({
        url: "https://cdn.example.test/never.m4a",
        contentType: "audio/mp4",
      })),
      probeStream,
      openStreamProxy,
      downloadLightweightAudio,
    };

    const app = createApp({
      storageProvider: new StubStorage(),
      musicProvider,
      youtubeServerStreamEnabled: false,
      rapidApiEnabled: true,
    });
    const email = `long-yt-${randomUUID()}@example.com`;
    createdEmails.push(email);
    const agent = request.agent(app);
    const reg = await agent
      .post("/api/auth/register")
      .send({ email, password: "password123", displayName: "Long Track User" });
    expect(reg.status).toBe(201);
    const userId = reg.body.user.id as string;

    const [tooLongYt] = await db!
      .insert(tracks)
      .values({
        sourceType: "youtube",
        sourceId: `lg-${randomUUID().slice(0, 9)}`,
        title: "Too Long Mix",
        artist: "DJ",
        durationSec: 901,
        cacheStatus: "none",
      })
      .returning();
    const [exactLimitYt] = await db!
      .insert(tracks)
      .values({
        sourceType: "youtube",
        sourceId: `eq-${randomUUID().slice(0, 9)}`,
        title: "Exact 15 Min",
        artist: "DJ",
        durationSec: 900,
        cacheStatus: "none",
      })
      .returning();
    createdTrackIds.push(tooLongYt.id, exactLimitYt.id);
    await db!.insert(likes).values([
      { userId, trackId: tooLongYt.id },
      { userId, trackId: exactLimitYt.id },
    ]);

    const cacheLongRes = await agent.post(`/api/tracks/${tooLongYt.id}/cache`);
    expect(cacheLongRes.status).toBe(202);
    expect(cacheLongRes.body.accepted).toBe(false);
    expect(downloadLightweightAudio).not.toHaveBeenCalled();

    const cacheExactRes = await agent.post(`/api/tracks/${exactLimitYt.id}/cache`);
    expect(cacheExactRes.status).toBe(202);
    expect(cacheExactRes.body.accepted).toBe(true);

    const queueRes = await agent.get("/api/tracks/cache-queue?limit=10");
    expect(queueRes.status).toBe(200);
    const queuedIds = queueRes.body.tracks.map((t: { id: string }) => t.id);
    expect(queuedIds).not.toContain(tooLongYt.id);
    expect(queuedIds).toContain(exactLimitYt.id);

    const validMp4 = Buffer.alloc(2048);
    validMp4.writeUInt32BE(24, 0);
    validMp4.write("ftypM4A ", 4, "ascii");
    const uploadLongRes = await agent
      .post(`/api/tracks/${tooLongYt.id}/cache-upload`)
      .set("Content-Type", "audio/mp4")
      .send(validMp4);
    expect(uploadLongRes.status).toBe(422);
    expect(uploadLongRes.body.code).toBe("TRACK_TOO_LONG_TO_CACHE");

    const streamLongRes = await agent.get(`/api/tracks/${tooLongYt.id}/stream`);
    expect(streamLongRes.status).toBe(503);
    expect(streamLongRes.body.code).toBe(STREAM_UNAVAILABLE);
    const headLongRes = await agent.head(`/api/tracks/${tooLongYt.id}/stream`);
    expect(headLongRes.status).toBe(503);
    expect(openStreamProxy).not.toHaveBeenCalled();
    expect(probeStream).not.toHaveBeenCalled();

    const [reloadedLong] = await db!
      .select()
      .from(tracks)
      .where(eq(tracks.id, tooLongYt.id));
    expect(reloadedLong?.cacheStatus).toBe("none");
    expect(reloadedLong?.storageKey).toBeNull();
  });
});
