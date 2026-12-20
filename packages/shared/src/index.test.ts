import { describe, expect, it } from "vitest";
import {
  ALLOWED_AUDIO_EXTENSIONS,
  CACHE_THRESHOLD_SECONDS,
  DESKTOP_CLIENT_HEADER,
  DESKTOP_CLIENT_VALUE,
  MAX_IMPORT_PLAYLIST_TRACKS,
  MAX_LYRICS_OFFSET_SEC,
  MAX_UPLOAD_SIZE_BYTES,
  STREAM_UNAVAILABLE,
  authResponseSchema,
  cacheTriggerResponseSchema,
  computeCacheThresholdSec,
  computeNonMusicDurationSec,
  computeSyncOffsetForLine,
  extractYouTubePlaylistId,
  extractYouTubeVideoId,
  findActiveLyricIndex,
  healthResponseSchema,
  importYouTubePlaylistInputSchema,
  importYouTubePlaylistResponseSchema,
  isAllowedAudioExtension,
  lyricLineSchema,
  lyricTimeToPlaybackTime,
  lyricsSourceSchema,
  lyricsStatusSchema,
  nonMusicSegmentSchema,
  normalizeNonMusicSegments,
  parseLrc,
  playbackTimeToLyricTime,
  registerInputSchema,
  relatedTracksResponseSchema,
  relatedTracksSourceSchema,
  resolveYouTubeInputSchema,
  searchCandidateSchema,
  searchResponseSchema,
  streamUnavailableErrorSchema,
  trackListResponseSchema,
  trackLyricsResponseSchema,
  trackLyricsSchema,
  trackResponseSchema,
  updateTrackLyricsOffsetInputSchema,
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

  it("validates authResponseSchema with optional desktop bearer token and header constants", () => {
    expect(DESKTOP_CLIENT_HEADER).toBe("x-musound-client");
    expect(DESKTOP_CLIENT_VALUE).toBe("desktop");

    const user = {
      id: "11111111-1111-4111-8111-111111111111",
      email: "desktop@example.com",
      displayName: "Desktop User",
      createdAt: "2026-12-18T00:00:00.000Z",
    };

    expect(authResponseSchema.parse({ user }).token).toBeUndefined();
    expect(authResponseSchema.parse({ user, token: "jwt.abc.def" }).token).toBe("jwt.abc.def");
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

describe("parseLrc", () => {
  it("parses timestamps, expands multi-timestamp lines, skips metadata/blanks, and sorts ascending", () => {
    const raw = [
      "[ar:Sơn Tùng M-TP]",
      "[ti:Nơi Này Có Anh]",
      "[offset:0]",
      "[01:05.5]Đoạn điệp khúc lặp lại",
      "[00:12.34][00:45.125]Cùng anh đi qua bao sóng gió",
      "[00:20]",
      "[00:22.00]   ",
      "Dòng không có mốc thời gian",
    ].join("\r\n");

    expect(parseLrc(raw)).toEqual([
      { timeSec: 12.34, text: "Cùng anh đi qua bao sóng gió" },
      { timeSec: 45.125, text: "Cùng anh đi qua bao sóng gió" },
      { timeSec: 65.5, text: "Đoạn điệp khúc lặp lại" },
    ]);
    expect(parseLrc("")).toEqual([]);
    expect(parseLrc(null)).toEqual([]);
    expect(parseLrc(undefined)).toEqual([]);
  });
});

describe("findActiveLyricIndex", () => {
  const sampleLines = [
    { timeSec: 5, text: "Dòng 1" },
    { timeSec: 12.5, text: "Dòng 2" },
    { timeSec: 20, text: "Dòng 3" },
  ];

  it("returns -1 for empty lines, non-finite time, or before first line", () => {
    expect(findActiveLyricIndex([], 10)).toBe(-1);
    expect(findActiveLyricIndex(sampleLines, Number.NaN)).toBe(-1);
    expect(findActiveLyricIndex(sampleLines, 4.99)).toBe(-1);
  });

  it("returns the index of the latest line whose timestamp is <= currentTimeSec", () => {
    expect(findActiveLyricIndex(sampleLines, 5)).toBe(0);
    expect(findActiveLyricIndex(sampleLines, 12.4)).toBe(0);
    expect(findActiveLyricIndex(sampleLines, 12.5)).toBe(1);
    expect(findActiveLyricIndex(sampleLines, 19.99)).toBe(1);
    expect(findActiveLyricIndex(sampleLines, 20)).toBe(2);
    expect(findActiveLyricIndex(sampleLines, 999)).toBe(2);
  });
});

describe("lyrics schemas", () => {
  it("validates all 4 lyrics statuses and response payload", () => {
    expect(lyricsStatusSchema.options).toEqual(["synced", "plain", "instrumental", "not_found"]);
    expect(lyricsSourceSchema.parse("lrclib")).toBe("lrclib");
    expect(lyricLineSchema.parse({ timeSec: 12.5, text: "Xin chào" })).toEqual({
      timeSec: 12.5,
      text: "Xin chào",
    });

    const synced = trackLyricsSchema.parse({
      trackId: "11111111-1111-4111-8111-111111111111",
      status: "synced",
      syncedLyrics: "[00:05.00]Xin chào",
      plainLyrics: "Xin chào",
      lines: [{ timeSec: 5, text: "Xin chào" }],
      source: "lrclib",
      fetchedAt: "2026-12-19T00:00:00.000Z",
    });
    expect(trackLyricsResponseSchema.parse({ lyrics: synced }).lyrics.status).toBe("synced");

    expect(() =>
      trackLyricsSchema.parse({
        ...synced,
        status: "unknown",
      })
    ).toThrow();

    expect(synced.offsetSec).toBe(0);
    expect(synced.nonMusicSegments).toEqual([]);
    expect(nonMusicSegmentSchema.parse({ startSec: 0, endSec: 18.5 })).toEqual({
      startSec: 0,
      endSec: 18.5,
    });
    expect(() => nonMusicSegmentSchema.parse({ startSec: 10, endSec: 10 })).toThrow();
    expect(updateTrackLyricsOffsetInputSchema.parse({ offsetSec: 2.5 })).toEqual({
      offsetSec: 2.5,
    });
    expect(() =>
      updateTrackLyricsOffsetInputSchema.parse({ offsetSec: MAX_LYRICS_OFFSET_SEC + 1 })
    ).toThrow();
  });
});

describe("non-music segments and lyrics offset time mapping", () => {
  it("normalizes, sorts, filters, and merges overlapping or touching segments", () => {
    const raw = [
      { startSec: 120.1234, endSec: 140.5678 },
      { startSec: 0, endSec: 15 },
      { startSec: 15, endSec: 22.5 },
      { startSec: 10, endSec: 18 },
      { startSec: 50, endSec: 50 },
      { startSec: -5, endSec: 10 },
      { startSec: 200, endSec: 210 },
    ];
    expect(normalizeNonMusicSegments(raw)).toEqual([
      { startSec: 0, endSec: 22.5 },
      { startSec: 120.123, endSec: 140.568 },
      { startSec: 200, endSec: 210 },
    ]);
    expect(computeNonMusicDurationSec(raw)).toBe(52.945);
    expect(computeNonMusicDurationSec(raw, 205)).toBe(47.945);
  });

  it("maps playbackTime ↔ lyricTime across intro, mid-MV skit, outro, and freezes inside segments", () => {
    const segments = [
      { startSec: 0, endSec: 20 },
      { startSec: 80, endSec: 110 },
      { startSec: 240, endSec: 270 },
    ];

    // Inside intro: frozen at 0
    expect(playbackTimeToLyricTime(0, segments, 0)).toBe(0);
    expect(playbackTimeToLyricTime(12, segments, 0)).toBe(0);
    // Just after intro ends
    expect(playbackTimeToLyricTime(25, segments, 0)).toBe(5);
    // Before mid-MV skit
    expect(playbackTimeToLyricTime(75, segments, 0)).toBe(55);
    // Inside mid-MV skit (80..110): frozen at 60
    expect(playbackTimeToLyricTime(95, segments, 0)).toBe(60);
    // After mid-MV skit (total removed = 50s)
    expect(playbackTimeToLyricTime(120, segments, 0)).toBe(70);
    // Inside outro (240..270): frozen at 190
    expect(playbackTimeToLyricTime(255, segments, 0)).toBe(190);

    // Reverse mapping round-trip
    expect(lyricTimeToPlaybackTime(5, segments, 0)).toBe(25);
    expect(lyricTimeToPlaybackTime(55, segments, 0)).toBe(75);
    expect(lyricTimeToPlaybackTime(70, segments, 0)).toBe(120);

    // Positive offset delays lyrics; negative offset advances lyrics
    expect(playbackTimeToLyricTime(25, segments, 2.5)).toBe(2.5);
    expect(lyricTimeToPlaybackTime(2.5, segments, 2.5)).toBe(25);
    expect(playbackTimeToLyricTime(25, segments, -1.5)).toBe(6.5);
    expect(lyricTimeToPlaybackTime(6.5, segments, -1.5)).toBe(25);
  });

  it("computes sync offset for a lyric line and clamps to [-MAX_LYRICS_OFFSET_SEC, MAX_LYRICS_OFFSET_SEC]", () => {
    const introOnly = [{ startSec: 0, endSec: 20 }];
    // At video 35s with 20s intro, musicTime = 15s; aligning line at 12.5s -> offset +2.5s
    expect(computeSyncOffsetForLine(35, 12.5, introOnly)).toBe(2.5);
    // Aligning line at 18s -> offset -3s
    expect(computeSyncOffsetForLine(35, 18, introOnly)).toBe(-3);
    // Clamping extremes
    expect(computeSyncOffsetForLine(2000, 10)).toBe(MAX_LYRICS_OFFSET_SEC);
    expect(computeSyncOffsetForLine(10, 2000)).toBe(-MAX_LYRICS_OFFSET_SEC);
  });
});
