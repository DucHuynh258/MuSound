import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { relatedTracksResponseSchema } from "@musound/shared";
import { eq, inArray } from "drizzle-orm";
import request from "supertest";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { db, pool } from "./db/index.js";
import { likes, playHistory, tracks, users } from "./db/schema.js";
import {
  type DirectStreamInfo,
  type DownloadedAudioResult,
  type MusicProvider,
  type MusicStreamResult,
  StreamUnavailableError,
  YouTubeMusicProvider,
} from "./services/music.js";
import type { SearchCandidate } from "@musound/shared";
import type {
  PutObjectInput,
  StorageProvider,
  StorageStreamResult,
  StoredObjectStat,
} from "./services/storage.js";

class InMemoryStorageProvider implements StorageProvider {
  readonly mode = "local" as const;

  async putObject(_input: PutObjectInput): Promise<void> {}
  async exists(): Promise<boolean> {
    return false;
  }
  async deleteObject(): Promise<void> {}
  async getSignedReadUrl(): Promise<string | null> {
    return null;
  }
  async statObject(): Promise<StoredObjectStat | null> {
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

class FakeRelatedMusicProvider implements MusicProvider {
  relatedCalls: Array<{ sourceId: string; limit?: number }> = [];
  relatedBySourceId = new Map<string, SearchCandidate[]>();
  failRelatedForIds = new Set<string>();

  async search() {
    return [];
  }

  async resolveUrl(url: string): Promise<SearchCandidate> {
    const sourceId = url.match(/(?:v=|youtu\.be\/)([A-Za-z0-9_-]+)/)?.[1] ?? "yt-default";
    return {
      sourceId,
      title: `Resolved ${sourceId}`,
      artist: "Demo Artist",
      durationSec: 200,
      thumbnailUrl: `https://i.ytimg.com/vi/${sourceId}/hqdefault.jpg`,
      webpageUrl: `https://www.youtube.com/watch?v=${sourceId}`,
    };
  }

  async resolvePlaylist() {
    return {
      playlistId: "PL-related-stub",
      title: "Stub Playlist",
      description: null,
      entries: [],
      truncated: false,
    };
  }

  async getRelated(sourceId: string, limit?: number): Promise<SearchCandidate[]> {
    this.relatedCalls.push({ sourceId, limit });
    if (this.failRelatedForIds.has(sourceId)) {
      throw new StreamUnavailableError("Mix/Radio tạm thời lỗi");
    }
    const items = this.relatedBySourceId.get(sourceId) ?? [];
    return typeof limit === "number" ? items.slice(0, limit) : items;
  }

  async getDirectStreamUrl(sourceId: string): Promise<DirectStreamInfo> {
    return { url: `https://cdn.example.test/${sourceId}.m4a`, contentType: "audio/mp4" };
  }

  async openStreamProxy(sourceId: string): Promise<MusicStreamResult> {
    const data = Buffer.from(`STREAM-${sourceId}`, "utf8");
    return {
      stream: Readable.from(data),
      contentType: "audio/mp4",
      contentLength: data.length,
    };
  }

  async downloadLightweightAudio(): Promise<DownloadedAudioResult> {
    return { mimeType: "audio/mp4", fileSizeBytes: 128 };
  }
}

describe("GET /api/tracks/:id/related HTTP seam", () => {
  const createdEmails: string[] = [];
  const createdTrackIds: string[] = [];

  function uniqueTag(): string {
    return randomUUID().replace(/-/g, "").slice(0, 10);
  }

  async function registerUser(app: ReturnType<typeof createApp>, label: string) {
    const email = `related-test-${label}-${randomUUID()}@example.com`;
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

  async function insertTrack(overrides: Partial<typeof tracks.$inferInsert> = {}) {
    const sourceType = overrides.sourceType ?? "youtube";
    const sourceId =
      sourceType === "youtube" ? (overrides.sourceId ?? `yt${uniqueTag()}`) : null;
    const [row] = await db!
      .insert(tracks)
      .values({
        sourceType,
        sourceId,
        title: overrides.title ?? "Bài hát thử nghiệm",
        artist: overrides.artist ?? `Artist-${uniqueTag()}`,
        durationSec: overrides.durationSec ?? 210,
        thumbnailUrl:
          overrides.thumbnailUrl ??
          (sourceId ? `https://i.ytimg.com/vi/${sourceId}/hqdefault.jpg` : null),
        storageKey:
          overrides.storageKey ??
          (sourceType === "upload" ? `uploads/test/${randomUUID()}.mp3` : null),
        mimeType: overrides.mimeType ?? (sourceType === "upload" ? "audio/mpeg" : null),
        fileSizeBytes: overrides.fileSizeBytes ?? (sourceType === "upload" ? 1024 : null),
        cacheStatus: overrides.cacheStatus ?? (sourceType === "upload" ? "cached" : "none"),
        uploadedBy: overrides.uploadedBy ?? null,
      })
      .returning();
    createdTrackIds.push(row!.id);
    return row!;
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

  it("requires auth, validates UUID, returns 404 for unknown tracks, and blocks foreign uploads", async () => {
    const app = createApp({
      storageProvider: new InMemoryStorageProvider(),
      musicProvider: new FakeRelatedMusicProvider(),
    });

    const missingId = randomUUID();
    expect((await request(app).get(`/api/tracks/${missingId}/related`)).status).toBe(401);

    const { agent: alice } = await registerUser(app, "alice-auth");
    const { userId: bobId } = await registerUser(app, "bob-auth");
    const bobUpload = await insertTrack({ sourceType: "upload", uploadedBy: bobId });

    expect((await alice.get("/api/tracks/not-a-uuid/related")).status).toBe(400);
    expect((await alice.get(`/api/tracks/${missingId}/related`)).status).toBe(404);
    expect((await alice.get(`/api/tracks/${bobUpload.id}/related`)).status).toBe(403);
  });

  it("upserts YouTube Mix suggestions, preserves existing cache metadata, excludes requested IDs, and respects limit", async () => {
    const fakeMusic = new FakeRelatedMusicProvider();
    const app = createApp({
      storageProvider: new InMemoryStorageProvider(),
      musicProvider: fakeMusic,
    });
    const { agent } = await registerUser(app, "yt-radio");

    const seed = await insertTrack({
      sourceType: "youtube",
      sourceId: `seed${uniqueTag()}`,
      title: "Seed Song",
      artist: `SeedArtist-${uniqueTag()}`,
    });

    const existingCachedSourceId = `cached${uniqueTag()}`;
    const existingStorageKey = `tracks/youtube/${existingCachedSourceId}.m4a`;
    const existingCached = await insertTrack({
      sourceType: "youtube",
      sourceId: existingCachedSourceId,
      title: "Old Title",
      artist: "Cached Artist",
      durationSec: 215,
      thumbnailUrl: `https://i.ytimg.com/vi/${existingCachedSourceId}/hqdefault.jpg`,
      cacheStatus: "cached",
      storageKey: existingStorageKey,
    });

    const excludedSourceId = `excl${uniqueTag()}`;
    const excludedTrack = await insertTrack({
      sourceType: "youtube",
      sourceId: excludedSourceId,
      title: "Already In Queue",
      artist: "Queue Artist",
    });

    const newSourceId1 = `new1${uniqueTag()}`;
    const newSourceId2 = `new2${uniqueTag()}`;
    const newSourceId3 = `new3${uniqueTag()}`;

    fakeMusic.relatedBySourceId.set(seed.sourceId!, [
      {
        sourceId: seed.sourceId!,
        title: "Self Should Be Filtered",
        artist: seed.artist,
        durationSec: 210,
        thumbnailUrl: null,
        webpageUrl: `https://www.youtube.com/watch?v=${seed.sourceId}`,
      },
      {
        sourceId: excludedSourceId,
        title: "Already In Queue",
        artist: "Queue Artist",
        durationSec: 180,
        thumbnailUrl: null,
        webpageUrl: `https://www.youtube.com/watch?v=${excludedSourceId}`,
      },
      {
        sourceId: existingCachedSourceId,
        title: "Refreshed Title",
        artist: "Cached Artist",
        durationSec: 0,
        thumbnailUrl: null,
        webpageUrl: `https://www.youtube.com/watch?v=${existingCachedSourceId}`,
      },
      {
        sourceId: newSourceId1,
        title: "New Related 1",
        artist: "Related Artist 1",
        durationSec: 195,
        thumbnailUrl: `https://i.ytimg.com/vi/${newSourceId1}/hqdefault.jpg`,
        webpageUrl: `https://www.youtube.com/watch?v=${newSourceId1}`,
      },
      {
        sourceId: newSourceId2,
        title: "New Related 2",
        artist: "Related Artist 2",
        durationSec: 205,
        thumbnailUrl: `https://i.ytimg.com/vi/${newSourceId2}/hqdefault.jpg`,
        webpageUrl: `https://www.youtube.com/watch?v=${newSourceId2}`,
      },
      {
        sourceId: newSourceId3,
        title: "Should Be Trimmed By Limit",
        artist: "Related Artist 3",
        durationSec: 240,
        thumbnailUrl: `https://i.ytimg.com/vi/${newSourceId3}/hqdefault.jpg`,
        webpageUrl: `https://www.youtube.com/watch?v=${newSourceId3}`,
      },
    ]);

    const res = await agent.get(`/api/tracks/${seed.id}/related`).query({
      exclude: excludedTrack.id,
      limit: 2,
    });
    expect(res.status).toBe(200);
    const parsed = relatedTracksResponseSchema.parse(res.body);

    // Track newly inserted rows for cleanup
    const newRows = await db!
      .select()
      .from(tracks)
      .where(inArray(tracks.sourceId, [newSourceId1, newSourceId2, newSourceId3]));
    for (const row of newRows) {
      createdTrackIds.push(row.id);
    }

    expect(parsed.seedTrackId).toBe(seed.id);
    expect(parsed.source).toBe("youtube_radio");
    expect(parsed.tracks).toHaveLength(2);
    expect(parsed.tracks.map((t) => t.sourceId)).toEqual([existingCachedSourceId, newSourceId1]);

    // Existing cached row keeps its storageKey, cacheStatus, non-zero durationSec, and thumbnailUrl when incoming metadata is sparse
    expect(parsed.tracks[0]?.id).toBe(existingCached.id);
    expect(parsed.tracks[0]?.isCached).toBe(true);
    expect(parsed.tracks[0]?.cacheStatus).toBe("cached");
    expect(parsed.tracks[0]?.title).toBe("Refreshed Title");
    expect(parsed.tracks[0]?.durationSec).toBe(215);
    expect(parsed.tracks[0]?.thumbnailUrl).toBe(
      `https://i.ytimg.com/vi/${existingCachedSourceId}/hqdefault.jpg`
    );

    const [reloaded] = await db!
      .select()
      .from(tracks)
      .where(eq(tracks.id, existingCached.id));
    expect(reloaded?.storageKey).toBe(existingStorageKey);
    expect(reloaded?.durationSec).toBe(215);
    expect(reloaded?.thumbnailUrl).toBe(
      `https://i.ytimg.com/vi/${existingCachedSourceId}/hqdefault.jpg`
    );
  });

  it("hits YouTubeMusicProvider in-memory LRU cache across repeated HTTP requests", async () => {
    let ytDlpCalls = 0;
    const relA = `lruA${uniqueTag()}`;
    const relB = `lruB${uniqueTag()}`;
    const musicProvider = new YouTubeMusicProvider({
      relatedCacheTtlMs: 30 * 60 * 1000,
      runYtDlp: async () => {
        ytDlpCalls += 1;
        return [
          JSON.stringify({ id: relA, title: "LRU Track A", channel: "Artist LRU", duration: 190 }),
          JSON.stringify({ id: relB, title: "LRU Track B", channel: "Artist LRU", duration: 200 }),
        ].join("\n");
      },
    });

    const app = createApp({
      storageProvider: new InMemoryStorageProvider(),
      musicProvider,
    });
    const { agent } = await registerUser(app, "lru");
    const seed = await insertTrack({
      sourceType: "youtube",
      sourceId: `lruS${uniqueTag()}`,
      artist: `UniqueLRU-${uniqueTag()}`,
    });

    const first = await agent.get(`/api/tracks/${seed.id}/related`).query({ limit: 2 });
    expect(first.status).toBe(200);
    const second = await agent.get(`/api/tracks/${seed.id}/related`).query({ limit: 2 });
    expect(second.status).toBe(200);

    const parsedFirst = relatedTracksResponseSchema.parse(first.body);
    const parsedSecond = relatedTracksResponseSchema.parse(second.body);
    for (const track of parsedFirst.tracks) {
      createdTrackIds.push(track.id);
    }

    expect(ytDlpCalls).toBe(1);
    expect(parsedSecond.tracks.map((t) => t.sourceId)).toEqual([relA, relB]);
  });

  it("falls back to PostgreSQL (same artist -> cached / history) on provider failure and for uploaded tracks without leaking foreign uploads", async () => {
    const fakeMusic = new FakeRelatedMusicProvider();
    const app = createApp({
      storageProvider: new InMemoryStorageProvider(),
      musicProvider: fakeMusic,
    });
    const { agent: alice, userId: aliceId } = await registerUser(app, "alice-fb");
    const { userId: bobId } = await registerUser(app, "bob-fb");

    const sharedArtist = `SameArtist-${uniqueTag()}`;
    const ytSeed = await insertTrack({
      sourceType: "youtube",
      artist: sharedArtist,
      title: "YouTube Seed",
    });
    const sameArtistTrack = await insertTrack({
      sourceType: "youtube",
      artist: sharedArtist,
      title: "Same Artist Track",
      cacheStatus: "none",
    });
    const aliceHistoryTrack = await insertTrack({
      sourceType: "youtube",
      artist: `OtherArtist-${uniqueTag()}`,
      title: "Alice History Track",
      cacheStatus: "none",
    });
    const cachedTrack = await insertTrack({
      sourceType: "youtube",
      artist: `CachedArtist-${uniqueTag()}`,
      title: "Recently Cached Track",
      cacheStatus: "cached",
      storageKey: `tracks/youtube/cached-${uniqueTag()}.m4a`,
    });
    const bobPrivateUpload = await insertTrack({
      sourceType: "upload",
      artist: sharedArtist,
      title: "Bob Private Upload",
      uploadedBy: bobId,
    });
    const aliceUploadSeed = await insertTrack({
      sourceType: "upload",
      artist: sharedArtist,
      title: "Alice Upload Seed",
      uploadedBy: aliceId,
    });
    const aliceLikedTrack = await insertTrack({
      sourceType: "youtube",
      artist: `LikedArtist-${uniqueTag()}`,
      title: "Alice Liked Track",
      cacheStatus: "none",
    });
    const aliceOtherUpload = await insertTrack({
      sourceType: "upload",
      artist: `AliceUploadArtist-${uniqueTag()}`,
      title: "Alice Other Upload",
      uploadedBy: aliceId,
    });

    await db!.insert(likes).values({
      userId: aliceId,
      trackId: aliceLikedTrack.id,
    });
    await db!.insert(playHistory).values({
      userId: aliceId,
      trackId: aliceHistoryTrack.id,
    });

    // 1. Provider throws error on YouTube seed -> library_fallback
    // v5 novelty-first order: unheard YouTube tracks (same-artist first, cachedTrack) before liked/history
    fakeMusic.failRelatedForIds.add(ytSeed.sourceId!);
    const fallbackRes = await alice
      .get(`/api/tracks/${ytSeed.id}/related`)
      .query({ exclude: aliceUploadSeed.id, limit: 5 });
    expect(fallbackRes.status).toBe(200);
    const parsedFallback = relatedTracksResponseSchema.parse(fallbackRes.body);
    expect(parsedFallback.source).toBe("library_fallback");
    expect(parsedFallback.tracks[0]?.id).toBe(sameArtistTrack.id);
    const returnedIds = parsedFallback.tracks.map((t) => t.id);
    expect(returnedIds).not.toContain(ytSeed.id);
    expect(returnedIds).not.toContain(aliceUploadSeed.id);
    expect(returnedIds).not.toContain(bobPrivateUpload.id);
    expect(returnedIds).toContain(cachedTrack.id);
    const cachedIdx = returnedIds.indexOf(cachedTrack.id);
    const likedIdx = returnedIds.indexOf(aliceLikedTrack.id);
    const historyIdx = returnedIds.indexOf(aliceHistoryTrack.id);
    if (likedIdx !== -1) {
      expect(cachedIdx).toBeLessThan(likedIdx);
    }
    if (historyIdx !== -1) {
      expect(cachedIdx).toBeLessThan(historyIdx);
    }

    // 2. Upload seed skips MusicProvider entirely -> library_fallback
    const callsBeforeUploadSeed = fakeMusic.relatedCalls.length;
    const uploadRes = await alice
      .get(`/api/tracks/${aliceUploadSeed.id}/related`)
      .query({ limit: 2 });
    expect(uploadRes.status).toBe(200);
    const parsedUpload = relatedTracksResponseSchema.parse(uploadRes.body);
    expect(fakeMusic.relatedCalls).toHaveLength(callsBeforeUploadSeed);
    expect(parsedUpload.source).toBe("library_fallback");
    expect(parsedUpload.tracks[0]?.id).toBe(sameArtistTrack.id);
    expect(parsedUpload.tracks.map((t) => t.id)).not.toContain(bobPrivateUpload.id);
  });

  it("returns source='mixed' when provider supplies fewer tracks than limit and DB fallback fills the rest", async () => {
    const fakeMusic = new FakeRelatedMusicProvider();
    const app = createApp({
      storageProvider: new InMemoryStorageProvider(),
      musicProvider: fakeMusic,
    });
    const { agent } = await registerUser(app, "mixed");

    const artist = `MixedArtist-${uniqueTag()}`;
    const seed = await insertTrack({
      sourceType: "youtube",
      sourceId: `mixS${uniqueTag()}`,
      artist,
    });
    const dbSameArtist = await insertTrack({
      sourceType: "youtube",
      artist,
      title: "DB Fallback Track",
    });

    const providerSourceId = `mixP${uniqueTag()}`;
    fakeMusic.relatedBySourceId.set(seed.sourceId!, [
      {
        sourceId: providerSourceId,
        title: "Single Provider Suggestion",
        artist: "Radio Artist",
        durationSec: 180,
        thumbnailUrl: null,
        webpageUrl: `https://www.youtube.com/watch?v=${providerSourceId}`,
      },
    ]);

    const res = await agent.get(`/api/tracks/${seed.id}/related`).query({ limit: 2 });
    expect(res.status).toBe(200);
    const parsed = relatedTracksResponseSchema.parse(res.body);

    const insertedProviderRow = await db!
      .select()
      .from(tracks)
      .where(eq(tracks.sourceId, providerSourceId));
    for (const row of insertedProviderRow) {
      createdTrackIds.push(row.id);
    }

    expect(parsed.source).toBe("mixed");
    expect(parsed.tracks).toHaveLength(2);
    expect(parsed.tracks[0]?.sourceId).toBe(providerSourceId);
    expect(parsed.tracks[1]?.id).toBe(dbSameArtist.id);
  });
});
