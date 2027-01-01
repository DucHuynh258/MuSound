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
  decodeResponseTextWithCharset,
  fetchYouTubeSuggestQueries,
  isNoisyExploreTrack,
  parsePlayCountText,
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
    expect(merged.map((r) => r.sourceId)).toEqual(["rel-1", "up-1", "rel-2", "up-2", "up-3"]);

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

describe("YouTubeMusicInnerTubeClient Explore charts & VN mood localization", () => {
  it("replaces noisy Thịnh hành shelf with FEmusic_charts Top 100 playlist tracks and filters non_music_track", async () => {
    const execute = vi.fn(async (_endpoint: string, args?: Record<string, unknown>) => {
      if (args?.browseId === "FEmusic_charts") {
        return {
          data: {
            contents: {
              singleColumnBrowseResultsRenderer: {
                tabs: [
                  {
                    tabRenderer: {
                      content: {
                        sectionListRenderer: {
                          contents: [
                            {
                              musicCarouselShelfRenderer: {
                                contents: [
                                  {
                                    musicTwoRowItemRenderer: {
                                      title: { runs: [{ text: "20 video thịnh hành tại Việt Nam" }] },
                                      subtitle: { runs: [{ text: "YouTube" }] },
                                      navigationEndpoint: {
                                        browseEndpoint: {
                                          browseId: "VLOLAK5uy_trending_vn",
                                        },
                                      },
                                    },
                                  },
                                  {
                                    musicTwoRowItemRenderer: {
                                      title: { runs: [{ text: "100 video nhạc hàng đầu tại Việt Nam" }] },
                                      subtitle: { runs: [{ text: "YouTube Music" }] },
                                      navigationEndpoint: {
                                        browseEndpoint: {
                                          browseId: "VLPL4fGSI1pDJn4FPCRZtojwqQro5GPY6cuV",
                                        },
                                      },
                                    },
                                  },
                                ],
                              },
                            },
                          ],
                        },
                      },
                    },
                  },
                ],
              },
            },
          },
        };
      }
      if (args?.browseId === "FEmusic_moods_and_genres") {
        return { data: { sections: [] } };
      }
      return { data: {} };
    });

    const getPlaylist = vi.fn(async () => ({
      items: [
        { id: "chart-1", item_type: "video", title: "SUPERCAR", artists: [{ name: "Sơn Tùng M-TP" }], duration: { seconds: 200 } },
        { id: "skip-1", item_type: "non_music_track", title: "TV Show Clip", artists: [{ name: "TV" }], duration: { seconds: 300 } },
        { id: "skip-bolero", item_type: "song", title: "ĐA TẠ | Ca Nhạc BOLERO", artists: [{ name: "Bolero Phòng Trà VIP" }], duration: { seconds: 240 } },
        { id: "skip-ai", item_type: "video", title: "NỖI ĐAU - MỸ NHUNG AI", artists: [{ name: "Mỹ Nhung" }], duration: { seconds: 220 } },
        { id: "skip-beat", item_type: "video", title: "Tình Xa Ngàn Lối (Disco Beat Tone Nữ)", artists: [{ name: "Ánh Như" }], duration: { seconds: 230 } },
        { id: "chart-2", item_type: "song", title: "NGƯỜI DƯNG", artists: [{ name: "Jack - J97" }], duration: { seconds: 210 } },
      ],
    }));

    const getExplore = vi.fn(async () => ({
      sections: [
        {
          header: { title: "Thịnh hành" },
          contents: [
            { id: "noisy-1", item_type: "video", title: "Noisy Viral Clip", authors: [{ name: "X" }] },
          ],
        },
        {
          header: { title: "Video nhạc mới" },
          contents: [
            { id: "mv-1", item_type: "video", title: "New MV", authors: [{ name: "Artist MV" }] },
          ],
        },
      ],
    }));

    const client = new YouTubeMusicInnerTubeClient({
      innertubeFactory: async () => ({
        music: { search: vi.fn(), getUpNext: vi.fn(), getPlaylist, getExplore },
        getPlaylist: vi.fn(),
        actions: { execute },
      }),
    });

    const overview = await client.getExploreOverview("VN");
    expect(getPlaylist).toHaveBeenCalledWith("PL4fGSI1pDJn4FPCRZtojwqQro5GPY6cuV");
    expect(overview.shelves[0]?.title).toBe("Bảng xếp hạng");
    expect(overview.shelves[0]?.subtitle).toBe("100 video nhạc hàng đầu tại Việt Nam");
    expect(overview.shelves[0]?.items.map((item) => (item.kind === "track" ? item.track.sourceId : ""))).toEqual([
      "chart-1",
      "chart-2",
    ]);
    expect(overview.shelves.some((s) => s.title === "Thịnh hành")).toBe(false);
    expect(overview.shelves.some((s) => s.title === "Video nhạc mới")).toBe(true);
    expect(overview.shelves.some((s) => s.title === "Bảng xếp hạng nổi bật")).toBe(true);
  });

  it("localizes VN mood categories, drops Bollywood editorial shelves, and skips localization for foreign genres like K-Pop", async () => {
    const search = vi.fn(async (query: string, filters?: { type?: "song" | "video" | "album" | "playlist" }) => {
      if (filters?.type === "playlist") {
        return {
          playlists: {
            contents: [
              { id: "VLPL_vn_sad", item_type: "playlist", title: `PL ${query}`, subtitle: "YouTube Music" },
              { id: "VLPL_bolero", item_type: "playlist", title: "Liên Khúc Bolero Buồn", subtitle: "Phòng trà" },
            ],
          },
        };
      }
      return {
        songs: {
          contents: [
            { id: "vn-s1", item_type: "song", title: `Song ${query}`, artists: [{ name: "Ca sĩ Việt" }], duration: { seconds: 220 } },
            { id: "vn-lk", item_type: "song", title: "LK Nỗi Buồn Hoa Phượng", artists: [{ name: "Như Quỳnh" }], duration: { seconds: 300 } },
          ],
        },
      };
    });

    const execute = vi.fn(async (_endpoint: string, args?: Record<string, unknown>) => {
      const catTitle = args?.params === "params-kpop" ? "K-Pop" : "Buồn";
      return {
        data: {
          header: { musicHeaderRenderer: { title: { runs: [{ text: catTitle }] } } },
          contents: {
            singleColumnBrowseResultsRenderer: {
              tabs: [
                {
                  tabRenderer: {
                    content: {
                      sectionListRenderer: {
                        contents: [
                          {
                            musicCarouselShelfRenderer: {
                              header: { musicCarouselShelfBasicHeaderRenderer: { title: { runs: [{ text: "Nhạc buồn Bollywood" }] } } },
                              contents: [
                                {
                                  musicTwoRowItemRenderer: {
                                    title: { runs: [{ text: "Bollywood Sad" }] },
                                    subtitle: { runs: [{ text: "YT Music" }] },
                                    navigationEndpoint: { browseEndpoint: { browseId: "VLPL_bolly" } },
                                  },
                                },
                              ],
                            },
                          },
                          {
                            musicCarouselShelfRenderer: {
                              header: { musicCarouselShelfBasicHeaderRenderer: { title: { runs: [{ text: "Buồn thương" }] } } },
                              contents: [
                                {
                                  musicTwoRowItemRenderer: {
                                    title: { runs: [{ text: "Sad Bangers" }] },
                                    subtitle: { runs: [{ text: "YT Music" }] },
                                    navigationEndpoint: { browseEndpoint: { browseId: "VLPL_sad" } },
                                  },
                                },
                              ],
                            },
                          },
                        ],
                      },
                    },
                  },
                },
              ],
            },
          },
        },
      };
    });

    const client = new YouTubeMusicInnerTubeClient({
      innertubeFactory: async () => ({
        music: { search, getUpNext: vi.fn(), getPlaylist: vi.fn() },
        getPlaylist: vi.fn(),
        actions: { execute },
      }),
    });

    const sad = await client.getMoodCategory("params-sad", "VN");
    expect(search).toHaveBeenCalledWith("V-Pop Buồn", { type: "song" });
    expect(search).toHaveBeenCalledWith("V-Pop Buồn", { type: "playlist" });
    expect(sad.shelves[0]?.title).toBe("Bài hát nổi bật · Buồn");
    expect(sad.shelves[0]?.items.map((item) => (item.kind === "track" ? item.track.sourceId : ""))).toEqual([
      "vn-s1",
    ]);
    expect(sad.shelves[1]?.title).toBe("Playlist Việt Nam · Buồn");
    expect(sad.shelves[1]?.items.map((item) => (item.kind === "collection" ? item.collection.id : ""))).toEqual([
      "PL_vn_sad",
    ]);
    expect(sad.shelves.some((s) => s.title.includes("Bollywood"))).toBe(false);
    expect(sad.shelves.some((s) => s.title === "Buồn thương")).toBe(true);

    search.mockClear();
    const kpop = await client.getMoodCategory("params-kpop", "VN");
    expect(search).not.toHaveBeenCalled();
    expect(kpop.shelves.some((s) => s.title.startsWith("Bài hát nổi bật"))).toBe(false);
  });

  it("filters Bolero, Cải lương, Liên khúc, AI, beat/tone, and >10min tracks without false-matching lowercase 'ai'", () => {
    expect(isNoisyExploreTrack({ title: "ĐA TẠ | Ca Nhạc BOLERO", artist: "Tuyết Mai" })).toBe(true);
    expect(isNoisyExploreTrack({ title: "Cải Lương Hồ Quảng", artist: "NSND" })).toBe(true);
    expect(isNoisyExploreTrack({ title: "LK Nỗi Buồn Hoa Phượng", artist: "Như Quỳnh" })).toBe(true);
    expect(isNoisyExploreTrack({ title: "NỖI ĐAU - MỸ NHUNG AI", artist: "Mỹ Nhung" })).toBe(true);
    expect(isNoisyExploreTrack({ title: "Tình Xa Ngàn Lối (Disco Beat Tone Nữ)", artist: "Ánh Như" })).toBe(true);
    expect(isNoisyExploreTrack({ title: "Nhạc trẻ hay", artist: "Artist", durationSec: 601 })).toBe(true);
    expect(isNoisyExploreTrack({ title: "Có Ai Đợi Anh Không", artist: "Wren Evans", durationSec: 210 })).toBe(false);
    expect(isNoisyExploreTrack({ title: "Sai Người Sai Thời Điểm", artist: "Thanh Hưng", durationSec: 240 })).toBe(false);
  });

  it("parses EN/VI play counts and extracts sameArtistTracks and metaBySourceId in getDiscoveryPool", async () => {
    expect(parsePlayCountText("1.2B plays")).toBe(1_200_000_000);
    expect(parsePlayCountText("12M views")).toBe(12_000_000);
    expect(parsePlayCountText("450K plays")).toBe(450_000);
    expect(parsePlayCountText("12,345 plays")).toBe(12_345);
    expect(parsePlayCountText("1,5 tỷ lượt xem")).toBe(1_500_000_000);
    expect(parsePlayCountText("5,2 Tr lượt nghe")).toBe(5_200_000);
    expect(parsePlayCountText("450 N lượt nghe")).toBe(450_000);
    expect(parsePlayCountText("450 nghìn lượt xem")).toBe(450_000);
    expect(parsePlayCountText("12.345 lượt nghe")).toBe(12_345);
    expect(parsePlayCountText("Album 2024")).toBeUndefined();

    const getUpNext = vi.fn(async () => ({
      contents: [
        {
          id: "seed-1",
          title: "Seed Song",
          artists: [{ name: "Sơn Tùng M-TP", channel_id: "UCseedArtist" }],
          duration: { seconds: 210 },
        },
        {
          id: "up-1",
          title: "Up Next Song",
          artists: [{ name: "Other Artist" }],
          duration: { seconds: 200 },
          views: "5,2 Tr lượt nghe",
          year: "2025",
        },
      ],
    }));

    const getRelated = vi.fn(async () => ({
      contents: [
        {
          contents: [
            {
              id: "rel-1",
              title: "Related Song",
              artists: [{ name: "Rel Artist" }],
              duration: { seconds: 215 },
              subtitle: "Rel Artist • 12M plays • 2024",
            },
          ],
        },
      ],
    }));

    const getArtist = vi.fn(async (id: string) => {
      if (id === "UCseedArtist") {
        return {
          header: { title: "Sơn Tùng M-TP" },
          sections: [
            {
              contents: [
                { id: "seed-1", item_type: "song", title: "Seed Song", duration: { seconds: 210 } },
                { id: "same-1", item_type: "song", title: "Latest Hit", duration: { seconds: 225 } },
              ],
            },
          ],
        };
      }
      return { header: { title: "Unknown" }, sections: [] };
    });

    const client = new YouTubeMusicInnerTubeClient({
      innertubeFactory: async () => ({
        music: { search: vi.fn(), getUpNext, getPlaylist: vi.fn(), getRelated, getArtist },
        getPlaylist: vi.fn(),
      }),
    });

    const pool = await client.getDiscoveryPool("seed-1");
    expect(getArtist).toHaveBeenCalledWith("UCseedArtist");
    expect(pool.sameArtistTracks?.map((t) => t.sourceId)).toEqual(["same-1"]);
    expect(pool.metaBySourceId?.["up-1"]).toEqual({ playCount: 5_200_000, releaseYear: 2025 });
    expect(pool.metaBySourceId?.["rel-1"]).toEqual({ playCount: 12_000_000, releaseYear: 2024 });
  });

  it("searchArtists normalizes, deduplicates, and caches artist search results", async () => {
    const search = vi.fn(async () => ({
      artists: {
        contents: [
          {
            id: "UCartist1",
            item_type: "artist",
            name: "Sơn Tùng M-TP",
            subtitle: "3,4 Tr người đăng ký",
            thumbnails: [{ url: "https://img/st-small.jpg", width: 120, height: 120 }, { url: "https://img/st-lg.jpg", width: 544, height: 544 }],
          },
          {
            id: "UCartist1",
            item_type: "artist",
            name: "Sơn Tùng M-TP",
            thumbnails: [],
          },
          {
            id: "UCartist2",
            item_type: "artist",
            title: "Vũ.",
            subtitle: "1,1 Tr người đăng ký",
            thumbnails: [{ url: "https://img/vu.jpg", width: 320, height: 320 }],
          },
        ],
      },
    }));

    const client = new YouTubeMusicInnerTubeClient({
      innertubeFactory: async () => ({
        music: { search, getUpNext: vi.fn(), getPlaylist: vi.fn() },
        getPlaylist: vi.fn(),
      }),
    });

    const first = await client.searchArtists("Sơn Tùng", "VN");
    expect(first).toEqual([
      {
        id: "UCartist1",
        name: "Sơn Tùng M-TP",
        subtitle: "3,4 Tr người đăng ký",
        thumbnailUrl: "https://img/st-lg.jpg",
      },
      {
        id: "UCartist2",
        name: "Vũ.",
        subtitle: "1,1 Tr người đăng ký",
        thumbnailUrl: "https://img/vu.jpg",
      },
    ]);

    const second = await client.searchArtists("  son tung  ", "VN");
    expect(second).toEqual(first);
    expect(search).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledWith("Sơn Tùng", { type: "artist" });
  });

  it("getSuggestedArtists aggregates overview + up to 2 genres, bounds enrichment concurrency to 4, and caches by sorted genre params", async () => {
    let activeSearches = 0;
    let maxConcurrentSearches = 0;

    const search = vi.fn(async (query: string) => {
      activeSearches += 1;
      maxConcurrentSearches = Math.max(maxConcurrentSearches, activeSearches);
      await new Promise((r) => setTimeout(r, 15));
      activeSearches -= 1;
      return {
        artists: {
          contents: [
            {
              id: `UC-${query.toLowerCase().replace(/\s+/g, "-")}`,
              item_type: "artist",
              name: query,
              subtitle: "Artist",
              thumbnails: [{ url: `https://img/${encodeURIComponent(query)}.jpg`, width: 400, height: 400 }],
            },
          ],
        },
      };
    });

    const getExplore = vi.fn(async () => ({
      sections: [
        {
          title: "Trending",
          contents: [
            { id: "v1", title: "S1", artists: [{ name: "Artist One" }], duration: { seconds: 200 } },
            { id: "v2", title: "S2", artists: [{ name: "Artist Two, Artist Three" }], duration: { seconds: 200 } },
            { id: "v3", title: "S3", artists: [{ name: "Artist Four" }], duration: { seconds: 200 } },
          ],
        },
      ],
    }));

    const execute = vi.fn(async (endpoint: string, args?: Record<string, unknown>) => {
      if (endpoint === "/browse" && args?.browseId === "FEmusic_moods_and_genres_category") {
        const p = String(args.params);
        return {
          data: {
            header: { musicHeaderRenderer: { title: { runs: [{ text: `Cat ${p}` }] } } },
            contents: {
              singleColumnBrowseResultsRenderer: {
                tabs: [
                  {
                    tabRenderer: {
                      content: {
                        sectionListRenderer: {
                          contents: [
                            {
                              musicCarouselShelfRenderer: {
                                header: {
                                  musicCarouselShelfBasicHeaderRenderer: {
                                    title: { runs: [{ text: "Hits" }] },
                                  },
                                },
                                contents: [
                                  {
                                    musicTwoRowItemRenderer: {
                                      title: { runs: [{ text: `Song ${p} A` }] },
                                      subtitle: { runs: [{ text: `Artist ${p} A` }] },
                                      navigationEndpoint: { watchEndpoint: { videoId: `vid-${p}-a` } },
                                    },
                                  },
                                  {
                                    musicTwoRowItemRenderer: {
                                      title: { runs: [{ text: `Song ${p} B` }] },
                                      subtitle: { runs: [{ text: `Artist ${p} B` }] },
                                      navigationEndpoint: { watchEndpoint: { videoId: `vid-${p}-b` } },
                                    },
                                  },
                                ],
                              },
                            },
                          ],
                        },
                      },
                    },
                  },
                ],
              },
            },
          },
        };
      }
      return { data: {} };
    });

    const client = new YouTubeMusicInnerTubeClient({
      innertubeFactory: async () => ({
        music: { search, getUpNext: vi.fn(), getPlaylist: vi.fn(), getExplore },
        actions: { execute },
        getPlaylist: vi.fn(),
      }),
    });

    const result1 = await client.getSuggestedArtists("US", ["p2", "p1", "p3"]);
    expect(result1.length).toBeGreaterThanOrEqual(4);
    expect(maxConcurrentSearches).toBeLessThanOrEqual(4);
    // p3 should be ignored because max 2 genres
    const moodCalls = execute.mock.calls.filter(
      (call) => call[1]?.browseId === "FEmusic_moods_and_genres_category"
    );
    expect(moodCalls.map((c) => c[1]?.params)).toEqual(["p2", "p1"]);

    const searchCountBefore = search.mock.calls.length;
    const result2 = await client.getSuggestedArtists("US", ["p1", "p2"]);
    expect(result2).toEqual(result1);
    expect(search.mock.calls.length).toBe(searchCountBefore);
  });

  it("getSuggestedArtists falls back to static regional list when YouTube Music fails and does not cache the fallback", async () => {
    const getExplore = vi.fn().mockRejectedValue(new Error("network down"));
    const client = new YouTubeMusicInnerTubeClient({
      innertubeFactory: async () => ({
        music: { search: vi.fn().mockRejectedValue(new Error("down")), getUpNext: vi.fn(), getPlaylist: vi.fn(), getExplore },
        getPlaylist: vi.fn(),
      }),
    });

    const vnFallback = await client.getSuggestedArtists("VN", []);
    expect(vnFallback.length).toBeGreaterThanOrEqual(5);
    expect(vnFallback.every((a) => a.id.startsWith("fallback:"))).toBe(true);

    const krFallback = await client.getSuggestedArtists("KR", []);
    expect(krFallback.length).toBeGreaterThanOrEqual(5);
    expect(krFallback[0]?.id).not.toBe(vnFallback[0]?.id);

    // Retry should hit upstream again because fallback wasn't cached (VN, KR, then VN retry)
    await client.getSuggestedArtists("VN", []);
    expect(getExplore).toHaveBeenCalledTimes(3);
  });

  it("HybridMusicProvider forwards searchArtists and getSuggestedArtists to metadataProvider", async () => {
    const searchArtists = vi.fn(async () => [
      { id: "UC1", name: "Mono", subtitle: null, thumbnailUrl: null },
    ]);
    const getSuggestedArtists = vi.fn(async () => [
      { id: "UC2", name: "tlinh", subtitle: null, thumbnailUrl: null },
    ]);
    const metadataProvider: MetadataProvider = {
      search: vi.fn(async () => []),
      resolvePlaylist: vi.fn(async () => ({
        playlistId: "PL",
        title: "PL",
        description: null,
        entries: [],
        truncated: false,
      })),
      getRelated: vi.fn(async () => []),
      searchArtists,
      getSuggestedArtists,
    };
    const hybrid = new HybridMusicProvider({
      metadataProvider,
      fallbackProvider: createFakeFallbackProvider(),
    });

    const searched = await hybrid.searchArtists("Mono", "VN");
    expect(searched).toEqual([{ id: "UC1", name: "Mono", subtitle: null, thumbnailUrl: null }]);
    expect(searchArtists).toHaveBeenCalledWith("Mono", "VN");

    const suggested = await hybrid.getSuggestedArtists("VN", ["g1"]);
    expect(suggested).toEqual([{ id: "UC2", name: "tlinh", subtitle: null, thumbnailUrl: null }]);
    expect(getSuggestedArtists).toHaveBeenCalledWith("VN", ["g1"]);
  });

  it("getArtistProfile is public, caches 6h, resolves non-UC IDs via searchArtists, and falls back to song catalog", async () => {
    const getArtist = vi.fn(async (id: string) => ({
      header: { title: id === "UC_real_1" ? "Sơn Tùng M-TP" : "Other Artist" },
      sections: [
        {
          contents: [
            {
              id: `track-${id}`,
              title: `Hit of ${id}`,
              artists: [{ name: "Sơn Tùng M-TP" }],
              duration: { seconds: 210 },
            },
            {
              item_type: "album",
              id: `MPREb_${id}`,
              title: `Album of ${id}`,
              subtitle: "Sơn Tùng M-TP",
              year: "2024",
            },
          ],
        },
      ],
    }));

    const search = vi.fn(async (query: string, filters?: { type?: string }) => {
      if (filters?.type === "artist" && query === "Sơn Tùng M-TP") {
        return {
          artists: {
            contents: [
              {
                id: "UC_real_1",
                title: "Sơn Tùng M-TP",
                subtitle: "Artist",
              },
            ],
          },
        };
      }
      if (filters?.type === "song" && query === "Indie Ghost") {
        return {
          songs: {
            contents: [
              {
                id: "ghost-vid-1",
                title: "Ghost Song",
                artists: [{ name: "Indie Ghost" }],
                duration: { seconds: 195 },
              },
            ],
          },
        };
      }
      return { artists: { contents: [] }, songs: { contents: [] } };
    });

    const client = new YouTubeMusicInnerTubeClient({
      innertubeFactory: async () => ({
        music: { search, getUpNext: vi.fn(), getPlaylist: vi.fn(), getArtist },
        getPlaylist: vi.fn(),
      }),
    });

    // Non-UC fallback ID resolves via searchArtists -> getArtist and caches
    const resolved = await client.getArtistProfile("fallback:vn:son-tung-mtp", {
      artistName: "Sơn Tùng M-TP",
      region: "VN",
    });
    expect(resolved.topTracks.map((t) => t.sourceId)).toEqual(["track-UC_real_1"]);
    expect(resolved.albums.map((a) => a.id)).toEqual(["MPREb_UC_real_1"]);
    expect(getArtist).toHaveBeenCalledTimes(1);
    expect(getArtist).toHaveBeenCalledWith("UC_real_1");

    // Second call hits 6h cache
    const cached = await client.getArtistProfile("fallback:vn:son-tung-mtp", {
      artistName: "Sơn Tùng M-TP",
      region: "VN",
    });
    expect(cached).toEqual(resolved);
    expect(getArtist).toHaveBeenCalledTimes(1);

    // Non-UC ID with no artist match falls back to song catalog search
    const songFallback = await client.getArtistProfile("custom-no-uc", {
      artistName: "Indie Ghost",
      region: "US",
    });
    expect(songFallback.topTracks.map((t) => t.sourceId)).toEqual(["ghost-vid-1"]);
    expect(songFallback.albums).toEqual([]);
  });

  it("getAlbumsForArtists fetches albums from onboarding artistIds before falling back to search and forwards via HybridMusicProvider", async () => {
    const getArtist = vi.fn(async (id: string) => ({
      header: { title: "Mono" },
      sections: [
        {
          contents: [
            {
              item_type: "album",
              id: `MPREb_profile_${id}`,
              title: `Profile Album ${id}`,
              subtitle: "Mono",
              year: "2025",
            },
          ],
        },
      ],
    }));
    const search = vi.fn(async (_query: string, filters?: { type?: string }) => {
      if (filters?.type === "album") {
        return {
          albums: {
            contents: [
              {
                item_type: "album",
                id: "MPREb_search_1",
                title: "Searched Album",
                subtitle: "Mono",
              },
            ],
          },
        };
      }
      return {};
    });

    const client = new YouTubeMusicInnerTubeClient({
      innertubeFactory: async () => ({
        music: { search, getUpNext: vi.fn(), getPlaylist: vi.fn(), getArtist },
        getPlaylist: vi.fn(),
      }),
    });

    const albums = await client.getAlbumsForArtists([], ["Mono"], ["UC_mono_1"]);
    expect(getArtist).toHaveBeenCalledWith("UC_mono_1");
    expect(albums.map((a) => a.id)).toContain("MPREb_profile_UC_mono_1");
    expect(albums.map((a) => a.id)).toContain("MPREb_search_1");

    // Different artistIds must not collide in cache
    const albums2 = await client.getAlbumsForArtists([], ["Mono"], ["UC_mono_2"]);
    expect(getArtist).toHaveBeenCalledWith("UC_mono_2");
    expect(albums2.map((a) => a.id)).toContain("MPREb_profile_UC_mono_2");

    // HybridMusicProvider forwarding check
    const mockGetArtistProfile = vi.fn(async () => ({ topTracks: [], albums: [] }));
    const mockGetAlbumsForArtists = vi.fn(async () => albums);
    const hybrid = new HybridMusicProvider({
      metadataProvider: {
        search: vi.fn(async () => []),
        resolvePlaylist: vi.fn(async () => ({
          playlistId: "PL",
          title: "PL",
          description: null,
          entries: [],
          truncated: false,
        })),
        getRelated: vi.fn(async () => []),
        getArtistProfile: mockGetArtistProfile,
        getAlbumsForArtists: mockGetAlbumsForArtists,
      },
      fallbackProvider: createFakeFallbackProvider(),
    });

    await hybrid.getArtistProfile("UC_mono_1", { artistName: "Mono", region: "VN" });
    expect(mockGetArtistProfile).toHaveBeenCalledWith("UC_mono_1", {
      artistName: "Mono",
      region: "VN",
    });

    const forwardedAlbums = await hybrid.getAlbumsForArtists([], ["Mono"], ["UC_mono_1"]);
    expect(forwardedAlbums).toEqual(albums);
    expect(mockGetAlbumsForArtists).toHaveBeenCalledWith([], ["Mono"], ["UC_mono_1"]);
  });

  it("decodes ISO-8859-1 YouTube suggest responses without U+FFFD corruption", async () => {
    // Raw Latin-1 byte 0xE2 ('â') mixed with \u0103 ('ă') and \u01B0 ('ư')
    const latin1Payload = 'window.google.ac.h(["tr\\u0103ng hoa m\xE2y m\\u01B0a"])';
    const rawBytes = Uint8Array.from(latin1Payload, (ch) => ch.charCodeAt(0));
    const fakeResponse = {
      headers: new Headers({ "content-type": "text/javascript; charset=ISO-8859-1" }),
      arrayBuffer: async () => rawBytes.buffer.slice(0),
    };

    const decoded = await decodeResponseTextWithCharset(fakeResponse);
    expect(decoded).toContain("tr\\u0103ng hoa mây m\\u01B0a");
    expect(decoded).not.toContain("\uFFFD");
  });

  it("parses UTF-8 Vietnamese suggestions from fetchYouTubeSuggestQueries and filters U+FFFD", async () => {
    const suggestFetch = vi.fn(async () =>
      new Response(
        JSON.stringify([
          "trăng hoa mây",
          [
            "trăng hoa mây mưa",
            "trăng hoa m\uFFFDy mưa",
            "trăng hoa mây mưa remix",
          ],
        ]),
        {
          status: 200,
          headers: { "content-type": "text/javascript; charset=UTF-8" },
        }
      )
    ) as unknown as typeof fetch;

    const raw = await fetchYouTubeSuggestQueries("trăng hoa mây", suggestFetch);
    expect(raw).toEqual([
      "trăng hoa mây mưa",
      "trăng hoa m\uFFFDy mưa",
      "trăng hoa mây mưa remix",
    ]);

    const client = new YouTubeMusicInnerTubeClient({
      suggestFetch,
      innertubeFactory: async () =>
        ({
          music: {},
        }) as unknown as InnertubeLike,
    });
    const suggestions = await client.getSearchSuggestions("trăng hoa mây", "youtube");
    expect(suggestions).toEqual(["trăng hoa mây mưa", "trăng hoa mây mưa remix"]);
  });
});
