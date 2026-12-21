import { randomUUID } from "node:crypto";
import fsp from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import {
  historyListResponseSchema,
  likesListResponseSchema,
  recordHistoryResponseSchema,
  toggleLikeResponseSchema,
} from "@musound/shared";
import { eq, inArray } from "drizzle-orm";
import request from "supertest";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { db, pool } from "./db/index.js";
import { playHistory, tracks, users } from "./db/schema.js";
import { createCacheManager } from "./services/cacheManager.js";
import type {
  DirectStreamInfo,
  DownloadedAudioResult,
  MusicProvider,
  MusicStreamResult,
} from "./services/music.js";
import type {
  ByteRange,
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

  async openReadStream(key: string, range?: ByteRange): Promise<StorageStreamResult> {
    const obj = this.objects.get(key);
    if (!obj) {
      throw new Error(`Missing object: ${key}`);
    }
    const start = range ? range.start : 0;
    const end = range ? range.end : Math.max(obj.data.length - 1, 0);
    const slice = obj.data.subarray(start, end + 1);
    return {
      stream: Readable.from(slice),
      contentLength: slice.length,
      totalSize: obj.data.length,
      start,
      end,
      isRange: Boolean(range),
      contentType: obj.contentType,
    };
  }
}

class FakeLibraryMusicProvider implements MusicProvider {
  downloadCalls: string[] = [];
  streamCalls: string[] = [];

  async search() {
    return [];
  }

  async getRelated() {
    return [];
  }

  async resolveUrl(url: string) {
    const idMatch = url.match(/(?:v=|youtu\.be\/)([A-Za-z0-9_-]+)/);
    const sourceId = idMatch?.[1] ?? "yt-lib-default";
    return {
      sourceId,
      title: "Bài hát thư viện",
      artist: "Ca sĩ Demo",
      durationSec: 210,
      thumbnailUrl: `https://i.ytimg.com/vi/${sourceId}/hqdefault.jpg`,
      webpageUrl: `https://www.youtube.com/watch?v=${sourceId}`,
    };
  }

  async resolvePlaylist() {
    return {
      playlistId: "PL-lib-stub",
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
    const data = Buffer.from(`LIKED-CACHED-AUDIO-${sourceId}`, "utf8");
    await fsp.mkdir(path.dirname(targetPath), { recursive: true });
    await fsp.writeFile(targetPath, data);
    return {
      mimeType: "audio/mp4",
      fileSizeBytes: data.length,
    };
  }
}

describe("Library Likes & Play History HTTP seam", () => {
  const createdEmails: string[] = [];
  const createdTrackIds: string[] = [];

  async function registerAuthenticatedAgent(app: ReturnType<typeof createApp>, label = "lib") {
    const email = `lib-test-${label}-${randomUUID()}@example.com`;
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

  async function insertYouTubeTrack(overrides: Partial<typeof tracks.$inferInsert> = {}) {
    const sourceId = overrides.sourceId ?? `yt${randomUUID().replace(/-/g, "").slice(0, 10)}`;
    const [inserted] = await db!
      .insert(tracks)
      .values({
        sourceType: "youtube",
        sourceId,
        title: `Track ${sourceId}`,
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

  it("requires authentication for all likes and history endpoints", async () => {
    const fakeStorage = new InMemoryStorageProvider();
    const fakeMusic = new FakeLibraryMusicProvider();
    const app = createApp({ storageProvider: fakeStorage, musicProvider: fakeMusic });
    const fakeId = randomUUID();

    expect((await request(app).get("/api/likes")).status).toBe(401);
    expect((await request(app).get("/api/history")).status).toBe(401);
    expect((await request(app).post("/api/history").send({ trackId: fakeId })).status).toBe(401);
    expect((await request(app).post(`/api/tracks/${fakeId}/like`)).status).toBe(401);
    expect((await request(app).delete(`/api/tracks/${fakeId}/like`)).status).toBe(401);
  });

  it("toggles likes idempotently per user and lists liked tracks", async () => {
    const fakeStorage = new InMemoryStorageProvider();
    const fakeMusic = new FakeLibraryMusicProvider();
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

    // Upload a private track owned by Alice
    const uploadRes = await alice
      .post("/api/tracks/upload")
      .attach("file", Buffer.from("ID3-ALICE-SONG", "utf8"), "alice-song.mp3")
      .field("title", "Bài hát của Alice")
      .field("artist", "Alice");
    expect(uploadRes.status).toBe(201);
    const aliceTrackId = uploadRes.body.track.id as string;
    createdTrackIds.push(aliceTrackId);

    const ytTrack = await insertYouTubeTrack({ title: "Bài hát chung" });

    // Bob cannot like Alice's private upload
    const forbiddenLike = await bob.post(`/api/tracks/${aliceTrackId}/like`);
    expect(forbiddenLike.status).toBe(403);

    // Alice likes both tracks
    const like1 = await alice.post(`/api/tracks/${aliceTrackId}/like`);
    expect(like1.status).toBe(200);
    expect(toggleLikeResponseSchema.parse(like1.body).liked).toBe(true);

    // Idempotent repeat like
    const like1Again = await alice.post(`/api/tracks/${aliceTrackId}/like`);
    expect(like1Again.status).toBe(200);
    expect(toggleLikeResponseSchema.parse(like1Again.body).liked).toBe(true);

    const like2 = await alice.post(`/api/tracks/${ytTrack.id}/like`);
    expect(like2.status).toBe(200);
    expect(toggleLikeResponseSchema.parse(like2.body).liked).toBe(true);

    await cacheManager.waitForIdle(ytTrack.id);

    // Alice sees both in GET /api/likes; Bob sees empty
    const aliceLikes = await alice.get("/api/likes");
    expect(aliceLikes.status).toBe(200);
    const parsedAliceLikes = likesListResponseSchema.parse(aliceLikes.body);
    expect(parsedAliceLikes.likedTrackIds).toEqual([ytTrack.id, aliceTrackId]);
    expect(parsedAliceLikes.tracks.map((t) => t.id)).toEqual([ytTrack.id, aliceTrackId]);

    const bobLikes = await bob.get("/api/likes");
    expect(bobLikes.status).toBe(200);
    expect(likesListResponseSchema.parse(bobLikes.body).tracks).toEqual([]);

    // Alice unlikes ytTrack
    const unlikeRes = await alice.delete(`/api/tracks/${ytTrack.id}/like`);
    expect(unlikeRes.status).toBe(200);
    expect(toggleLikeResponseSchema.parse(unlikeRes.body).liked).toBe(false);

    const afterUnlike = await alice.get("/api/likes");
    expect(likesListResponseSchema.parse(afterUnlike.body).likedTrackIds).toEqual([aliceTrackId]);
  });

  it("immediately triggers background cache on POST /api/tracks/:id/like for uncached YouTube tracks", async () => {
    const fakeStorage = new InMemoryStorageProvider();
    const fakeMusic = new FakeLibraryMusicProvider();
    const cacheManager = createCacheManager({
      storageProvider: fakeStorage,
      musicProvider: fakeMusic,
    });
    const app = createApp({
      storageProvider: fakeStorage,
      musicProvider: fakeMusic,
      cacheManager,
    });

    const { agent } = await registerAuthenticatedAgent(app, "like-cache");
    const ytTrack = await insertYouTubeTrack({ title: "Chưa cache" });
    const sourceId = ytTrack.sourceId!;

    const likeRes = await agent.post(`/api/tracks/${ytTrack.id}/like`);
    expect(likeRes.status).toBe(200);
    const parsed = toggleLikeResponseSchema.parse(likeRes.body);
    expect(parsed.liked).toBe(true);
    expect(parsed.cacheTriggered).toBe(true);

    await cacheManager.waitForIdle(ytTrack.id);

    expect(fakeMusic.downloadCalls).toEqual([sourceId]);
    const [updated] = await db!.select().from(tracks).where(eq(tracks.id, ytTrack.id));
    expect(updated?.cacheStatus).toBe("cached");
    expect(updated?.storageKey).toBe(`tracks/youtube/${sourceId}.m4a`);
    expect(await fakeStorage.exists(updated!.storageKey!)).toBe(true);
  });

  it("records play history on GET /api/tracks/:id/stream (skipping byte-range seeks > 0) and POST /api/history, returning deduplicated tracks ordered by latest played_at DESC", async () => {
    const fakeStorage = new InMemoryStorageProvider();
    const fakeMusic = new FakeLibraryMusicProvider();
    const app = createApp({ storageProvider: fakeStorage, musicProvider: fakeMusic });

    const { agent, userId } = await registerAuthenticatedAgent(app, "history");

    // Upload a track (stored in fakeStorage)
    const audioBytes = Buffer.from("0123456789ABCDEFGHIJ", "utf8");
    const uploadRes = await agent
      .post("/api/tracks/upload")
      .attach("file", audioBytes, "track-a.mp3")
      .field("title", "Track A")
      .field("artist", "Artist A");
    expect(uploadRes.status).toBe(201);
    const trackA = uploadRes.body.track as { id: string };
    createdTrackIds.push(trackA.id);

    const trackB = await insertYouTubeTrack({ title: "Track B" });
    const trackC = await insertYouTubeTrack({ title: "Track C" });

    // 1. Stream Track A (Range: bytes=0-9) -> records 1 history entry
    const streamA1 = await agent
      .get(`/api/tracks/${trackA.id}/stream`)
      .set("Range", "bytes=0-9");
    expect(streamA1.status).toBe(206);

    // 2. Seek within Track A (Range: bytes=10-19) -> must NOT insert duplicate row
    const streamA2 = await agent
      .get(`/api/tracks/${trackA.id}/stream`)
      .set("Range", "bytes=10-19");
    expect(streamA2.status).toBe(206);

    // 3. HEAD request -> must NOT insert row
    const headA = await agent.head(`/api/tracks/${trackA.id}/stream`);
    expect(headA.status).toBe(200);

    // 3b. Fallback probe GET ?probe=1 -> must NOT insert duplicate row
    const probeA = await agent.get(`/api/tracks/${trackA.id}/stream?probe=1`);
    expect(probeA.status).toBe(200);
    const probeB = await agent.get(`/api/tracks/${trackB.id}/stream?probe=1`);
    expect(probeB.status).toBe(200);

    // 4. Stream uncached YouTube Track B -> records 1 history entry
    const streamB = await agent.get(`/api/tracks/${trackB.id}/stream`);
    expect(streamB.status).toBe(200);

    // 5. Record YouTube IFrame fallback play for Track C via POST /api/history
    const iframePlayC = await agent.post("/api/history").send({ trackId: trackC.id });
    expect(iframePlayC.status).toBe(201);
    expect(recordHistoryResponseSchema.parse(iframePlayC.body).recorded).toBe(true);

    // 6. Replay Track A again -> becomes most recent in deduplicated history
    const streamAReplay = await agent.get(`/api/tracks/${trackA.id}/stream`);
    expect(streamAReplay.status).toBe(200);

    // Verify raw play_history rows count = 4 (A initial, B, C, A replay — not A range seek or HEAD)
    const rawRows = await db!
      .select()
      .from(playHistory)
      .where(eq(playHistory.userId, userId));
    expect(rawRows).toHaveLength(4);

    // Verify GET /api/history returns deduplicated [A, C, B] ordered by latest played_at DESC
    const historyRes = await agent.get("/api/history");
    expect(historyRes.status).toBe(200);
    const parsedHistory = historyListResponseSchema.parse(historyRes.body);
    expect(parsedHistory.tracks.map((t) => t.id)).toEqual([trackA.id, trackC.id, trackB.id]);
    expect(parsedHistory.entries.map((e) => e.track.id)).toEqual([trackA.id, trackC.id, trackB.id]);
    expect(parsedHistory.page).toBeUndefined();
    expect(parsedHistory.total).toBeUndefined();

    // Verify server-side pagination returns accurate page, pageSize, total, and sliced tracks
    const page1Res = await agent.get("/api/history?page=1&pageSize=2");
    expect(page1Res.status).toBe(200);
    const page1 = historyListResponseSchema.parse(page1Res.body);
    expect(page1.page).toBe(1);
    expect(page1.pageSize).toBe(2);
    expect(page1.total).toBe(3);
    expect(page1.tracks.map((t) => t.id)).toEqual([trackA.id, trackC.id]);

    const page2Res = await agent.get("/api/history?page=2&pageSize=2");
    expect(page2Res.status).toBe(200);
    const page2 = historyListResponseSchema.parse(page2Res.body);
    expect(page2.page).toBe(2);
    expect(page2.pageSize).toBe(2);
    expect(page2.total).toBe(3);
    expect(page2.tracks.map((t) => t.id)).toEqual([trackB.id]);

    // Out-of-range page clamps to last page
    const page99Res = await agent.get("/api/history?page=99&pageSize=2");
    expect(page99Res.status).toBe(200);
    const page99 = historyListResponseSchema.parse(page99Res.body);
    expect(page99.page).toBe(2);
    expect(page99.tracks.map((t) => t.id)).toEqual([trackB.id]);
  });
});
