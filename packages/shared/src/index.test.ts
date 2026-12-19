import { describe, expect, it } from "vitest";
import {
  ALLOWED_AUDIO_EXTENSIONS,
  CACHE_THRESHOLD_SECONDS,
  MAX_IMPORT_PLAYLIST_TRACKS,
  MAX_UPLOAD_SIZE_BYTES,
  STREAM_UNAVAILABLE,
  cacheTriggerResponseSchema,
  computeCacheThresholdSec,
  extractYouTubePlaylistId,
  extractYouTubeVideoId,
  healthResponseSchema,
  importYouTubePlaylistInputSchema,
  importYouTubePlaylistResponseSchema,
  isAllowedAudioExtension,
  registerInputSchema,
  relatedTracksResponseSchema,
  relatedTracksSourceSchema,
  resolveYouTubeInputSchema,
  searchCandidateSchema,
  searchResponseSchema,
  streamUnavailableErrorSchema,
  trackListResponseSchema,
  trackResponseSchema,
  uploadTrackMetadataSchema,
  uploadTrackResponseSchema,
} from "./index.js";

describe("computeCacheThresholdSec", () => {
  it("returns 0 for non-positive or invalid durations", () => {
    expect(computeCacheThresholdSec(0)).toBe(0);
    expect(computeCacheThresholdSec(-10)).toBe(0);
    expect(computeCacheThresholdSec(Number.NaN)).toBe(0);
  });

  it("returns 50% duration for tracks shorter than 90 seconds", () => {
    expect(computeCacheThresholdSec(60)).toBe(30);
    expect(computeCacheThresholdSec(89)).toBe(44);
  });

  it("returns 60 seconds for tracks >= 90 seconds", () => {
    expect(computeCacheThresholdSec(90)).toBe(CACHE_THRESHOLD_SECONDS);
    expect(computeCacheThresholdSec(240)).toBe(60);
  });
});

describe("shared Zod schemas", () => {
  it("validates register input", () => {
    const parsed = registerInputSchema.parse({
      email: "user@example.com",
      password: "secret123",
      displayName: "Duc",
    });
    expect(parsed.email).toBe("user@example.com");
  });

  it("validates health response", () => {
    const parsed = healthResponseSchema.parse({
      status: "ok",
      service: "musound-api",
      storageProvider: "local",
      databaseConfigured: false,
      timestamp: new Date().toISOString(),
    });
    expect(parsed.status).toBe("ok");
  });

  it("validates allowed audio extensions and max upload limit", () => {
    expect(ALLOWED_AUDIO_EXTENSIONS).toEqual([".mp3", ".m4a", ".flac", ".wav"]);
    expect(MAX_UPLOAD_SIZE_BYTES).toBe(50 * 1024 * 1024);

    expect(isAllowedAudioExtension("song.mp3")).toBe(true);
    expect(isAllowedAudioExtension("TRACK.FLAC")).toBe(true);
    expect(isAllowedAudioExtension("demo.m4a")).toBe(true);
    expect(isAllowedAudioExtension("clip.wav")).toBe(true);
    expect(isAllowedAudioExtension("virus.exe")).toBe(false);
    expect(isAllowedAudioExtension("cover.png")).toBe(false);
    expect(isAllowedAudioExtension("no-extension")).toBe(false);
  });

  it("validates upload track metadata, upload response, and track list response", () => {
    const meta = uploadTrackMetadataSchema.parse({
      title: "  Nàng Thơ  ",
      artist: "Hoàng Dũng",
      durationSec: "254",
    });
    expect(meta).toEqual({
      title: "Nàng Thơ",
      artist: "Hoàng Dũng",
      durationSec: 254,
    });

    const sampleTrack = {
      id: "11111111-1111-4111-8111-111111111111",
      sourceType: "upload" as const,
      sourceId: null,
      title: "Nàng Thơ",
      artist: "Hoàng Dũng",
      durationSec: 254,
      thumbnailUrl: null,
      cacheStatus: "cached" as const,
      isCached: true,
      mimeType: "audio/mpeg",
      fileSizeBytes: 4200000,
      createdAt: "2026-12-18T00:00:00.000Z",
    };

    expect(uploadTrackResponseSchema.parse({ track: sampleTrack }).track.id).toBe(sampleTrack.id);
    expect(trackResponseSchema.parse({ track: sampleTrack }).track.id).toBe(sampleTrack.id);
    expect(
      cacheTriggerResponseSchema.parse({ accepted: true, track: sampleTrack }).accepted
    ).toBe(true);
    expect(trackListResponseSchema.parse({ tracks: [sampleTrack] }).tracks).toHaveLength(1);
  });

  it("validates YouTube search candidates, resolve URLs, and STREAM_UNAVAILABLE schema", () => {
    expect(STREAM_UNAVAILABLE).toBe("STREAM_UNAVAILABLE");

    const candidate = searchCandidateSchema.parse({
      sourceId: "dQw4w9WgXcQ",
      title: "Nơi Này Có Anh",
      artist: "Sơn Tùng M-TP",
      durationSec: 278,
      thumbnailUrl: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
      webpageUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    });
    const searchRes = searchResponseSchema.parse({
      query: "nơi này có anh",
      cached: false,
      candidates: [candidate],
    });
    expect(searchRes.candidates).toHaveLength(1);

    expect(extractYouTubeVideoId("https://www.youtube.com/watch?v=dQw4w9WgXcQ")).toBe("dQw4w9WgXcQ");
    expect(extractYouTubeVideoId("https://youtu.be/dQw4w9WgXcQ?t=12")).toBe("dQw4w9WgXcQ");
    expect(extractYouTubeVideoId("https://music.youtube.com/watch?v=abc_123-XYZ")).toBe("abc_123-XYZ");
    expect(extractYouTubeVideoId("https://www.youtube.com/shorts/shortId99")).toBe("shortId99");
    expect(extractYouTubeVideoId("https://example.com/watch?v=dQw4w9WgXcQ")).toBeNull();
    expect(extractYouTubeVideoId("sơn tùng m-tp")).toBeNull();

    expect(
      resolveYouTubeInputSchema.parse({ url: "https://youtu.be/dQw4w9WgXcQ" }).url
    ).toBe("https://youtu.be/dQw4w9WgXcQ");
    expect(() => resolveYouTubeInputSchema.parse({ url: "https://vimeo.com/123" })).toThrow();

    const unavailable = streamUnavailableErrorSchema.parse({
      code: STREAM_UNAVAILABLE,
      message: "Không thể trích xuất luồng phát trực tiếp",
    });
    expect(unavailable.code).toBe("STREAM_UNAVAILABLE");
  });

  it("validates YouTube playlist import constant, URL extractor, and schemas", () => {
    expect(MAX_IMPORT_PLAYLIST_TRACKS).toBe(100);

    expect(
      extractYouTubePlaylistId("https://www.youtube.com/playlist?list=PLrAXtmErZgOeiKm4sgNOknGvNjby9efdf")
    ).toBe("PLrAXtmErZgOeiKm4sgNOknGvNjby9efdf");
    expect(
      extractYouTubePlaylistId("https://music.youtube.com/playlist?list=OLAK5uy_nABC123-xyz")
    ).toBe("OLAK5uy_nABC123-xyz");
    expect(
      extractYouTubePlaylistId("https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL_abc-123&index=2")
    ).toBe("PL_abc-123");
    expect(
      extractYouTubePlaylistId("https://m.youtube.com/watch?v=dQw4w9WgXcQ&list=RDdQw4w9WgXcQ")
    ).toBe("RDdQw4w9WgXcQ");
    expect(
      extractYouTubePlaylistId("https://youtu.be/dQw4w9WgXcQ?list=PLxyz789")
    ).toBe("PLxyz789");
    expect(extractYouTubePlaylistId("https://www.youtube.com/watch?v=dQw4w9WgXcQ")).toBeNull();
    expect(extractYouTubePlaylistId("https://www.youtube.com/playlist?list=")).toBeNull();
    expect(extractYouTubePlaylistId("https://example.com/playlist?list=PL12345")).toBeNull();
    expect(extractYouTubePlaylistId("not a url")).toBeNull();

    const parsedInput = importYouTubePlaylistInputSchema.parse({
      url: "https://music.youtube.com/playlist?list=PL12345",
      name: "  Nhạc Đường Dài  ",
    });
    expect(parsedInput).toEqual({
      url: "https://music.youtube.com/playlist?list=PL12345",
      name: "Nhạc Đường Dài",
    });
    expect(
      importYouTubePlaylistInputSchema.parse({
        url: "https://www.youtube.com/playlist?list=PL12345",
        targetPlaylistId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      }).targetPlaylistId
    ).toBe("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
    expect(() =>
      importYouTubePlaylistInputSchema.parse({
        url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      })
    ).toThrow();
    expect(() =>
      importYouTubePlaylistInputSchema.parse({
        url: "https://www.youtube.com/playlist?list=PL12345",
        targetPlaylistId: "bad-id",
      })
    ).toThrow();

    const parsedResponse = importYouTubePlaylistResponseSchema.parse({
      playlist: {
        id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        userId: "99999999-9999-4999-8999-999999999999",
        name: "Nhạc Đường Dài",
        description: null,
        coverUrl: null,
        trackCount: 0,
        createdAt: "2026-12-19T00:00:00.000Z",
        updatedAt: "2026-12-19T00:00:00.000Z",
        tracks: [],
      },
      importedCount: 12,
      skippedCount: 3,
      truncated: true,
    });
    expect(parsedResponse.importedCount).toBe(12);
    expect(parsedResponse.skippedCount).toBe(3);
    expect(parsedResponse.truncated).toBe(true);
  });

  it("validates related tracks autoplay response schema and allowed sources", () => {
    expect(relatedTracksSourceSchema.parse("youtube_radio")).toBe("youtube_radio");
    expect(relatedTracksSourceSchema.parse("library_fallback")).toBe("library_fallback");
    expect(relatedTracksSourceSchema.parse("mixed")).toBe("mixed");
    expect(() => relatedTracksSourceSchema.parse("invalid_source")).toThrow();

    const parsed = relatedTracksResponseSchema.parse({
      seedTrackId: "11111111-1111-4111-8111-111111111111",
      source: "youtube_radio",
      tracks: [
        {
          id: "22222222-2222-4222-8222-222222222222",
          sourceType: "youtube",
          sourceId: "rel01",
          title: "Bài gợi ý",
          artist: "Ca sĩ Demo",
          durationSec: 215,
          thumbnailUrl: "https://i.ytimg.com/vi/rel01/hqdefault.jpg",
          cacheStatus: "none",
          isCached: false,
          mimeType: null,
          fileSizeBytes: null,
          createdAt: "2026-12-19T00:00:00.000Z",
        },
      ],
    });
    expect(parsed.seedTrackId).toBe("11111111-1111-4111-8111-111111111111");
    expect(parsed.source).toBe("youtube_radio");
    expect(parsed.tracks).toHaveLength(1);

    expect(() =>
      relatedTracksResponseSchema.parse({
        seedTrackId: "not-a-uuid",
        source: "youtube_radio",
        tracks: [],
      })
    ).toThrow();
  });
});
