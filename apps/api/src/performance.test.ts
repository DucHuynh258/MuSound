import { randomUUID } from "node:crypto";
import fsp from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { homeFeedResponseSchema, type SearchCandidate } from "@musound/shared";
import { eq, inArray } from "drizzle-orm";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "./app.js";
import { db } from "./db/index.js";
import { playHistory, tracks, users } from "./db/schema.js";
import { createCacheManager } from "./services/cacheManager.js";
import { prunePlayHistory } from "./services/history.js";
import {
  clearUserPreferencesCache,
  getUserPreferences,
  updateUserPreferences,
} from "./services/preferences.js";
import type {
  DirectStreamInfo,
  DownloadedAudioResult,
  MusicProvider,
  MusicStreamResult,
} from "./services/music.js";
import type {
  PutObjectInput,
  StorageProvider,
  StorageStreamResult,
  StoredObjectStat,
} from "./services/storage.js";
import { createUserFeedCache } from "./services/userFeedCache.js";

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

function makeCandidate(sourceId: string, title: string, artist: string): SearchCandidate {
  return {
    sourceId,
    title,
    artist,
    durationSec: 200,
    thumbnailUrl: `https://i.ytimg.com/vi/${sourceId}/hqdefault.jpg`,
    webpageUrl: `https://www.youtube.com/watch?v=${sourceId}`,
  };
}

function createFakeMusicProvider(options?: {
  streamBytes?: Buffer;
  cachedBytes?: Buffer;
  topTracks?: SearchCandidate[];
}) {
  const streamCalls: string[] = [];
  const getArtistProfile = vi.fn(async (_artistId: string) => ({
    topTracks: options?.topTracks ?? [],
    albums: [],
  }));
  const streamBytes = options?.streamBytes ?? Buffer.from("X".repeat(2048), "utf8");
  const cachedBytes = options?.cachedBytes ?? Buffer.from("CACHED-AUDIO-DATA", "utf8");

  const provider: MusicProvider = {
    async search() {
      return [];
    },
    async resolveUrl(url) {
      return makeCandidate("resolved", "Resolved", "Artist");
    },
    async resolvePlaylist() {
      return { playlistId: "PL1", title: "PL", description: null, entries: [], truncated: false };
    },
    async getRelated() {
      return [];
    },
    getArtistProfile,
    async getDirectStreamUrl(): Promise<DirectStreamInfo> {
      return { url: "https://example.com/audio.m4a", contentType: "audio/mp4" };
    },
    async openStreamProxy(sourceId): Promise<MusicStreamResult> {
      streamCalls.push(sourceId);
      return {
        stream: Readable.from(streamBytes),
        contentType: "audio/mp4",
        contentLength: streamBytes.length,
      };
    },
    async downloadLightweightAudio(_sourceId, targetPath): Promise<DownloadedAudioResult> {
      await fsp.mkdir(path.dirname(targetPath), { recursive: true });
      await fsp.writeFile(targetPath, cachedBytes);
      return { mimeType: "audio/mp4", fileSizeBytes: cachedBytes.length };
    },
  };

  return { provider, streamCalls, getArtistProfile };
}

describe("Performance optimizations", () => {
  const createdEmails: string[] = [];
  const createdTrackIds: string[] = [];

  afterEach(async () => {
    if (!db) {
      return;
    }
    if (createdTrackIds.length > 0) {
      await db.delete(tracks).where(inArray(tracks.id, createdTrackIds));
      createdTrackIds.length = 0;
    }
    if (createdEmails.length > 0) {
      await db.delete(users).where(inArray(users.email, createdEmails));
      createdEmails.length = 0;
    }
  });

  async function registerUser(app: ReturnType<typeof createApp>, label: string) {
    const email = `perf-${label}-${randomUUID()}@example.com`;
    createdEmails.push(email);
    const agent = request.agent(app);
    const res = await agent.post("/api/auth/register").send({
      email,
      password: "secret-password",
      displayName: `Perf ${label}`,
    });
    expect(res.status).toBe(201);
    return { agent, userId: res.body.user.id as string };
  }

  async function seedYouTubeTrack(sourceId: string) {
    const [row] = await db!
      .insert(tracks)
      .values({
        sourceType: "youtube",
        sourceId,
        title: `Perf Track ${sourceId}`,
        artist: "Perf Artist",
        durationSec: 200,
        thumbnailUrl: `https://i.ytimg.com/vi/${sourceId}/hqdefault.jpg`,
        storageKey: null,
        mimeType: null,
        fileSizeBytes: null,
        cacheStatus: "none",
        uploadedBy: null,
      })
      .returning();
    createdTrackIds.push(row!.id);
    return row!;
  }

  it("compresses JSON responses > 1KB while skipping /api/tracks/:id/stream and /api/artwork", async () => {
    const storage = new InMemoryStorageProvider();
    const { provider } = createFakeMusicProvider({
      streamBytes: Buffer.alloc(4096, 65),
    });
    const app = createApp({ storageProvider: storage, musicProvider: provider });
    const { agent } = await registerUser(app, "gzip");

    // Seed enough tracks so GET /api/tracks JSON easily exceeds 1KB
    const sourceIds = Array.from({ length: 12 }, (_, i) => `gzip${i}${randomUUID().slice(0, 6)}`);
    for (const sid of sourceIds) {
      await seedYouTubeTrack(sid);
    }
    const cachedTrack = await seedYouTubeTrack(`gzipcache${randomUUID().slice(0, 6)}`);
    const key = `tracks/youtube/${cachedTrack.sourceId}.m4a`;
    await storage.putObject({ key, body: Buffer.alloc(4096, 66), contentType: "audio/mp4" });
    await db!
      .update(tracks)
      .set({ storageKey: key, mimeType: "audio/mp4", fileSizeBytes: 4096, cacheStatus: "cached" })
      .where(eq(tracks.id, cachedTrack.id));

    const jsonRes = await agent.get("/api/tracks").set("Accept-Encoding", "gzip");
    expect(jsonRes.status).toBe(200);
    expect(jsonRes.headers["content-encoding"]).toBe("gzip");

    const streamRes = await agent
      .get(`/api/tracks/${cachedTrack.id}/stream`)
      .set("Accept-Encoding", "gzip");
    expect(streamRes.status).toBe(200);
    expect(streamRes.headers["content-encoding"]).toBeUndefined();

    const artworkApp = createApp({
      storageProvider: storage,
      musicProvider: provider,
      artworkService: {
        async getSquareArtwork() {
          return { buffer: Buffer.alloc(4096, 67), contentType: "image/jpeg" };
        },
      },
    });
    const artRes = await request(artworkApp)
      .get("/api/artwork")
      .query({ url: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg" })
      .set("Accept-Encoding", "gzip");
    expect(artRes.status).toBe(200);
    expect(artRes.headers["content-encoding"]).toBeUndefined();
  });

  it("skips play_history on ?preload=1 and x-musound-preload: 1 requests", async () => {
    const storage = new InMemoryStorageProvider();
    const { provider } = createFakeMusicProvider();
    const app = createApp({ storageProvider: storage, musicProvider: provider });
    const { agent, userId } = await registerUser(app, "preload");

    const track = await seedYouTubeTrack(`pl${randomUUID().slice(0, 8)}`);
    const key = `tracks/youtube/${track.sourceId}.m4a`;
    await storage.putObject({ key, body: Buffer.from("AUDIO-PRELOAD", "utf8"), contentType: "audio/mp4" });
    await db!
      .update(tracks)
      .set({ storageKey: key, mimeType: "audio/mp4", fileSizeBytes: 13, cacheStatus: "cached" })
      .where(eq(tracks.id, track.id));

    const r1 = await agent.get(`/api/tracks/${track.id}/stream?preload=1`);
    expect(r1.status).toBe(200);
    const r2 = await agent
      .get(`/api/tracks/${track.id}/stream`)
      .set("x-musound-preload", "1");
    expect(r2.status).toBe(200);

    const rowsAfterPreload = await db!
      .select()
      .from(playHistory)
      .where(eq(playHistory.userId, userId));
    expect(rowsAfterPreload).toHaveLength(0);

    const r3 = await agent.get(`/api/tracks/${track.id}/stream`);
    expect(r3.status).toBe(200);

    const rowsAfterPlay = await db!
      .select()
      .from(playHistory)
      .where(eq(playHistory.userId, userId));
    expect(rowsAfterPlay).toHaveLength(1);
  });

  it("invalidates streamTrackCache when CacheManager finishes caching a track", async () => {
    const storage = new InMemoryStorageProvider();
    const cachedBytes = Buffer.from("FRESHLY-CACHED-STREAM", "utf8");
    const { provider, streamCalls } = createFakeMusicProvider({ cachedBytes });
    const cacheManager = createCacheManager({
      storageProvider: storage,
      musicProvider: provider,
    });
    const app = createApp({ storageProvider: storage, musicProvider: provider, cacheManager });
    const { agent } = await registerUser(app, "stream-cache");

    const track = await seedYouTubeTrack(`sc${randomUUID().slice(0, 8)}`);

    // First stream hits StreamProxy and populates streamTrackCache with cacheStatus="none"
    const beforeRes = await agent.get(`/api/tracks/${track.id}/stream`);
    expect(beforeRes.status).toBe(200);
    expect(streamCalls).toEqual([track.sourceId]);

    // Trigger background cache and wait for completion (must emit invalidation)
    await cacheManager.triggerBackgroundCache(track.id);

    // Next stream must see cacheStatus="cached" and serve from StorageProvider, NOT StreamProxy
    const afterRes = await agent.get(`/api/tracks/${track.id}/stream`);
    expect(afterRes.status).toBe(200);
    expect(Buffer.from(afterRes.body).toString("utf8")).toBe(cachedBytes.toString("utf8"));
    expect(streamCalls).toHaveLength(1);
  });

  it("caches GET /api/recommendations/home per user, bypasses on refresh=1, and invalidates on feedback", async () => {
    const storage = new InMemoryStorageProvider();
    const tag = randomUUID().slice(0, 8);
    const sid1 = `uf1-${tag}`;
    const sid2 = `uf2-${tag}`;
    const { provider, getArtistProfile } = createFakeMusicProvider({
      topTracks: [
        makeCandidate(sid1, "Track One", "Cache Artist"),
        makeCandidate(sid2, "Track Two", "Cache Artist"),
      ],
    });
    const userFeedCache = createUserFeedCache();
    const app = createApp({ storageProvider: storage, musicProvider: provider, userFeedCache });
    const { agent } = await registerUser(app, "feed-cache");

    await agent.post("/api/onboarding/complete").send({
      exploreRegion: "VN",
      tasteArtists: [{ id: "UC_perf_1", name: "Cache Artist", thumbnailUrl: null }],
      tasteGenres: [],
    });

    const res1 = await agent.get("/api/recommendations/home?limit=10");
    expect(res1.status).toBe(200);
    const feed1 = homeFeedResponseSchema.parse(res1.body);
    expect(feed1.primaryShelf.tracks.length).toBeGreaterThan(0);
    const callsAfterFirst = getArtistProfile.mock.calls.length;
    expect(callsAfterFirst).toBeGreaterThan(0);

    for (const t of feed1.primaryShelf.tracks) {
      createdTrackIds.push(t.id);
    }

    // Second call hits userFeedCache without calling musicProvider again
    const res2 = await agent.get("/api/recommendations/home?limit=10");
    expect(res2.status).toBe(200);
    expect(getArtistProfile).toHaveBeenCalledTimes(callsAfterFirst);

    // refresh=1 bypasses cache
    const resRefresh = await agent.get("/api/recommendations/home?limit=10&refresh=1");
    expect(resRefresh.status).toBe(200);
    expect(getArtistProfile.mock.calls.length).toBeGreaterThan(callsAfterFirst);

    const callsAfterRefresh = getArtistProfile.mock.calls.length;

    // Feedback invalidates userFeedCache so next GET recomputes
    const fbRes = await agent
      .post("/api/library/feedback")
      .send({ trackId: feed1.primaryShelf.tracks[0]!.id, event: "not_interested" });
    expect(fbRes.status).toBe(200);

    const resAfterFb = await agent.get("/api/recommendations/home?limit=10");
    expect(resAfterFb.status).toBe(200);
    expect(getArtistProfile.mock.calls.length).toBeGreaterThan(callsAfterRefresh);
  });

  it("upserts resolve-youtube in one query, preserves existing metadata on conflict, and primes streamTrackCache", async () => {
    const storage = new InMemoryStorageProvider();
    const { provider, streamCalls } = createFakeMusicProvider();
    const app = createApp({ storageProvider: storage, musicProvider: provider });
    const { agent } = await registerUser(app, "single-upsert");

    const videoId = `ru${randomUUID().replace(/-/g, "").slice(0, 9)}`;
    const firstRes = await agent.post("/api/tracks/resolve-youtube").send({
      url: `https://www.youtube.com/watch?v=${videoId}`,
      title: "Original Title",
      artist: "Original Artist",
      durationSec: 215,
    });
    expect(firstRes.status).toBe(201);
    const trackId = firstRes.body.track.id as string;
    createdTrackIds.push(trackId);
    expect(firstRes.body.track.title).toBe("Original Title");
    expect(firstRes.body.track.artist).toBe("Original Artist");

    const secondRes = await agent.post("/api/tracks/resolve-youtube").send({
      url: `https://www.youtube.com/watch?v=${videoId}`,
      title: "Overwriting Title Should Not Replace",
      artist: "Other Artist",
      durationSec: 999,
    });
    expect(secondRes.status).toBe(200);
    expect(secondRes.body.track.id).toBe(trackId);
    expect(secondRes.body.track.title).toBe("Original Title");
    expect(secondRes.body.track.artist).toBe("Original Artist");

    const streamRes = await agent.get(`/api/tracks/${trackId}/stream`);
    expect(streamRes.status).toBe(200);
    expect(streamCalls).toEqual([videoId]);
  });

  it("caches getUserPreferences reads and refreshes cache immediately on update", async () => {
    const storage = new InMemoryStorageProvider();
    const { provider } = createFakeMusicProvider();
    const app = createApp({ storageProvider: storage, musicProvider: provider });
    const { agent, userId } = await registerUser(app, "prefs-cache");

    clearUserPreferencesCache(userId);
    const first = await getUserPreferences(userId);
    expect(first.exploreRegion).toBe("VN");
    const cachedRef = await getUserPreferences(userId);
    expect(cachedRef).toBe(first);

    const updated = await updateUserPreferences(userId, { exploreRegion: "US" });
    expect(updated.exploreRegion).toBe("US");
    const afterUpdate = await getUserPreferences(userId);
    expect(afterUpdate.exploreRegion).toBe("US");
    expect(afterUpdate).toBe(updated);

    const patchRes = await agent
      .patch("/api/preferences")
      .send({ discoveryMode: "discover" });
    expect(patchRes.status).toBe(200);
    const afterPatch = await getUserPreferences(userId);
    expect(afterPatch.discoveryMode).toBe("discover");
    expect(afterPatch.exploreRegion).toBe("US");
  });

  it("prunes play_history rows older than retentionDays and enforces maxPerUser cap", async () => {
    const storage = new InMemoryStorageProvider();
    const { provider } = createFakeMusicProvider();
    const app = createApp({ storageProvider: storage, musicProvider: provider });
    const { userId } = await registerUser(app, "history-prune");

    const track = await seedYouTubeTrack(`hp${randomUUID().slice(0, 8)}`);
    const now = new Date("2026-12-29T00:00:00.000Z");
    const dayMs = 24 * 60 * 60 * 1000;

    const inserted = await db!
      .insert(playHistory)
      .values([
        { userId, trackId: track.id, playedAt: new Date(now.getTime() - 45 * dayMs) },
        { userId, trackId: track.id, playedAt: new Date(now.getTime() - 35 * dayMs) },
        { userId, trackId: track.id, playedAt: new Date(now.getTime() - 10 * dayMs) },
        { userId, trackId: track.id, playedAt: new Date(now.getTime() - 5 * dayMs) },
        { userId, trackId: track.id, playedAt: new Date(now.getTime() - 3 * dayMs) },
        { userId, trackId: track.id, playedAt: new Date(now.getTime() - 2 * dayMs) },
        { userId, trackId: track.id, playedAt: new Date(now.getTime() - 1 * dayMs) },
      ])
      .returning({ id: playHistory.id, playedAt: playHistory.playedAt });

    // Disabled rules delete nothing
    const noopResult = await prunePlayHistory({ userId, retentionDays: 0, maxPerUser: 0, now });
    expect(noopResult).toEqual({ deletedByAge: 0, deletedByUserCap: 0, totalDeleted: 0 });

    const result = await prunePlayHistory({ userId, retentionDays: 30, maxPerUser: 3, now });
    expect(result).toEqual({ deletedByAge: 2, deletedByUserCap: 2, totalDeleted: 4 });

    const remaining = await db!
      .select({ id: playHistory.id, playedAt: playHistory.playedAt })
      .from(playHistory)
      .where(eq(playHistory.userId, userId));
    expect(remaining).toHaveLength(3);

    const expectedNewest = inserted
      .slice(-3)
      .map((r) => r.playedAt.getTime())
      .sort((a, b) => a - b);
    const actualTimes = remaining.map((r) => r.playedAt.getTime()).sort((a, b) => a - b);
    expect(actualTimes).toEqual(expectedNewest);
  });
});
