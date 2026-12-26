import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import {
  STREAM_UNAVAILABLE,
  searchResponseSchema,
  streamUnavailableErrorSchema,
  trackResponseSchema,
} from "@musound/shared";
import { inArray } from "drizzle-orm";
import request from "supertest";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "./app.js";
import { db, pool } from "./db/index.js";
import { tracks, users } from "./db/schema.js";
import {
  type DownloadedAudioResult,
  type DirectStreamInfo,
  type MusicProvider,
  type MusicStreamResult,
  type StreamProxyOptions,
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
    const data = Buffer.isBuffer(input.body) ? Buffer.from(input.body) : Buffer.alloc(0);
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

class FakeMusicProvider implements MusicProvider {
  searchCalls: string[] = [];
  resolveCalls: string[] = [];
  streamCalls: string[] = [];
  streamOptions: Array<StreamProxyOptions | undefined> = [];
  failStreamForIds = new Set<string>();
  streamPayloads = new Map<string, { data: Buffer; contentType: string }>();
  probeStream?: (sourceId: string) => Promise<{ contentType: string; contentLength?: number }>;

  async search(query: string) {
    this.searchCalls.push(query);
    return [
      {
        sourceId: "dQw4w9WgXcQ",
        title: `Kết quả cho ${query}`,
        artist: "Sơn Tùng M-TP",
        durationSec: 242,
        thumbnailUrl: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
        webpageUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      },
    ];
  }

  async resolveUrl(url: string) {
    this.resolveCalls.push(url);
    const idMatch = url.match(/(?:v=|youtu\.be\/)([A-Za-z0-9_-]+)/);
    const sourceId = idMatch?.[1] ?? "yt-default-id";
    return {
      sourceId,
      title: "Nơi Này Có Anh",
      artist: "Sơn Tùng M-TP",
      durationSec: 278,
      thumbnailUrl: `https://i.ytimg.com/vi/${sourceId}/hqdefault.jpg`,
      webpageUrl: `https://www.youtube.com/watch?v=${sourceId}`,
    };
  }

  async resolvePlaylist() {
    return {
      playlistId: "PL-yt-stub",
      title: "Stub Playlist",
      description: null,
      entries: [],
      truncated: false,
    };
  }

  async getRelated() {
    return [];
  }

  async getDirectStreamUrl(sourceId: string): Promise<DirectStreamInfo> {
    return {
      url: `https://cdn.example.test/${sourceId}.m4a`,
      contentType: "audio/mp4",
    };
  }

  async openStreamProxy(
    sourceId: string,
    rangeHeader?: string,
    options?: StreamProxyOptions
  ): Promise<MusicStreamResult> {
    this.streamCalls.push(sourceId);
    this.streamOptions.push(options);
    if (this.failStreamForIds.has(sourceId)) {
      throw new StreamUnavailableError("Luồng YouTube tạm thời không khả dụng");
    }
    const payload = this.streamPayloads.get(sourceId) ?? {
      data: Buffer.from(`STREAM-BYTES-${sourceId}`, "utf8"),
      contentType: "audio/mp4",
    };
    if (rangeHeader) {
      const match = /^bytes=(\d+)-(\d*)$/.exec(rangeHeader.trim());
      if (match) {
        const start = Number(match[1]);
        const end = match[2] ? Math.min(Number(match[2]), payload.data.length - 1) : payload.data.length - 1;
        if (start >= payload.data.length || start > end) {
          return {
            statusCode: 416,
            contentRange: `bytes */${payload.data.length}`,
            acceptRanges: "bytes",
            stream: Readable.from([]),
            contentType: payload.contentType,
          };
        }
        const slice = payload.data.subarray(start, end + 1);
        return {
          statusCode: 206,
          contentRange: `bytes ${start}-${end}/${payload.data.length}`,
          acceptRanges: "bytes",
          stream: Readable.from(slice),
          contentType: payload.contentType,
          contentLength: slice.length,
        };
      }
    }
    return {
      statusCode: 200,
      acceptRanges: "bytes",
      stream: Readable.from(payload.data),
      contentType: payload.contentType,
      contentLength: payload.data.length,
    };
  }

  async downloadLightweightAudio(): Promise<DownloadedAudioResult> {
    return { mimeType: "audio/mp4", fileSizeBytes: 1024 };
  }
}

describe("YouTube Search, Resolve & StreamProxy HTTP seam", () => {
  const createdEmails: string[] = [];
  const createdTrackIds: string[] = [];

  async function registerAuthenticatedAgent(app: ReturnType<typeof createApp>, label = "yt") {
    const email = `yt-test-${label}-${randomUUID()}@example.com`;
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

  it("requires authentication on search and resolve-youtube endpoints", async () => {
    const app = createApp({
      storageProvider: new InMemoryStorageProvider(),
      musicProvider: new FakeMusicProvider(),
    });

    const searchRes = await request(app).get("/api/search?q=sơn+tùng");
    expect(searchRes.status).toBe(401);

    const resolveRes = await request(app)
      .post("/api/tracks/resolve-youtube")
      .send({ url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" });
    expect(resolveRes.status).toBe(401);
  });

  it("GET /api/search validates q, returns normalized candidates, and caches results in LRU cache", async () => {
    const fakeMusic = new FakeMusicProvider();
    const app = createApp({
      storageProvider: new InMemoryStorageProvider(),
      musicProvider: fakeMusic,
    });
    const { agent } = await registerAuthenticatedAgent(app, "search");

    const invalid = await agent.get("/api/search?q=%20%20");
    expect(invalid.status).toBe(400);

    const first = await agent.get("/api/search").query({ q: "Nơi Này Có Anh" });
    expect(first.status).toBe(200);
    const parsedFirst = searchResponseSchema.parse(first.body);
    expect(parsedFirst.candidates).toHaveLength(1);
    expect(parsedFirst.candidates[0]?.sourceId).toBe("dQw4w9WgXcQ");
    expect(parsedFirst.cached).toBe(false);
    expect(fakeMusic.searchCalls).toHaveLength(1);

    // Repeat query with different casing/whitespace hits the 20-min LRU cache
    const second = await agent.get("/api/search").query({ q: "  nơi này có anh  " });
    expect(second.status).toBe(200);
    const parsedSecond = searchResponseSchema.parse(second.body);
    expect(parsedSecond.candidates).toEqual(parsedFirst.candidates);
    expect(parsedSecond.cached).toBe(true);
    expect(fakeMusic.searchCalls).toHaveLength(1);
  });

  it("GET /api/search separates cache keys by source/type and GET /api/search/suggestions validates & caps at 8", async () => {
    const fakeMusic = new FakeMusicProvider();
    const searchCatalog = vi.fn(async (q: string, opts?: { source?: string; type?: string }) => ({
      candidates: opts?.type === "album" ? [] : [
        {
          sourceId: `${opts?.source}-${opts?.type}`,
          title: `Result ${q}`,
          artist: "Artist",
          durationSec: 1200,
          thumbnailUrl: null,
          webpageUrl: `https://www.youtube.com/watch?v=${opts?.source}-${opts?.type}`,
        },
      ],
      collections: opts?.type === "album" ? [
        { kind: "album" as const, id: "MPREb_abc", title: "Demo Album", subtitle: "Artist", thumbnailUrl: null },
      ] : [],
    }));
    const getSearchSuggestions = vi.fn(async () => [
      "g1", "g2", "g3", "g4", "g5", "g6", "g7", "g8", "g9", "g1",
    ]);
    (fakeMusic as unknown as { searchCatalog: typeof searchCatalog }).searchCatalog = searchCatalog;
    (fakeMusic as unknown as { getSearchSuggestions: typeof getSearchSuggestions }).getSearchSuggestions = getSearchSuggestions;

    const app = createApp({
      storageProvider: new InMemoryStorageProvider(),
      musicProvider: fakeMusic,
    });
    const { agent } = await registerAuthenticatedAgent(app, "search-v5");

    const ytRes = await agent.get("/api/search").query({ q: "Live Show", source: "youtube" });
    expect(ytRes.status).toBe(200);
    expect(ytRes.body.source).toBe("youtube");
    expect(ytRes.body.type).toBe("video");
    expect(ytRes.body.candidates[0]?.durationSec).toBe(1200);

    const albRes = await agent.get("/api/search").query({ q: "Live Show", source: "ytmusic", type: "album" });
    expect(albRes.status).toBe(200);
    expect(albRes.body.source).toBe("ytmusic");
    expect(albRes.body.type).toBe("album");
    expect(albRes.body.collections).toHaveLength(1);
    expect(searchCatalog).toHaveBeenCalledTimes(2);

    const badSuggest = await agent.get("/api/search/suggestions?q=%20");
    expect(badSuggest.status).toBe(400);

    const sugRes = await agent.get("/api/search/suggestions").query({ q: "sơn", source: "ytmusic" });
    expect(sugRes.status).toBe(200);
    expect(sugRes.body.suggestions).toEqual(["g1", "g2", "g3", "g4", "g5", "g6", "g7", "g8"]);

    const sugCached = await agent.get("/api/search/suggestions").query({ q: "SƠN", source: "ytmusic" });
    expect(sugCached.status).toBe(200);
    expect(getSearchSuggestions).toHaveBeenCalledTimes(1);
  });

  it("POST /api/tracks/resolve-youtube validates URL, inserts YouTube track, and deduplicates by source_id", async () => {
    const fakeMusic = new FakeMusicProvider();
    const app = createApp({
      storageProvider: new InMemoryStorageProvider(),
      musicProvider: fakeMusic,
    });
    const { agent: alice } = await registerAuthenticatedAgent(app, "alice");
    const { agent: bob } = await registerAuthenticatedAgent(app, "bob");

    const badUrl = await alice
      .post("/api/tracks/resolve-youtube")
      .send({ url: "https://vimeo.com/123456" });
    expect(badUrl.status).toBe(400);

    const uniqueVideoId = `yt${randomUUID().replace(/-/g, "").slice(0, 10)}`;
    const firstResolve = await alice
      .post("/api/tracks/resolve-youtube")
      .send({ url: `https://www.youtube.com/watch?v=${uniqueVideoId}` });
    expect([200, 201]).toContain(firstResolve.status);

    const parsedFirst = trackResponseSchema.parse(firstResolve.body);
    createdTrackIds.push(parsedFirst.track.id);
    expect(parsedFirst.track.sourceType).toBe("youtube");
    expect(parsedFirst.track.sourceId).toBe(uniqueVideoId);
    expect(parsedFirst.track.cacheStatus).toBe("none");
    expect(parsedFirst.track.isCached).toBe(false);

    // Resolving the same video ID via short youtu.be link reuses the existing track row
    const secondResolve = await bob
      .post("/api/tracks/resolve-youtube")
      .send({ url: `https://youtu.be/${uniqueVideoId}?t=30` });
    expect(secondResolve.status).toBe(200);
    const parsedSecond = trackResponseSchema.parse(secondResolve.body);
    expect(parsedSecond.track.id).toBe(parsedFirst.track.id);
    expect(parsedSecond.track.sourceId).toBe(uniqueVideoId);
  });

  it("GET /api/tracks/:id/stream proxies uncached YouTube audio and returns 503 STREAM_UNAVAILABLE on extraction error", async () => {
    const fakeStorage = new InMemoryStorageProvider();
    const fakeMusic = new FakeMusicProvider();
    const app = createApp({ storageProvider: fakeStorage, musicProvider: fakeMusic });
    const { agent } = await registerAuthenticatedAgent(app, "stream");

    const videoId = `stream${randomUUID().replace(/-/g, "").slice(0, 8)}`;
    const audioPayload = Buffer.from("FAKE-M4A-AUDIO-STREAM-CHUNK-12345", "utf8");
    fakeMusic.streamPayloads.set(videoId, { data: audioPayload, contentType: "audio/mp4" });

    const resolved = await agent
      .post("/api/tracks/resolve-youtube")
      .send({ url: `https://www.youtube.com/watch?v=${videoId}` });
    expect([200, 201]).toContain(resolved.status);
    const trackId = resolved.body.track.id as string;
    createdTrackIds.push(trackId);

    const streamRes = await agent.get(`/api/tracks/${trackId}/stream`);
    expect(streamRes.status).toBe(200);
    expect(streamRes.headers["accept-ranges"]).toBe("bytes");
    expect(streamRes.headers["content-type"]).toContain("audio/mp4");
    expect(Buffer.from(streamRes.body).toString("utf8")).toBe(audioPayload.toString("utf8"));
    expect(fakeMusic.streamCalls).toEqual([videoId]);

    const rangeRes = await agent
      .get(`/api/tracks/${trackId}/stream`)
      .set("Range", "bytes=5-15");
    expect(rangeRes.status).toBe(206);
    expect(rangeRes.headers["accept-ranges"]).toBe("bytes");
    expect(rangeRes.headers["content-range"]).toBe(`bytes 5-15/${audioPayload.length}`);
    expect(Buffer.from(rangeRes.body).toString("utf8")).toBe(
      audioPayload.subarray(5, 16).toString("utf8")
    );

    const badRangeRes = await agent
      .get(`/api/tracks/${trackId}/stream`)
      .set("Range", "bytes=99999-");
    expect(badRangeRes.status).toBe(416);
    expect(badRangeRes.headers["content-range"]).toBe(`bytes */${audioPayload.length}`);

    // When extraction fails, backend returns 503 STREAM_UNAVAILABLE for IFrame fallback
    fakeMusic.failStreamForIds.add(videoId);
    const failedRes = await agent.get(`/api/tracks/${trackId}/stream`);
    expect(failedRes.status).toBe(503);
    const errPayload = streamUnavailableErrorSchema.parse(failedRes.body);
    expect(errPayload.code).toBe(STREAM_UNAVAILABLE);
    expect(errPayload.message.length).toBeGreaterThan(0);
  });

  it("GET /api/tracks/:id/stream prefers StorageProvider when YouTube track is already cached", async () => {
    const fakeStorage = new InMemoryStorageProvider();
    const fakeMusic = new FakeMusicProvider();
    const app = createApp({ storageProvider: fakeStorage, musicProvider: fakeMusic });
    const { agent } = await registerAuthenticatedAgent(app, "cached-yt");

    const videoId = `cached${randomUUID().replace(/-/g, "").slice(0, 8)}`;
    const storageKey = `youtube/${videoId}.m4a`;
    const cachedBytes = Buffer.from("CACHED-YT-STORAGE-BYTES", "utf8");
    await fakeStorage.putObject({
      key: storageKey,
      body: cachedBytes,
      contentType: "audio/mp4",
    });

    const [inserted] = await db!
      .insert(tracks)
      .values({
        sourceType: "youtube",
        sourceId: videoId,
        title: "Cached YouTube Song",
        artist: "Artist",
        durationSec: 200,
        storageKey,
        mimeType: "audio/mp4",
        cacheStatus: "cached",
      })
      .returning();
    createdTrackIds.push(inserted!.id);

    const streamRes = await agent.get(`/api/tracks/${inserted!.id}/stream`);
    expect(streamRes.status).toBe(200);
    expect(Buffer.from(streamRes.body).toString("utf8")).toBe(cachedBytes.toString("utf8"));
    expect(fakeMusic.streamCalls).toHaveLength(0);
  });

  it("HEAD /api/tracks/:id/stream?probe=1 uses probeStream() without invoking openStreamProxy()", async () => {
    const fakeStorage = new InMemoryStorageProvider();
    const fakeMusic = new FakeMusicProvider();
    const probedIds: string[] = [];
    const failProbeIds = new Set<string>();
    fakeMusic.probeStream = async (sourceId: string) => {
      probedIds.push(sourceId);
      if (failProbeIds.has(sourceId)) {
        throw new StreamUnavailableError("Probe failed");
      }
      return { contentType: "audio/webm", contentLength: 7777 };
    };

    const app = createApp({ storageProvider: fakeStorage, musicProvider: fakeMusic });
    const { agent } = await registerAuthenticatedAgent(app, "head-probe");

    const videoId = `probe${randomUUID().replace(/-/g, "").slice(0, 8)}`;
    const resolved = await agent
      .post("/api/tracks/resolve-youtube")
      .send({ url: `https://www.youtube.com/watch?v=${videoId}` });
    const trackId = resolved.body.track.id as string;
    createdTrackIds.push(trackId);

    const headOk = await agent.head(`/api/tracks/${trackId}/stream?probe=1`);
    expect(headOk.status).toBe(200);
    expect(headOk.headers["content-type"]).toContain("audio/webm");
    expect(headOk.headers["content-length"]).toBe("7777");
    expect(headOk.headers["accept-ranges"]).toBe("bytes");
    expect(probedIds).toEqual([videoId]);
    expect(fakeMusic.streamCalls).toHaveLength(0);

    failProbeIds.add(videoId);
    const headFail = await agent.head(`/api/tracks/${trackId}/stream?probe=1`);
    expect(headFail.status).toBe(503);
    expect(fakeMusic.streamCalls).toHaveLength(0);
  });

  it("GET /api/tracks/:id/stream enables preferAppleSafeM4a only for Apple/iOS Safari clients", async () => {
    const fakeStorage = new InMemoryStorageProvider();
    const fakeMusic = new FakeMusicProvider();
    const app = createApp({ storageProvider: fakeStorage, musicProvider: fakeMusic });
    const { agent } = await registerAuthenticatedAgent(app, "ios-ua");

    const videoId = `ios${randomUUID().replace(/-/g, "").slice(0, 8)}`;
    const resolved = await agent
      .post("/api/tracks/resolve-youtube")
      .send({ url: `https://www.youtube.com/watch?v=${videoId}` });
    const trackId = resolved.body.track.id as string;
    createdTrackIds.push(trackId);

    const iosRes = await agent
      .get(`/api/tracks/${trackId}/stream`)
      .set(
        "User-Agent",
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1"
      );
    expect(iosRes.status).toBe(200);
    expect(fakeMusic.streamOptions[0]).toEqual({ preferAppleSafeM4a: true });

    const chromeRes = await agent
      .get(`/api/tracks/${trackId}/stream`)
      .set(
        "User-Agent",
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
      );
    expect(chromeRes.status).toBe(200);
    expect(fakeMusic.streamOptions[1]).toBeUndefined();
  });

  it("POST /api/tracks/resolve-youtube uses provided candidate metadata without calling musicProvider.resolveUrl", async () => {
    const fakeStorage = new InMemoryStorageProvider();
    const fakeMusic = new FakeMusicProvider();
    const app = createApp({ storageProvider: fakeStorage, musicProvider: fakeMusic });
    const { agent } = await registerAuthenticatedAgent(app, "fast-resolve");

    const videoId = `meta${randomUUID().replace(/-/g, "").slice(0, 7)}`;
    const res = await agent.post("/api/tracks/resolve-youtube").send({
      url: `https://www.youtube.com/watch?v=${videoId}`,
      title: "Bài Hát Có Sẵn",
      artist: "Nghệ Sĩ Test",
      durationSec: 215,
      thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    });

    expect(res.status).toBe(201);
    const parsed = trackResponseSchema.parse(res.body);
    createdTrackIds.push(parsed.track.id);
    expect(parsed.track.sourceId).toBe(videoId);
    expect(parsed.track.title).toBe("Bài Hát Có Sẵn");
    expect(parsed.track.artist).toBe("Nghệ Sĩ Test");
    expect(parsed.track.durationSec).toBe(215);
    expect(fakeMusic.resolveCalls).toHaveLength(0);
  });
});
