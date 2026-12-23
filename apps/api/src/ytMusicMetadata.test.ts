import { Readable } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import {
  HybridMusicProvider,
  type MusicProvider,
  StreamUnavailableError,
} from "./services/music.js";
import {
  type InnertubeLike,
  type MetadataProvider,
  YouTubeMusicInnerTubeClient,
} from "./services/ytMusicMetadata.js";

function createFakeFallbackProvider(): MusicProvider {
  return {
    search: vi.fn(async (q: string) => [
      {
        sourceId: "fallback-search-1",
        title: `Fallback ${q}`,
        artist: "Fallback Artist",
        durationSec: 200,
        thumbnailUrl: null,
        webpageUrl: "https://www.youtube.com/watch?v=fallback-search-1",
      },
    ]),
    resolveUrl: vi.fn(async () => ({
      sourceId: "resolved-1",
      title: "Resolved",
      artist: "Artist",
      durationSec: 180,
      thumbnailUrl: null,
      webpageUrl: "https://www.youtube.com/watch?v=resolved-1",
    })),
    resolvePlaylist: vi.fn(async () => ({
      playlistId: "PL-fallback",
      title: "Fallback Playlist",
      description: null,
      entries: [
        {
          sourceId: "pl-fb-1",
          title: "Fallback Track",
          artist: "Artist",
          durationSec: 210,
          thumbnailUrl: null,
          webpageUrl: "https://www.youtube.com/watch?v=pl-fb-1",
        },
      ],
      truncated: false,
    })),
    getRelated: vi.fn(async () => [
      {
        sourceId: "rel-fb-1",
        title: "Fallback Related",
        artist: "Artist",
        durationSec: 195,
        thumbnailUrl: null,
        webpageUrl: "https://www.youtube.com/watch?v=rel-fb-1",
      },
    ]),
    getDirectStreamUrl: vi.fn(async (sourceId: string) => ({
      url: `https://cdn.example.test/${sourceId}.m4a`,
      contentType: "audio/mp4",
    })),
    probeStream: vi.fn(async () => ({ contentType: "audio/mp4", contentLength: 1024 })),
    openStreamProxy: vi.fn(async () => ({
      stream: Readable.from([]),
      contentType: "audio/mp4",
      contentLength: 0,
    })),
    downloadLightweightAudio: vi.fn(async () => ({
      mimeType: "audio/mp4",
      fileSizeBytes: 1024,
    })),
  };
}

describe("YouTubeMusicInnerTubeClient", () => {
  it("prioritizes songs, backfills videos when fewer than 5 songs, and deduplicates by sourceId", async () => {
    const searchMock = vi.fn(async (_query: string, filters?: { type?: "song" | "video" }) => {
      if (filters?.type === "song") {
        return {
          songs: {
            contents: [
              {
                id: "s1",
                item_type: "song",
                title: "Bài Hát 1",
                artists: [{ name: "Ca sĩ A" }, { name: "Ca sĩ B" }],
                duration: { seconds: 215.4 },
                thumbnails: [
                  { url: "https://img.test/small.jpg", width: 60, height: 60 },
                  { url: "https://img.test/hd.jpg", width: 544, height: 544 },
                ],
              },
              {
                id: "s2",
                item_type: "song",
                title: "Bài Hát 2",
                artists: [{ name: "Ca sĩ C" }],
                duration: { seconds: 190 },
              },
              // Duplicate & non-playable album should be skipped
              { id: "s1", item_type: "song", title: "Dup" },
              { id: "alb1", item_type: "album", title: "Full Album" },
            ],
          },
        };
      }
      return {
        videos: {
          contents: [
            { id: "s2", item_type: "video", title: "Dup from video", authors: [{ name: "X" }] },
            {
              id: "v1",
              item_type: "video",
              title: "Bản Remix",
              authors: [{ name: "DJ Test" }],
              duration: { seconds: 240 },
            },
          ],
        },
      };
    });

    const fakeYt: InnertubeLike = {
      music: {
        search: searchMock,
        getUpNext: vi.fn(),
        getPlaylist: vi.fn(),
      },
      getPlaylist: vi.fn(),
    };

    const client = new YouTubeMusicInnerTubeClient({ innertubeFactory: async () => fakeYt });
    const results = await client.search("lạc trôi");

    expect(searchMock).toHaveBeenCalledTimes(2);
    expect(results.map((r) => r.sourceId)).toEqual(["s1", "s2", "v1"]);
    expect(results[0]).toEqual({
      sourceId: "s1",
      title: "Bài Hát 1",
      artist: "Ca sĩ A, Ca sĩ B",
      durationSec: 215,
      thumbnailUrl: "https://img.test/hd.jpg",
      webpageUrl: "https://www.youtube.com/watch?v=s1",
    });
    expect(results[2]?.artist).toBe("DJ Test");
  });

  it("skips video backfill when song search already returns >= 5 results", async () => {
    const searchMock = vi.fn(async () => ({
      songs: {
        contents: Array.from({ length: 6 }, (_, i) => ({
          id: `song-${i}`,
          item_type: "song",
          title: `Song ${i}`,
          artists: [{ name: "Artist" }],
          duration: { seconds: 200 },
        })),
      },
    }));

    const client = new YouTubeMusicInnerTubeClient({
      innertubeFactory: async () => ({
        music: { search: searchMock, getUpNext: vi.fn(), getPlaylist: vi.fn() },
        getPlaylist: vi.fn(),
      }),
    });

    const results = await client.search("pop hits");
    expect(searchMock).toHaveBeenCalledTimes(1);
    expect(results).toHaveLength(6);
  });

  it("returns cached Up Next tracks excluding seed and handles PlaylistPanelVideoWrapper", async () => {
    const getUpNext = vi.fn(async () => ({
      contents: [
        {
          primary: {
            video_id: "seed-1",
            title: { toString: () => "Seed" },
            author: "Artist Seed",
            duration: { seconds: 180 },
            thumbnail: [{ url: "https://img.test/seed.jpg", width: 200, height: 200 }],
          },
        },
        {
          primary: {
            video_id: "rel-1",
            title: { toString: () => "Related 1" },
            artists: [{ name: "Artist 1" }],
            duration: { seconds: 200 },
            thumbnail: [{ url: "https://img.test/r1.jpg", width: 544, height: 544 }],
          },
        },
        {
          video_id: "rel-2",
          title: { toString: () => "Related 2" },
          author: "Artist 2",
          duration: { seconds: 220 },
          thumbnail: [],
        },
      ],
    }));

    const client = new YouTubeMusicInnerTubeClient({
      relatedCacheTtlMs: 60_000,
      innertubeFactory: async () => ({
        music: { search: vi.fn(), getUpNext, getPlaylist: vi.fn() },
        getPlaylist: vi.fn(),
      }),
    });

    const first = await client.getRelated("seed-1", 1);
    const second = await client.getRelated("seed-1", 5);
    expect(getUpNext).toHaveBeenCalledTimes(1);
    expect(first.map((r) => r.sourceId)).toEqual(["rel-1"]);
    expect(second.map((r) => r.sourceId)).toEqual(["rel-1", "rel-2"]);
  });

  it("resolves playlists from YouTube Music, falls back to standard YouTube playlist, and tracks truncation", async () => {
    const musicGetPlaylist = vi.fn(async (id: string) => {
      if (id === "PL_STD_ONLY") {
        throw new Error("not a music playlist");
      }
      return {
        header: {
          title: { toString: () => "Nhạc Chill" },
          description: { description: { toString: () => "Mô tả playlist" } },
        },
        items: [
          { id: "t1", title: "Track 1", artists: [{ name: "A" }], duration: { seconds: 150 } },
          { id: "t2", title: "[Deleted video]" },
          { id: "t3", title: "Track 3", artists: [{ name: "B" }], duration: { seconds: 170 } },
        ],
        has_continuation: false,
      };
    });

    const ytGetPlaylist = vi.fn(async () => ({
      info: { title: "Standard PL", description: "Desc", total_items: "2 videos" },
      items: [
        {
          id: "u1",
          title: { toString: () => "YT Track 1" },
          author: { name: "Channel 1" },
          duration: { seconds: 180 },
          is_playable: true,
        },
      ],
      has_continuation: false,
    }));

    const client = new YouTubeMusicInnerTubeClient({
      innertubeFactory: async () => ({
        music: { search: vi.fn(), getUpNext: vi.fn(), getPlaylist: musicGetPlaylist },
        getPlaylist: ytGetPlaylist,
      }),
    });

    const musicPl = await client.resolvePlaylist(
      "https://music.youtube.com/playlist?list=PL_MUSIC",
      1
    );
    expect(musicPl.title).toBe("Nhạc Chill");
    expect(musicPl.description).toBe("Mô tả playlist");
    expect(musicPl.truncated).toBe(true);
    expect(musicPl.entries.map((e) => e.sourceId)).toEqual(["t1"]);

    const stdPl = await client.resolvePlaylist(
      "https://www.youtube.com/playlist?list=PL_STD_ONLY",
      10
    );
    expect(stdPl.title).toBe("Standard PL");
    expect(stdPl.entries.map((e) => e.sourceId)).toEqual(["u1"]);
    expect(stdPl.truncated).toBe(false);

    await expect(client.resolvePlaylist("https://example.com/bad")).rejects.toBeInstanceOf(
      StreamUnavailableError
    );
  });

  it("extracts plain lyrics from YouTube Music and returns null on missing tab or error", async () => {
    const getLyrics = vi
      .fn()
      .mockResolvedValueOnce({ description: { toString: () => "Dòng 1\nDòng 2" } })
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("Lyrics tab missing"));

    const client = new YouTubeMusicInnerTubeClient({
      innertubeFactory: async () => ({
        music: { search: vi.fn(), getUpNext: vi.fn(), getPlaylist: vi.fn(), getLyrics },
        getPlaylist: vi.fn(),
      }),
    });

    expect(await client.getLyrics("vid-ok")).toBe("Dòng 1\nDòng 2");
    expect(await client.getLyrics("vid-empty")).toBeNull();
    expect(await client.getLyrics("vid-err")).toBeNull();
    expect(await client.getLyrics("   ")).toBeNull();
  });

  it("merges getUpNext(automix=true) with getRelated shelves and degrades gracefully when one fails", async () => {
    const getUpNext = vi
      .fn()
      .mockResolvedValueOnce({
        contents: [
          { id: "up-1", title: "Up 1", artists: [{ name: "A" }], duration: { seconds: 180 } },
          { id: "up-2", title: "Up 2", artists: [{ name: "B" }], duration: { seconds: 190 } },
          { id: "up-3", title: "Up 3", artists: [{ name: "C" }], duration: { seconds: 200 } },
        ],
      })
      .mockRejectedValueOnce(new Error("upNext failed"));

    const getRelated = vi
      .fn()
      .mockResolvedValueOnce({
        contents: [
          {
            contents: [
              { id: "alb-skip", item_type: "album", title: "Album" },
              { id: "rel-1", title: "Rel 1", artists: [{ name: "D" }], duration: { seconds: 210 } },
              { id: "up-1", title: "Dup Up 1", artists: [{ name: "A" }], duration: { seconds: 180 } },
            ],
          },
          {
            contents: [
              { id: "rel-2", title: "Rel 2", artists: [{ name: "E" }], duration: { seconds: 220 } },
            ],
          },
        ],
      })
      .mockResolvedValueOnce({
        contents: [
          {
            contents: [
              { id: "rel-only", title: "Rel Only", artists: [{ name: "F" }], duration: { seconds: 205 } },
            ],
          },
        ],
      });

    const client = new YouTubeMusicInnerTubeClient({
      innertubeFactory: async () => ({
        music: { search: vi.fn(), getUpNext, getPlaylist: vi.fn(), getRelated },
        getPlaylist: vi.fn(),
      }),
    });

    const merged = await client.getRelated("seed-mix", 10);
    expect(getUpNext).toHaveBeenCalledWith("seed-mix", true);
    expect(getRelated).toHaveBeenCalledWith("seed-mix");
    expect(merged.map((r) => r.sourceId)).toEqual(["up-1", "up-2", "rel-1", "up-3", "rel-2"]);

    const degraded = await client.getRelated("seed-fallback-rel", 10);
    expect(degraded.map((r) => r.sourceId)).toEqual(["rel-only"]);
  });

  it("throws when both getUpNext and getRelated fail so HybridMusicProvider can fail over", async () => {
    const client = new YouTubeMusicInnerTubeClient({
      innertubeFactory: async () => ({
        music: {
          search: vi.fn(),
          getUpNext: vi.fn().mockRejectedValue(new Error("upNext down")),
          getPlaylist: vi.fn(),
          getRelated: vi.fn().mockRejectedValue(new Error("related down")),
        },
        getPlaylist: vi.fn(),
      }),
    });

    await expect(client.getRelated("seed-both-fail", 5)).rejects.toThrow("upNext down");
  });

  it("resolves single video URL via yt.music.getInfo and returns null on invalid URL or error", async () => {
    const getInfo = vi
      .fn()
      .mockResolvedValueOnce({
        basic_info: {
          id: "abc123",
          title: "Official Audio Title",
          author: "Clean Artist",
          duration: 213.7,
          thumbnail: [
            { url: "https://img.test/sm.jpg", width: 120, height: 90 },
            { url: "https://img.test/lg.jpg", width: 640, height: 480 },
          ],
        },
      })
      .mockRejectedValueOnce(new Error("info unavailable"));

    const client = new YouTubeMusicInnerTubeClient({
      innertubeFactory: async () => ({
        music: { search: vi.fn(), getUpNext: vi.fn(), getPlaylist: vi.fn(), getInfo },
        getPlaylist: vi.fn(),
      }),
    });

    expect(await client.resolveUrl("https://not-youtube.example/x")).toBeNull();
    expect(await client.resolveUrl("https://music.youtube.com/watch?v=abc123")).toEqual({
      sourceId: "abc123",
      title: "Official Audio Title",
      artist: "Clean Artist",
      durationSec: 214,
      thumbnailUrl: "https://img.test/lg.jpg",
      webpageUrl: "https://www.youtube.com/watch?v=abc123",
    });
    expect(await client.resolveUrl("https://www.youtube.com/watch?v=err999")).toBeNull();
  });
});

describe("HybridMusicProvider", () => {
  it("uses InnerTube metadata when available and falls back to yt-dlp on error or empty result", async () => {
    const metadata: MetadataProvider = {
      search: vi
        .fn()
        .mockResolvedValueOnce([
          {
            sourceId: "ytm-1",
            title: "Official Audio",
            artist: "Singer",
            durationSec: 210,
            thumbnailUrl: "https://img.test/1.jpg",
            webpageUrl: "https://www.youtube.com/watch?v=ytm-1",
          },
        ])
        .mockRejectedValueOnce(new Error("innertube down"))
        .mockResolvedValueOnce([]),
      getRelated: vi.fn().mockRejectedValueOnce(new Error("up next failed")),
      resolvePlaylist: vi.fn().mockRejectedValueOnce(new Error("playlist failed")),
      resolveUrl: vi
        .fn()
        .mockResolvedValueOnce({
          sourceId: "ytm-url-1",
          title: "Clean Song",
          artist: "Clean Singer",
          durationSec: 195,
          thumbnailUrl: "https://img.test/u1.jpg",
          webpageUrl: "https://www.youtube.com/watch?v=ytm-url-1",
        })
        .mockResolvedValueOnce(null),
      getLyrics: vi
        .fn()
        .mockResolvedValueOnce("Plain YTMusic Lyrics")
        .mockRejectedValueOnce(new Error("lyrics err")),
    };
    const fallback = createFakeFallbackProvider();
    const hybrid = new HybridMusicProvider({ metadataProvider: metadata, fallbackProvider: fallback });

    const hit = await hybrid.search("test");
    expect(hit[0]?.sourceId).toBe("ytm-1");
    expect(fallback.search).not.toHaveBeenCalled();

    const afterErr = await hybrid.search("err");
    expect(afterErr[0]?.sourceId).toBe("fallback-search-1");

    const afterEmpty = await hybrid.search("empty");
    expect(afterEmpty[0]?.sourceId).toBe("fallback-search-1");

    const rel = await hybrid.getRelated("seed", 5);
    expect(rel[0]?.sourceId).toBe("rel-fb-1");

    const pl = await hybrid.resolvePlaylist("https://www.youtube.com/playlist?list=PL_OK", 10);
    expect(pl.playlistId).toBe("PL-fallback");

    // Invalid playlist URL fails fast without calling either provider
    await expect(hybrid.resolvePlaylist("https://vimeo.com/123")).rejects.toBeInstanceOf(
      StreamUnavailableError
    );
    expect(metadata.resolvePlaylist).toHaveBeenCalledTimes(1);

    // Stream operations always delegate to fallbackProvider
    await hybrid.getDirectStreamUrl("abc");
    await hybrid.probeStream("abc");
    expect(fallback.getDirectStreamUrl).toHaveBeenCalledWith("abc");
    expect(fallback.probeStream).toHaveBeenCalledWith("abc");

    // resolveUrl prefers metadataProvider and falls back on null
    const resolvedFromYtm = await hybrid.resolveUrl("https://www.youtube.com/watch?v=ytm-url-1");
    expect(resolvedFromYtm.sourceId).toBe("ytm-url-1");
    const resolvedFromFallback = await hybrid.resolveUrl("https://www.youtube.com/watch?v=fb-1");
    expect(resolvedFromFallback.sourceId).toBe("resolved-1");

    // getLyrics delegates to metadataProvider and swallows errors
    expect(await hybrid.getLyrics("ytm-url-1")).toBe("Plain YTMusic Lyrics");
    expect(await hybrid.getLyrics("err-id")).toBeNull();
  });
});
