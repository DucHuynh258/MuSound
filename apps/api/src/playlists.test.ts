import { randomUUID } from "node:crypto";
import fsp from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import {
  MAX_IMPORT_PLAYLIST_TRACKS,
  STREAM_UNAVAILABLE,
  deletePlaylistResponseSchema,
  importYouTubePlaylistResponseSchema,
  playlistDetailResponseSchema,
  playlistResponseSchema,
  playlistsListResponseSchema,
} from "@musound/shared";
import { eq, inArray } from "drizzle-orm";
import request from "supertest";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { db, pool } from "./db/index.js";
import { playlists, tracks, users } from "./db/schema.js";
import { createCacheManager } from "./services/cacheManager.js";
import {
  type DirectStreamInfo,
  type DownloadedAudioResult,
  type MusicProvider,
  type MusicStreamResult,
  type ResolvedPlaylist,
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

class FakePlaylistMusicProvider implements MusicProvider {
  downloadCalls: string[] = [];
  resolvePlaylistCalls: Array<{ url: string; maxItems?: number }> = [];
  playlistFixtures = new Map<string, ResolvedPlaylist>();
  failPlaylistUrls = new Set<string>();

  async search() {
    return [];
  }

  async getRelated() {
    return [];
  }

  async resolveUrl(url: string) {
    const idMatch = url.match(/(?:v=|youtu\.be\/)([A-Za-z0-9_-]+)/);
    const sourceId = idMatch?.[1] ?? "yt-playlist-default";
    return {
      sourceId,
      title: "Bài hát YouTube",
      artist: "Ca sĩ Demo",
      durationSec: 205,
      thumbnailUrl: `https://i.ytimg.com/vi/${sourceId}/hqdefault.jpg`,
      webpageUrl: `https://www.youtube.com/watch?v=${sourceId}`,
    };
  }

  async resolvePlaylist(url: string, maxItems?: number): Promise<ResolvedPlaylist> {
    this.resolvePlaylistCalls.push({ url, maxItems });
    if (this.failPlaylistUrls.has(url)) {
      throw new StreamUnavailableError("Không thể đọc playlist YouTube lúc này");
    }
    const listId = new URL(url).searchParams.get("list") ?? "";
    const fixture = this.playlistFixtures.get(listId);
    if (!fixture) {
      throw new StreamUnavailableError("Không tìm thấy playlist");
    }
    return fixture;
  }

  async getDirectStreamUrl(sourceId: string): Promise<DirectStreamInfo> {
    return {
      url: `https://cdn.example.test/${sourceId}.m4a`,
      contentType: "audio/mp4",
    };
  }

  async openStreamProxy(sourceId: string): Promise<MusicStreamResult> {
    const data = Buffer.from(`PROXY-${sourceId}`, "utf8");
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
    const payload = Buffer.from(`CACHED-PLAYLIST-AUDIO-${sourceId}`, "utf8");
    await fsp.mkdir(path.dirname(targetPath), { recursive: true });
    await fsp.writeFile(targetPath, payload);
    return {
      mimeType: "audio/mp4",
      fileSizeBytes: payload.length,
    };
  }
}

describe("Playlists API (/api/playlists HTTP seam)", () => {
  const createdEmails: string[] = [];
  const createdTrackIds: string[] = [];
  const createdPlaylistIds: string[] = [];

  async function registerUser(app: ReturnType<typeof createApp>, label: string) {
    const email = `playlist-test-${label}-${randomUUID()}@example.com`;
    createdEmails.push(email);
    const agent = request.agent(app);
    const res = await agent.post("/api/auth/register").send({
      email,
      password: "secret-password",
      displayName: `User ${label}`,
    });
    expect(res.status).toBe(201);
    return { agent, userId: res.body.user.id as string };
  }

  async function insertTrack(overrides: Partial<typeof tracks.$inferInsert> = {}) {
    const sourceType = overrides.sourceType ?? "youtube";
    const sourceId =
      sourceType === "youtube"
        ? (overrides.sourceId ?? `yt${randomUUID().replace(/-/g, "").slice(0, 10)}`)
        : null;
    const [inserted] = await db!
      .insert(tracks)
      .values({
        sourceType,
        sourceId,
        title: "Bài hát thử nghiệm",
        artist: "Nghệ sĩ Demo",
        durationSec: 210,
        thumbnailUrl:
          sourceType === "youtube" && sourceId
            ? `https://i.ytimg.com/vi/${sourceId}/hqdefault.jpg`
            : null,
        storageKey:
          sourceType === "upload" ? `uploads/test/${randomUUID()}.mp3` : (overrides.storageKey ?? null),
        mimeType: sourceType === "upload" ? "audio/mpeg" : null,
        fileSizeBytes: sourceType === "upload" ? 1024 : null,
        cacheStatus: sourceType === "upload" ? "cached" : "none",
        uploadedBy: null,
        ...overrides,
      })
      .returning();

    createdTrackIds.push(inserted!.id);
    return inserted!;
  }

  afterEach(async () => {
    if (db && createdPlaylistIds.length > 0) {
      await db.delete(playlists).where(inArray(playlists.id, createdPlaylistIds));
      createdPlaylistIds.length = 0;
    }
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

  it("requires authentication and validates input and UUID params", async () => {
    const app = createApp({
      storageProvider: new InMemoryStorageProvider(),
      musicProvider: new FakePlaylistMusicProvider(),
    });

    expect((await request(app).get("/api/playlists")).status).toBe(401);
    expect((await request(app).post("/api/playlists").send({ name: "Nhạc Chill" })).status).toBe(
      401
    );

    const { agent } = await registerUser(app, "auth");

    const invalidCreate = await agent.post("/api/playlists").send({ name: "   " });
    expect(invalidCreate.status).toBe(400);

    const invalidId = await agent.get("/api/playlists/not-a-uuid");
    expect(invalidId.status).toBe(400);

    const notFound = await agent.get(`/api/playlists/${randomUUID()}`);
    expect(notFound.status).toBe(404);
  });

  it("enforces owner-only CRUD across users and deletes cleanly", async () => {
    const app = createApp({
      storageProvider: new InMemoryStorageProvider(),
      musicProvider: new FakePlaylistMusicProvider(),
    });

    const { agent: alice } = await registerUser(app, "alice");
    const { agent: bob } = await registerUser(app, "bob");

    // Alice creates a playlist
    const createRes = await alice.post("/api/playlists").send({
      name: "Nhạc làm việc",
      description: "Tuyển tập nhẹ nhàng",
    });
    expect(createRes.status).toBe(201);
    const created = playlistResponseSchema.parse(createRes.body).playlist;
    createdPlaylistIds.push(created.id);
    expect(created.name).toBe("Nhạc làm việc");
    expect(created.description).toBe("Tuyển tập nhẹ nhàng");
    expect(created.trackCount).toBe(0);
    expect(created.coverUrl).toBeNull();

    // Alice sees it in GET /api/playlists; Bob does not
    const aliceList = playlistsListResponseSchema.parse((await alice.get("/api/playlists")).body);
    expect(aliceList.playlists.some((p) => p.id === created.id)).toBe(true);

    const bobList = playlistsListResponseSchema.parse((await bob.get("/api/playlists")).body);
    expect(bobList.playlists.some((p) => p.id === created.id)).toBe(false);

    // Bob is forbidden from reading, updating, deleting, or mutating tracks on Alice's playlist
    expect((await bob.get(`/api/playlists/${created.id}`)).status).toBe(403);
    expect(
      (await bob.patch(`/api/playlists/${created.id}`).send({ name: "Chiếm quyền" })).status
    ).toBe(403);
    expect((await bob.delete(`/api/playlists/${created.id}`)).status).toBe(403);
    expect(
      (await bob.post(`/api/playlists/${created.id}/tracks`).send({ trackId: randomUUID() })).status
    ).toBe(403);
    expect(
      (await bob.delete(`/api/playlists/${created.id}/tracks/${randomUUID()}`)).status
    ).toBe(403);
    expect(
      (await bob.patch(`/api/playlists/${created.id}/tracks/reorder`).send({ trackIds: [] })).status
    ).toBe(403);

    // Alice renames and edits description
    const patchRes = await alice.patch(`/api/playlists/${created.id}`).send({
      name: "Focus Tối Muộn",
      description: "Lo-fi & Acoustic",
    });
    expect(patchRes.status).toBe(200);
    const updated = playlistResponseSchema.parse(patchRes.body).playlist;
    expect(updated.name).toBe("Focus Tối Muộn");
    expect(updated.description).toBe("Lo-fi & Acoustic");

    // Alice deletes playlist
    const delRes = await alice.delete(`/api/playlists/${created.id}`);
    expect(delRes.status).toBe(200);
    expect(deletePlaylistResponseSchema.parse(delRes.body)).toEqual({ ok: true, id: created.id });

    expect((await alice.get(`/api/playlists/${created.id}`)).status).toBe(404);
  });

  it("prevents duplicate tracks (409), blocks foreign uploads, and triggers immediate background cache for uncached YouTube tracks", async () => {
    const fakeStorage = new InMemoryStorageProvider();
    const fakeMusic = new FakePlaylistMusicProvider();
    const cacheManager = createCacheManager({
      storageProvider: fakeStorage,
      musicProvider: fakeMusic,
    });
    const app = createApp({
      storageProvider: fakeStorage,
      musicProvider: fakeMusic,
      cacheManager,
    });

    const { agent: alice, userId: aliceId } = await registerUser(app, "alice-tracks");
    const { userId: bobId } = await registerUser(app, "bob-upload");

    const createRes = await alice.post("/api/playlists").send({ name: "Yêu thích mới" });
    const playlist = playlistResponseSchema.parse(createRes.body).playlist;
    createdPlaylistIds.push(playlist.id);

    const ytTrack = await insertTrack({
      sourceType: "youtube",
      title: "Bài YouTube Chưa Cache",
      cacheStatus: "none",
      storageKey: null,
    });

    const aliceUpload = await insertTrack({
      sourceType: "upload",
      title: "Nhạc Cá Nhân Alice",
      uploadedBy: aliceId,
    });

    const bobUpload = await insertTrack({
      sourceType: "upload",
      title: "Nhạc Riêng Tư Bob",
      uploadedBy: bobId,
    });

    // Adding non-existent track -> 404
    const missingTrackRes = await alice
      .post(`/api/playlists/${playlist.id}/tracks`)
      .send({ trackId: randomUUID() });
    expect(missingTrackRes.status).toBe(404);

    // Adding Bob's private upload -> 403
    const foreignUploadRes = await alice
      .post(`/api/playlists/${playlist.id}/tracks`)
      .send({ trackId: bobUpload.id });
    expect(foreignUploadRes.status).toBe(403);

    // Adding uncached YouTube track -> 201 + immediate background cache trigger
    const addYtRes = await alice
      .post(`/api/playlists/${playlist.id}/tracks`)
      .send({ trackId: ytTrack.id });
    expect(addYtRes.status).toBe(201);
    const detailAfterYt = playlistDetailResponseSchema.parse(addYtRes.body).playlist;
    expect(detailAfterYt.trackCount).toBe(1);
    expect(detailAfterYt.coverUrl).toBe(ytTrack.thumbnailUrl);
    expect(detailAfterYt.tracks[0]?.id).toBe(ytTrack.id);
    expect(detailAfterYt.tracks[0]?.position).toBe(0);

    // Wait for background cache triggered automatically by adding to playlist
    await cacheManager.waitForIdle(ytTrack.id);
    expect(fakeMusic.downloadCalls).toEqual([ytTrack.sourceId]);

    const [cachedTrackRow] = await db!.select().from(tracks).where(eq(tracks.id, ytTrack.id));
    expect(cachedTrackRow?.cacheStatus).toBe("cached");
    expect(cachedTrackRow?.storageKey).toBe(`tracks/youtube/${ytTrack.sourceId}.m4a`);

    // Duplicate track rejection -> 409
    const dupRes = await alice
      .post(`/api/playlists/${playlist.id}/tracks`)
      .send({ trackId: ytTrack.id });
    expect(dupRes.status).toBe(409);

    // Add Alice's uploaded track -> position 1
    const addUploadRes = await alice
      .post(`/api/playlists/${playlist.id}/tracks`)
      .send({ trackId: aliceUpload.id });
    expect(addUploadRes.status).toBe(201);
    const detailAfterUpload = playlistDetailResponseSchema.parse(addUploadRes.body).playlist;
    expect(detailAfterUpload.trackCount).toBe(2);
    expect(detailAfterUpload.tracks.map((t) => [t.id, t.position])).toEqual([
      [ytTrack.id, 0],
      [aliceUpload.id, 1],
    ]);

    // GET /api/playlists includes trackCount and derived coverUrl
    const listRes = playlistsListResponseSchema.parse((await alice.get("/api/playlists")).body);
    const listed = listRes.playlists.find((p) => p.id === playlist.id);
    expect(listed?.trackCount).toBe(2);
    expect(listed?.coverUrl).toBe(ytTrack.thumbnailUrl);
  });

  it("reorders tracks in a transaction, rejects mismatched trackIds, and compacts positions on delete", async () => {
    const app = createApp({
      storageProvider: new InMemoryStorageProvider(),
      musicProvider: new FakePlaylistMusicProvider(),
    });

    const { agent: alice, userId } = await registerUser(app, "alice-order");

    const createRes = await alice.post("/api/playlists").send({ name: "Thứ tự chuẩn" });
    const playlist = playlistResponseSchema.parse(createRes.body).playlist;
    createdPlaylistIds.push(playlist.id);

    const t1 = await insertTrack({
      sourceType: "upload",
      title: "Track 1",
      uploadedBy: userId,
    });
    const t2 = await insertTrack({
      sourceType: "upload",
      title: "Track 2",
      uploadedBy: userId,
    });
    const t3 = await insertTrack({
      sourceType: "youtube",
      title: "Track 3",
      cacheStatus: "cached",
      storageKey: `tracks/youtube/cached-${randomUUID()}.m4a`,
    });

    await alice.post(`/api/playlists/${playlist.id}/tracks`).send({ trackId: t1.id });
    await alice.post(`/api/playlists/${playlist.id}/tracks`).send({ trackId: t2.id });
    await alice.post(`/api/playlists/${playlist.id}/tracks`).send({ trackId: t3.id });

    // Reject invalid reorder sets (missing, extra, or duplicate IDs)
    expect(
      (
        await alice
          .patch(`/api/playlists/${playlist.id}/tracks/reorder`)
          .send({ trackIds: [t1.id, t2.id] })
      ).status
    ).toBe(400);

    expect(
      (
        await alice
          .patch(`/api/playlists/${playlist.id}/tracks/reorder`)
          .send({ trackIds: [t1.id, t1.id, t3.id] })
      ).status
    ).toBe(400);

    // Valid reorder: [t3, t1, t2]
    const reorderRes = await alice
      .patch(`/api/playlists/${playlist.id}/tracks/reorder`)
      .send({ trackIds: [t3.id, t1.id, t2.id] });
    expect(reorderRes.status).toBe(200);
    const reordered = playlistDetailResponseSchema.parse(reorderRes.body).playlist;
    expect(reordered.tracks.map((t) => [t.id, t.position])).toEqual([
      [t3.id, 0],
      [t1.id, 1],
      [t2.id, 2],
    ]);
    // Derived coverUrl now comes from t3 (new first track)
    expect(reordered.coverUrl).toBe(t3.thumbnailUrl);

    // Verify persistence via GET /api/playlists/:id
    const fetched = playlistDetailResponseSchema.parse(
      (await alice.get(`/api/playlists/${playlist.id}`)).body
    ).playlist;
    expect(fetched.tracks.map((t) => [t.id, t.position])).toEqual([
      [t3.id, 0],
      [t1.id, 1],
      [t2.id, 2],
    ]);

    // Remove middle track (t1) and verify compaction: [t3: 0, t2: 1]
    const removeRes = await alice.delete(`/api/playlists/${playlist.id}/tracks/${t1.id}`);
    expect(removeRes.status).toBe(200);
    const afterRemove = playlistDetailResponseSchema.parse(removeRes.body).playlist;
    expect(afterRemove.trackCount).toBe(2);
    expect(afterRemove.tracks.map((t) => [t.id, t.position])).toEqual([
      [t3.id, 0],
      [t2.id, 1],
    ]);

    // Removing a track not in playlist -> 404
    expect((await alice.delete(`/api/playlists/${playlist.id}/tracks/${t1.id}`)).status).toBe(404);
  }, 30000);

  it("imports a YouTube playlist into a new or existing playlist, skips duplicates, preserves order, caps at 100, and skips bulk background caching", async () => {
    const fakeStorage = new InMemoryStorageProvider();
    const fakeMusic = new FakePlaylistMusicProvider();
    const cacheManager = createCacheManager({
      storageProvider: fakeStorage,
      musicProvider: fakeMusic,
    });
    const app = createApp({
      storageProvider: fakeStorage,
      musicProvider: fakeMusic,
      cacheManager,
    });

    const uniqueSuffix = randomUUID().replace(/-/g, "").slice(0, 8);
    const srcA = `impA_${uniqueSuffix}`;
    const srcB = `impB_${uniqueSuffix}`;
    const srcC = `impC_${uniqueSuffix}`;
    const srcD = `impD_${uniqueSuffix}`;

    const mkEntry = (sourceId: string, title: string, durationSec = 190) => ({
      sourceId,
      title,
      artist: "Nghệ sĩ Nhập",
      durationSec,
      thumbnailUrl: `https://i.ytimg.com/vi/${sourceId}/hqdefault.jpg`,
      webpageUrl: `https://www.youtube.com/watch?v=${sourceId}`,
    });

    // Unauthenticated rejected
    expect(
      (
        await request(app)
          .post("/api/playlists/import-youtube")
          .send({ url: "https://www.youtube.com/playlist?list=PL_IMPORT_1" })
      ).status
    ).toBe(401);

    const { agent: alice } = await registerUser(app, "alice-import");
    const { agent: bob } = await registerUser(app, "bob-import");

    // Invalid URL rejected without hitting musicProvider
    const badUrlRes = await alice
      .post("/api/playlists/import-youtube")
      .send({ url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" });
    expect(badUrlRes.status).toBe(400);
    expect(fakeMusic.resolvePlaylistCalls).toHaveLength(0);

    // Pre-existing cached track matching srcA should be reused (and keep cacheStatus/storageKey)
    const existingTrack = await insertTrack({
      sourceType: "youtube",
      sourceId: srcA,
      title: "Bài A cũ",
      artist: "Ca sĩ cũ",
      durationSec: 215,
      cacheStatus: "cached",
      storageKey: `tracks/youtube/${srcA}.m4a`,
    });

    const bobPlaylistRes = await bob.post("/api/playlists").send({ name: "Playlist Bob" });
    const bobPlaylist = playlistResponseSchema.parse(bobPlaylistRes.body).playlist;
    createdPlaylistIds.push(bobPlaylist.id);

    // Foreign targetPlaylistId -> 403 before calling musicProvider
    const forbiddenTargetRes = await alice.post("/api/playlists/import-youtube").send({
      url: "https://www.youtube.com/playlist?list=PL_IMPORT_1",
      targetPlaylistId: bobPlaylist.id,
    });
    expect(forbiddenTargetRes.status).toBe(403);
    expect(fakeMusic.resolvePlaylistCalls).toHaveLength(0);

    // Non-existent targetPlaylistId -> 404 before calling musicProvider
    const missingTargetRes = await alice.post("/api/playlists/import-youtube").send({
      url: "https://www.youtube.com/playlist?list=PL_IMPORT_1",
      targetPlaylistId: randomUUID(),
    });
    expect(missingTargetRes.status).toBe(404);
    expect(fakeMusic.resolvePlaylistCalls).toHaveLength(0);

    // Provider failure -> 503 STREAM_UNAVAILABLE
    const failUrl = "https://www.youtube.com/playlist?list=PL_FAIL";
    fakeMusic.failPlaylistUrls.add(failUrl);
    const failRes = await alice.post("/api/playlists/import-youtube").send({ url: failUrl });
    expect(failRes.status).toBe(503);
    expect(failRes.body.code).toBe(STREAM_UNAVAILABLE);

    // Import into a NEW playlist with duplicate srcA inside batch (srcB, srcA, srcB, srcC)
    fakeMusic.playlistFixtures.set("PL_IMPORT_NEW", {
      playlistId: "PL_IMPORT_NEW",
      title: "Tuyển tập YouTube gốc",
      description: "Mô tả từ YouTube",
      entries: [
        mkEntry(srcB, "Bài B", 180),
        mkEntry(srcA, "Bài A mới", 0), // duration 0 must not overwrite existing 215
        mkEntry(srcB, "Bài B trùng", 180),
        mkEntry(srcC, "Bài C", 220),
      ],
      truncated: false,
    });

    const createImportRes = await alice.post("/api/playlists/import-youtube").send({
      url: "https://music.youtube.com/playlist?list=PL_IMPORT_NEW",
    });
    expect(createImportRes.status).toBe(201);
    const createImport = importYouTubePlaylistResponseSchema.parse(createImportRes.body);
    createdPlaylistIds.push(createImport.playlist.id);
    for (const track of createImport.playlist.tracks) {
      if (!createdTrackIds.includes(track.id)) {
        createdTrackIds.push(track.id);
      }
    }

    expect(createImport.playlist.name).toBe("Tuyển tập YouTube gốc");
    expect(createImport.playlist.description).toBe("Mô tả từ YouTube");
    expect(createImport.importedCount).toBe(3);
    expect(createImport.skippedCount).toBe(1);
    expect(createImport.truncated).toBe(false);
    expect(createImport.playlist.tracks.map((t) => [t.sourceId, t.position])).toEqual([
      [srcB, 0],
      [srcA, 1],
      [srcC, 2],
    ]);

    // Existing track row reused and cacheStatus/storageKey/durationSec preserved
    const reusedTrack = createImport.playlist.tracks.find((t) => t.sourceId === srcA);
    expect(reusedTrack?.id).toBe(existingTrack.id);
    expect(reusedTrack?.cacheStatus).toBe("cached");
    expect(reusedTrack?.isCached).toBe(true);
    expect(reusedTrack?.durationSec).toBe(215);

    // NO bulk background cache triggered for uncached tracks (srcB, srcC)
    expect(fakeMusic.downloadCalls).toEqual([]);
    expect(cacheManager.isCaching(createImport.playlist.tracks[0]!.id)).toBe(false);

    // Append into EXISTING playlist (custom name ignored, skips srcA & srcC already in playlist, adds srcD)
    fakeMusic.playlistFixtures.set("PL_IMPORT_APPEND", {
      playlistId: "PL_IMPORT_APPEND",
      title: "Không ghi đè tên",
      description: null,
      entries: [
        mkEntry(srcC, "Bài C", 220),
        mkEntry(srcD, "Bài D", 240),
        mkEntry(srcA, "Bài A", 215),
        mkEntry(srcD, "Bài D lặp", 240),
      ],
      truncated: false,
    });

    const appendRes = await alice.post("/api/playlists/import-youtube").send({
      url: "https://www.youtube.com/playlist?list=PL_IMPORT_APPEND",
      name: "Tên không dùng",
      targetPlaylistId: createImport.playlist.id,
    });
    expect(appendRes.status).toBe(200);
    const appendImport = importYouTubePlaylistResponseSchema.parse(appendRes.body);
    for (const track of appendImport.playlist.tracks) {
      if (!createdTrackIds.includes(track.id)) {
        createdTrackIds.push(track.id);
      }
    }
    expect(appendImport.playlist.name).toBe("Tuyển tập YouTube gốc");
    expect(appendImport.importedCount).toBe(1);
    expect(appendImport.skippedCount).toBe(3);
    expect(appendImport.truncated).toBe(false);
    expect(appendImport.playlist.tracks.map((t) => [t.sourceId, t.position])).toEqual([
      [srcB, 0],
      [srcA, 1],
      [srcC, 2],
      [srcD, 3],
    ]);
    expect(fakeMusic.downloadCalls).toEqual([]);

    // 100-track cap and truncated flag
    const largeEntries = Array.from({ length: MAX_IMPORT_PLAYLIST_TRACKS + 5 }, (_, idx) =>
      mkEntry(`cap_${uniqueSuffix}_${idx}`, `Bài ${idx + 1}`, 180)
    );
    fakeMusic.playlistFixtures.set("PL_IMPORT_CAP", {
      playlistId: "PL_IMPORT_CAP",
      title: "Playlist 105 bài",
      description: null,
      entries: largeEntries,
      truncated: false,
    });

    const capRes = await alice.post("/api/playlists/import-youtube").send({
      url: "https://www.youtube.com/playlist?list=PL_IMPORT_CAP",
      name: "Playlist Giới Hạn",
    });
    expect(capRes.status).toBe(201);
    const capImport = importYouTubePlaylistResponseSchema.parse(capRes.body);
    createdPlaylistIds.push(capImport.playlist.id);
    for (const track of capImport.playlist.tracks) {
      if (!createdTrackIds.includes(track.id)) {
        createdTrackIds.push(track.id);
      }
    }
    expect(capImport.playlist.name).toBe("Playlist Giới Hạn");
    expect(capImport.importedCount).toBe(MAX_IMPORT_PLAYLIST_TRACKS);
    expect(capImport.skippedCount).toBe(0);
    expect(capImport.truncated).toBe(true);
    expect(capImport.playlist.trackCount).toBe(MAX_IMPORT_PLAYLIST_TRACKS);
    expect(capImport.playlist.tracks[0]?.sourceId).toBe(`cap_${uniqueSuffix}_0`);
    expect(capImport.playlist.tracks[99]?.sourceId).toBe(`cap_${uniqueSuffix}_99`);
    expect(fakeMusic.downloadCalls).toEqual([]);
  }, 30000);
});
