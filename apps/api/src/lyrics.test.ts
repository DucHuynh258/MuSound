import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import {
  type LyricsSearchCandidate,
  type NonMusicSegment,
  lyricsSearchResponseSchema,
  trackLyricsResponseSchema,
} from "@musound/shared";
import { eq, inArray } from "drizzle-orm";
import request from "supertest";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "./app.js";
import { db, pool } from "./db/index.js";
import { trackLyrics, tracks, users } from "./db/schema.js";
import {
  CompositeLyricsProvider,
  DEFAULT_LRCLIB_TIMEOUT_MS,
  LYRICS_NOT_FOUND_TTL_MS,
  LYRICS_PLAIN_REVALIDATE_TTL_MS,
  LrcLibProvider,
  LyricsProviderError,
  type LyricsLookupQuery,
  type LyricsLookupResult,
  type LyricsProvider,
  cleanLyricsQuery,
  extractArtistTokens,
  extractLyricsCandidates,
  isPlainLyricsStaleForUpgrade,
  scoreLrcLibCandidate,
  stripUnicodeDecorations,
} from "./services/lyrics.js";
import type { DownloadedAudioResult, DirectStreamInfo, MusicProvider, MusicStreamResult } from "./services/music.js";
import { HttpSponsorBlockProvider, type SponsorBlockProvider } from "./services/sponsorblock.js";
import type { PutObjectInput, StorageProvider, StorageStreamResult, StoredObjectStat } from "./services/storage.js";

describe("cleanLyricsQuery", () => {
  it("strips YouTube junk suffixes, topic channel markers, and recovers Artist - Title", () => {
    expect(
      cleanLyricsQuery({
        title: "Nơi Này Có Anh (Official Music Video) [4K] | Sơn Tùng M-TP",
        artist: "Sơn Tùng M-TP - Topic",
        durationSec: 278,
      })
    ).toEqual({
      title: "Nơi Này Có Anh",
      artist: "Sơn Tùng M-TP",
      durationSec: 278,
    });

    expect(
      cleanLyricsQuery({
        title: "Hoàng Dũng - Nàng Thơ [Official MV] (Lyrics Video)",
        artist: "Nghệ sĩ chưa rõ",
        durationSec: 254,
      })
    ).toEqual({
      title: "Nàng Thơ",
      artist: "Hoàng Dũng",
      durationSec: 254,
    });

    expect(
      cleanLyricsQuery({
        title: "Lạc Trôi (Vietsub + Engsub) - Official Audio",
        artist: "Sơn Tùng M-TP",
        durationSec: 233,
      })
    ).toEqual({
      title: "Lạc Trôi",
      artist: "Sơn Tùng M-TP",
      durationSec: 233,
    });

    expect(
      cleanLyricsQuery({
        title: "EMILY - Pick Anh (Ft. Dangrangto) | Official Visualizer",
        artist: "BIGDADDY x EMILY",
        durationSec: 188,
      })
    ).toEqual({
      title: "Pick Anh",
      artist: "EMILY",
      durationSec: 188,
    });

    expect(
      cleanLyricsQuery({
        title: "Some Song (feat. Guest A) [ft. Guest B]",
        artist: "Main Artist",
        durationSec: 210,
      })
    ).toEqual({
      title: "Some Song",
      artist: "Main Artist",
      durationSec: 210,
    });

    expect(
      cleanLyricsQuery({
        title: "Another Song ft. Guest C",
        artist: "Main Artist",
        durationSec: 205,
      })
    ).toEqual({
      title: "Another Song",
      artist: "Main Artist",
      durationSec: 205,
    });

    expect(
      cleanLyricsQuery({
        title: "SƠN TÙNG M-TP | CHÚNG TA CỦA HIỆN TẠI | OFFICIAL MUSIC VIDEO",
        artist: "Sơn Tùng M-TP Official",
        durationSec: 891,
      })
    ).toEqual({
      title: "CHÚNG TA CỦA HIỆN TẠI",
      artist: "Sơn Tùng M-TP",
      durationSec: 891,
    });

    expect(
      cleanLyricsQuery({
        title: "CHÚNG TA CỦA HIỆN TẠI | SƠN TÙNG M-TP | AUDIO",
        artist: "NTM",
        durationSec: 303,
      }).title
    ).toBe("CHÚNG TA CỦA HIỆN TẠI");
  });

  it("handles Unicode emojis, fake extensions, quotes, Prod. tags, contractions, and reversed titles (Golden Dataset)", () => {
    expect(stripUnicodeDecorations("hello em có khỏe không 👽.mp3")).toBe("hello em có khỏe không");
    expect(stripUnicodeDecorations("'thế giới của anh' (Prod. DONAL, Lespace) [Official M/V]")).toBe(
      "thế giới của anh"
    );
    expect(stripUnicodeDecorations("Don't Start Now (Official Audio)")).toBe("Don't Start Now");
    expect(extractArtistTokens("Dfoxie37 & Myhoa & Tuann")).toEqual([
      "dfoxie37",
      "myhoa",
      "tuann",
    ]);
    expect(extractArtistTokens("BIGDADDY x EMILY Official")).toEqual(["bigdaddy", "emily"]);

    const cases: Array<{
      title: string;
      artist: string;
      durationSec: number;
      expectedTitle: string;
      expectedArtistIncludes?: string;
      allowsReversedCandidate?: boolean;
    }> = [
      {
        title: "Dangrangto - 'thế giới của anh' (Prod. DONAL, Lespace) [Official M/V]",
        artist: "Dangrangto",
        durationSec: 264,
        expectedTitle: "thế giới của anh",
        expectedArtistIncludes: "Dangrangto",
      },
      {
        title: "hello em có khỏe không 👽.mp3 - Dfoxie37 & Myhoa & Tuann",
        artist: "Dfoxie37",
        durationSec: 155,
        expectedTitle: "hello em có khỏe không",
        expectedArtistIncludes: "Dfoxie37",
      },
      {
        title: "EMILY - Pick Anh (Ft. Dangrangto) | Official Visualizer",
        artist: "BIGDADDY x EMILY",
        durationSec: 188,
        expectedTitle: "Pick Anh",
        expectedArtistIncludes: "EMILY",
      },
      {
        title: "SƠN TÙNG M-TP | CHÚNG TA CỦA HIỆN TẠI | OFFICIAL MUSIC VIDEO",
        artist: "Sơn Tùng M-TP Official",
        durationSec: 891,
        expectedTitle: "CHÚNG TA CỦA HIỆN TẠI",
        expectedArtistIncludes: "Sơn Tùng M-TP",
      },
      {
        title: "CHÚNG TA CỦA HIỆN TẠI | SƠN TÙNG M-TP | AUDIO",
        artist: "NTM",
        durationSec: 303,
        expectedTitle: "CHÚNG TA CỦA HIỆN TẠI",
        allowsReversedCandidate: true,
      },
      {
        title: "Nàng Thơ - Hoàng Dũng",
        artist: "Chillies Music",
        durationSec: 254,
        expectedTitle: "Nàng Thơ",
        allowsReversedCandidate: true,
      },
      {
        title: "3107-2 (Lofi Ver.) - DuongG x Nâu x W/n",
        artist: "W/n",
        durationSec: 214,
        expectedTitle: "3107-2",
        expectedArtistIncludes: "DuongG",
      },
      {
        title: "「LIVE」Sơn Tùng M-TP - Chúng Ta Của Hiện Tại (Acoustic)",
        artist: "Sơn Tùng M-TP - Topic",
        durationSec: 302,
        expectedTitle: "Chúng Ta Của Hiện Tại",
        expectedArtistIncludes: "Sơn Tùng M-TP",
      },
      {
        title: "Đen - Đi Về Nhà ft. JustaTee [M/V]",
        artist: "Đen Vâu Official",
        durationSec: 230,
        expectedTitle: "Đi Về Nhà",
        expectedArtistIncludes: "Đen",
      },
      {
        title: "【MV】IU - Love wins all (Color Coded Lyrics)",
        artist: "IU Official",
        durationSec: 270,
        expectedTitle: "Love wins all",
        expectedArtistIncludes: "IU",
      },
      {
        title: "Don't Start Now (Official Lyric Video)",
        artist: "Dua Lipa - Topic",
        durationSec: 183,
        expectedTitle: "Don't Start Now",
        expectedArtistIncludes: "Dua Lipa",
      },
      {
        title: "Từng Quen - Wren Evans (Prod. itsnk) 🔥✨",
        artist: "Wren Evans",
        durationSec: 187,
        expectedTitle: "Từng Quen",
        expectedArtistIncludes: "Wren Evans",
      },
      {
        title: "RPT MCK - 'Chìm Sâu' (ft. Trung Trần) [Official Audio]",
        artist: "RPT MCK",
        durationSec: 155,
        expectedTitle: "Chìm Sâu",
        expectedArtistIncludes: "RPT MCK",
      },
      {
        title: "Không Thể Say - HIEUTHUHAI (Live Session)",
        artist: "HIEUTHUHAI Official",
        durationSec: 228,
        expectedTitle: "Không Thể Say",
        expectedArtistIncludes: "HIEUTHUHAI",
      },
      {
        title: "“Có Chắc Yêu Là Đây” | Sơn Tùng M-TP | 4K",
        artist: "Sơn Tùng M-TP",
        durationSec: 215,
        expectedTitle: "Có Chắc Yêu Là Đây",
        expectedArtistIncludes: "Sơn Tùng M-TP",
      },
      {
        title: "Ngày Mai Em Đi Mất.mp3 - Đạt G (Remix)",
        artist: "1967",
        durationSec: 240,
        expectedTitle: "Ngày Mai Em Đi Mất",
        allowsReversedCandidate: true,
      },
      {
        title: "Bật Tình Yêu Lên (OST Phim) - Tăng Duy Tân & Hòa Minzy",
        artist: "Hòa Minzy Official",
        durationSec: 205,
        expectedTitle: "Bật Tình Yêu Lên",
        expectedArtistIncludes: "Tăng Duy Tân",
      },
      {
        title: "Waiting For You (Lyric Video) [HD] — MONO",
        artist: "MONO Official",
        durationSec: 266,
        expectedTitle: "Waiting For You",
        expectedArtistIncludes: "MONO",
      },
    ];

    for (const tc of cases) {
      const candidates = extractLyricsCandidates({
        title: tc.title,
        artist: tc.artist,
        durationSec: tc.durationSec,
      });
      if (tc.allowsReversedCandidate) {
        expect(candidates.length).toBeGreaterThanOrEqual(2);
        expect(candidates.some((c) => c.title === tc.expectedTitle)).toBe(true);
      } else {
        expect(candidates[0]?.title).toBe(tc.expectedTitle);
        if (tc.expectedArtistIncludes) {
          expect(candidates[0]?.artist).toContain(tc.expectedArtistIncludes);
        }
      }
    }
  });

  it("scores LRCLIB candidates strictly to block false positives and downgrade moderate MV duration drift to plain", () => {
    const query = {
      title: "hello em có khỏe không 👽.mp3 - Dfoxie37 & Myhoa & Tuann",
      artist: "Dfoxie37",
      durationSec: 155,
    };
    const candidates = extractLyricsCandidates(query);

    // Unrelated track sharing exact duration must be rejected.
    expect(
      scoreLrcLibCandidate(
        {
          id: 1,
          trackName: "Completely Different Song",
          artistName: "Random Artist",
          duration: 155,
          syncedLyrics: "[00:01.00]Wrong",
          plainLyrics: "Wrong",
        },
        query,
        candidates,
        155
      )
    ).toBeNull();

    // Multi-artist exact match with <=5s drift keeps synced status.
    const exactMatch = scoreLrcLibCandidate(
      {
        id: 2,
        trackName: "hello em có khỏe không",
        artistName: "Dfoxie37, Myhoa, Tuann",
        duration: 154.9,
        syncedLyrics: "[00:01.00]Hello em",
        plainLyrics: "Hello em",
      },
      query,
      candidates,
      155
    );
    expect(exactMatch?.result.status).toBe("synced");

    // Moderate MV intro/outro drift (12s) with strong title+artist match downgrades to plain.
    const driftedMatch = scoreLrcLibCandidate(
      {
        id: 3,
        trackName: "hello em có khỏe không",
        artistName: "Dfoxie37, Myhoa, Tuann",
        duration: 167,
        syncedLyrics: "[00:01.00]Hello em",
        plainLyrics: "Hello em",
      },
      query,
      candidates,
      155
    );
    expect(driftedMatch?.result.status).toBe("plain");
    expect(driftedMatch?.result.syncedLyrics).toBeNull();
    expect(driftedMatch?.result.plainLyrics).toBe("Hello em");
  });
});

describe("LrcLibProvider", () => {
  it("prefers exact /api/get lookup and maps synced, plain, and instrumental records", async () => {
    const requestedUrls: string[] = [];
    const fetchFn = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.includes("track_name=Synced")) {
        return new Response(
          JSON.stringify({
            instrumental: false,
            syncedLyrics: "[00:01.00]Hello",
            plainLyrics: "Hello",
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      if (url.includes("track_name=Plain")) {
        return new Response(
          JSON.stringify({
            instrumental: false,
            syncedLyrics: null,
            plainLyrics: "Line one\nLine two",
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      return new Response(
        JSON.stringify({
          instrumental: true,
          syncedLyrics: null,
          plainLyrics: null,
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    });

    const provider = new LrcLibProvider({ fetchFn: fetchFn as typeof fetch });

    expect(
      await provider.lookup({
        title: "Synced (Official MV)",
        artist: "Artist - Topic",
        durationSec: 200,
      })
    ).toEqual({
      status: "synced",
      syncedLyrics: "[00:01.00]Hello",
      plainLyrics: "Hello",
      source: "lrclib",
    });

    expect(
      await provider.lookup({ title: "Plain", artist: "Artist", durationSec: 180 })
    ).toEqual({
      status: "plain",
      syncedLyrics: null,
      plainLyrics: "Line one\nLine two",
      source: "lrclib",
    });

    expect(
      await provider.lookup({ title: "Inst", artist: "Artist", durationSec: 150 })
    ).toEqual({
      status: "instrumental",
      syncedLyrics: null,
      plainLyrics: null,
      source: "lrclib",
    });

    expect(requestedUrls).toHaveLength(3);
    expect(requestedUrls[0]).toContain("/api/get?");
    expect(requestedUrls[0]).toContain("duration=200");
  });

  it("falls back to /api/search picking closest duration within 5s and prefers synced on ties", async () => {
    const fetchFn = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("/api/get?")) {
        return new Response(null, { status: 404 });
      }
      if (url.includes("track_name=CloseMatch")) {
        return new Response(
          JSON.stringify([
            { duration: 204, instrumental: false, syncedLyrics: "[00:01.00]Farther", plainLyrics: "Farther" },
            { duration: 202, instrumental: false, syncedLyrics: null, plainLyrics: "Plain tie" },
            { duration: 198, instrumental: false, syncedLyrics: "[00:01.00]Synced tie", plainLyrics: "Synced tie" },
          ]),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      return new Response(
        JSON.stringify([
          { duration: 206, instrumental: false, syncedLyrics: "[00:01.00]Too far", plainLyrics: "Too far" },
        ]),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    });

    const provider = new LrcLibProvider({ fetchFn: fetchFn as typeof fetch });

    expect(
      await provider.lookup({ title: "CloseMatch", artist: "Artist", durationSec: 200 })
    ).toEqual({
      status: "synced",
      syncedLyrics: "[00:01.00]Synced tie",
      plainLyrics: "Synced tie",
      source: "lrclib",
    });

    expect(
      await provider.lookup({ title: "TooFar", artist: "Artist", durationSec: 200 })
    ).toEqual({
      status: "not_found",
      syncedLyrics: null,
      plainLyrics: null,
      source: "lrclib",
    });
  });

  it("falls back to /api/search?q=<title> when artist-scoped search returns no match", async () => {
    const requestedUrls: string[] = [];
    const fetchFn = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.includes("/api/get?")) {
        return new Response(null, { status: 404 });
      }
      if (url.includes("/api/search?track_name=")) {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.includes("/api/search?q=Pick+Anh")) {
        return new Response(
          JSON.stringify([
            {
              duration: 115,
              instrumental: false,
              syncedLyrics: "[00:01.00]Wrong song",
              plainLyrics: "Wrong song",
            },
            {
              duration: 183,
              instrumental: false,
              syncedLyrics: null,
              plainLyrics: "Pick anh di em",
            },
          ]),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });

    const provider = new LrcLibProvider({ fetchFn: fetchFn as typeof fetch });
    expect(
      await provider.lookup({
        title: "EMILY - Pick Anh (Ft. Dangrangto) | Official Visualizer",
        artist: "BIGDADDY x EMILY",
        durationSec: 188,
      })
    ).toEqual({
      status: "plain",
      syncedLyrics: null,
      plainLyrics: "Pick anh di em",
      source: "lrclib",
    });

    expect(requestedUrls.some((url) => url.includes("/api/search?q=Pick+Anh"))).toBe(true);
  });

  it("enforces 6s timeout and throws LyricsProviderError on timeout or upstream 5xx", async () => {
    expect(DEFAULT_LRCLIB_TIMEOUT_MS).toBe(6_000);

    vi.useFakeTimers();
    try {
      const slowFetch = vi.fn(
        (_input: string | URL | Request, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              const abortErr = new Error("aborted");
              abortErr.name = "AbortError";
              reject(abortErr);
            });
          })
      );

      const slowProvider = new LrcLibProvider({ fetchFn: slowFetch as typeof fetch });
      const pending = slowProvider.lookup({ title: "Slow", artist: "Artist", durationSec: 120 });
      const assertion = expect(pending).rejects.toMatchObject({
        name: "LyricsProviderError",
        code: "LYRICS_TIMEOUT",
      });
      await vi.advanceTimersByTimeAsync(6_000);
      await assertion;
    } finally {
      vi.useRealTimers();
    }

    const failingProvider = new LrcLibProvider({
      fetchFn: vi.fn(async () => new Response("boom", { status: 503 })) as typeof fetch,
    });
    await expect(
      failingProvider.lookup({ title: "Down", artist: "Artist", durationSec: 120 })
    ).rejects.toBeInstanceOf(LyricsProviderError);
  });
});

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
  async search() {
    return [];
  }
  async getRelated() {
    return [];
  }
  async resolveUrl() {
    return {
      sourceId: "fake",
      title: "Fake",
      artist: "Fake",
      durationSec: 120,
      thumbnailUrl: null,
      webpageUrl: "https://www.youtube.com/watch?v=fake",
    };
  }
  async resolvePlaylist() {
    return {
      playlistId: "PLfake",
      title: "Fake Playlist",
      description: null,
      entries: [],
      truncated: false,
    };
  }
  async getDirectStreamUrl(): Promise<DirectStreamInfo> {
    return { url: "https://cdn.example.test/fake.m4a", contentType: "audio/mp4" };
  }
  async openStreamProxy(): Promise<MusicStreamResult> {
    const buf = Buffer.from("AUDIO", "utf8");
    return { stream: Readable.from(buf), contentType: "audio/mp4", contentLength: buf.length };
  }
  async downloadLightweightAudio(): Promise<DownloadedAudioResult> {
    return { mimeType: "audio/mp4", fileSizeBytes: 5 };
  }
}

class FakeLyricsProvider implements LyricsProvider {
  calls: LyricsLookupQuery[] = [];
  searchCalls: string[] = [];
  results = new Map<string, LyricsLookupResult | Error>();
  searchResults: LyricsSearchCandidate[] = [];

  async lookup(query: LyricsLookupQuery): Promise<LyricsLookupResult> {
    this.calls.push(query);
    const configured = this.results.get(query.title);
    if (configured instanceof Error) {
      throw configured;
    }
    return (
      configured ?? {
        status: "not_found",
        syncedLyrics: null,
        plainLyrics: null,
        source: "lrclib",
      }
    );
  }

  async searchCandidates(rawQuery: string): Promise<LyricsSearchCandidate[]> {
    this.searchCalls.push(rawQuery);
    return this.searchResults;
  }
}

class FakeSponsorBlockProvider implements SponsorBlockProvider {
  calls: string[] = [];
  segmentsByVideoId = new Map<string, NonMusicSegment[]>();

  async getNonMusicSegments(videoId: string): Promise<NonMusicSegment[]> {
    this.calls.push(videoId);
    return this.segmentsByVideoId.get(videoId) ?? [];
  }
}

describe("HttpSponsorBlockProvider", () => {
  it("extracts and normalizes music_offtopic segments, and fails open on 404, timeout, or invalid JSON", async () => {
    const validFetch = vi.fn(async (input: string | URL | Request) => {
      expect(String(input)).toContain("videoID=abc123");
      expect(String(input)).toContain("music_offtopic");
      return new Response(
        JSON.stringify([
          { category: "sponsor", segment: [5, 10] },
          { category: "music_offtopic", segment: [0, 18.25] },
          { category: "music_offtopic", segment: [15, 22] },
          { category: "music_offtopic", segment: [210, 235.5] },
          { category: "music_offtopic", segment: [50, 50] },
        ]),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    });
    const provider = new HttpSponsorBlockProvider({ fetchFn: validFetch as typeof fetch });
    expect(await provider.getNonMusicSegments("abc123")).toEqual([
      { startSec: 0, endSec: 22 },
      { startSec: 210, endSec: 235.5 },
    ]);

    const notFoundProvider = new HttpSponsorBlockProvider({
      fetchFn: (async () => new Response("", { status: 404 })) as typeof fetch,
    });
    expect(await notFoundProvider.getNonMusicSegments("missing")).toEqual([]);

    const badJsonProvider = new HttpSponsorBlockProvider({
      fetchFn: (async () => new Response("not json", { status: 200 })) as typeof fetch,
    });
    expect(await badJsonProvider.getNonMusicSegments("badjson")).toEqual([]);

    const timeoutProvider = new HttpSponsorBlockProvider({
      timeoutMs: 15,
      fetchFn: ((_url: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
          });
        })) as typeof fetch,
    });
    expect(await timeoutProvider.getNonMusicSegments("slow")).toEqual([]);
  });
});

describe("GET /api/tracks/:id/lyrics HTTP seam", () => {
  const createdEmails: string[] = [];
  const createdTrackIds: string[] = [];

  async function registerAgent(app: ReturnType<typeof createApp>, label: string) {
    const email = `lyrics-test-${label}-${randomUUID()}@example.com`;
    createdEmails.push(email);
    const agent = request.agent(app);
    const res = await agent.post("/api/auth/register").send({
      email,
      password: "secret-password",
      displayName: `Lyrics ${label}`,
    });
    expect(res.status).toBe(201);
    return { agent, userId: res.body.user.id as string };
  }

  async function insertTrack(overrides: Partial<typeof tracks.$inferInsert> = {}) {
    const [row] = await db!
      .insert(tracks)
      .values({
        sourceType: "youtube",
        sourceId: `lyr-${randomUUID().replace(/-/g, "").slice(0, 12)}`,
        title: `Song ${randomUUID().slice(0, 6)}`,
        artist: "Sơn Tùng M-TP",
        durationSec: 220,
        cacheStatus: "none",
        ...overrides,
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

  it("enforces authentication, UUID validation, 404 for missing tracks, and upload ownership", async () => {
    const lyricsProvider = new FakeLyricsProvider();
    const app = createApp({
      storageProvider: new InMemoryStorageProvider(),
      musicProvider: new FakeMusicProvider(),
      lyricsProvider,
      sponsorBlockProvider: new FakeSponsorBlockProvider(),
    });

    const unauth = await request(app).get(`/api/tracks/${randomUUID()}/lyrics`);
    expect(unauth.status).toBe(401);

    const { agent: alice, userId: aliceId } = await registerAgent(app, "alice");
    const { agent: bob } = await registerAgent(app, "bob");

    expect((await alice.get("/api/tracks/not-a-uuid/lyrics")).status).toBe(400);
    expect((await alice.get(`/api/tracks/${randomUUID()}/lyrics`)).status).toBe(404);

    const aliceUpload = await insertTrack({
      sourceType: "upload",
      sourceId: null,
      uploadedBy: aliceId,
      storageKey: `uploads/${aliceId}/demo.mp3`,
      cacheStatus: "cached",
    });

    expect((await bob.get(`/api/tracks/${aliceUpload.id}/lyrics`)).status).toBe(403);
    expect(lyricsProvider.calls).toHaveLength(0);
  });

  it("caches all 4 lyrics statuses in PostgreSQL and shares cache across users without re-calling provider", async () => {
    const lyricsProvider = new FakeLyricsProvider();
    const app = createApp({
      storageProvider: new InMemoryStorageProvider(),
      musicProvider: new FakeMusicProvider(),
      lyricsProvider,
      sponsorBlockProvider: new FakeSponsorBlockProvider(),
    });
    const { agent: alice } = await registerAgent(app, "cache-alice");
    const { agent: bob } = await registerAgent(app, "cache-bob");

    const syncedTrack = await insertTrack({ title: `Synced-${randomUUID().slice(0, 6)}` });
    const plainTrack = await insertTrack({ title: `Plain-${randomUUID().slice(0, 6)}` });
    const instTrack = await insertTrack({ title: `Inst-${randomUUID().slice(0, 6)}` });
    const missingTrack = await insertTrack({ title: `Missing-${randomUUID().slice(0, 6)}` });

    lyricsProvider.results.set(syncedTrack.title, {
      status: "synced",
      syncedLyrics: "[00:10.00]Câu một\n[00:05.00]Mở đầu",
      plainLyrics: "Mở đầu\nCâu một",
      source: "lrclib",
    });
    lyricsProvider.results.set(plainTrack.title, {
      status: "plain",
      syncedLyrics: null,
      plainLyrics: "Lời thường không timestamp",
      source: "lrclib",
    });
    lyricsProvider.results.set(instTrack.title, {
      status: "instrumental",
      syncedLyrics: null,
      plainLyrics: null,
      source: "lrclib",
    });

    const syncedRes = await alice.get(`/api/tracks/${syncedTrack.id}/lyrics`);
    expect(syncedRes.status).toBe(200);
    const parsedSynced = trackLyricsResponseSchema.parse(syncedRes.body).lyrics;
    expect(parsedSynced.status).toBe("synced");
    expect(parsedSynced.lines).toEqual([
      { timeSec: 5, text: "Mở đầu" },
      { timeSec: 10, text: "Câu một" },
    ]);

    // Second user hits shared DB cache without invoking provider again
    const bobSyncedRes = await bob.get(`/api/tracks/${syncedTrack.id}/lyrics`);
    expect(bobSyncedRes.status).toBe(200);
    expect(bobSyncedRes.body).toEqual(syncedRes.body);

    const plainRes = await alice.get(`/api/tracks/${plainTrack.id}/lyrics`);
    expect(trackLyricsResponseSchema.parse(plainRes.body).lyrics).toMatchObject({
      status: "plain",
      plainLyrics: "Lời thường không timestamp",
      lines: [],
    });

    const instRes = await alice.get(`/api/tracks/${instTrack.id}/lyrics`);
    expect(trackLyricsResponseSchema.parse(instRes.body).lyrics).toMatchObject({
      status: "instrumental",
      lines: [],
    });

    const missingRes = await alice.get(`/api/tracks/${missingTrack.id}/lyrics`);
    expect(trackLyricsResponseSchema.parse(missingRes.body).lyrics).toMatchObject({
      status: "not_found",
      lines: [],
    });
    // Repeat request within 7 days uses cached not_found row
    const missingAgain = await bob.get(`/api/tracks/${missingTrack.id}/lyrics`);
    expect(missingAgain.status).toBe(200);
    expect(lyricsProvider.calls).toHaveLength(4);
  });

  it("re-queries provider when cached not_found is older than 7 days", async () => {
    const lyricsProvider = new FakeLyricsProvider();
    const app = createApp({
      storageProvider: new InMemoryStorageProvider(),
      musicProvider: new FakeMusicProvider(),
      lyricsProvider,
      sponsorBlockProvider: new FakeSponsorBlockProvider(),
    });
    const { agent } = await registerAgent(app, "expiry");
    const track = await insertTrack({ title: `Expired-${randomUUID().slice(0, 6)}` });

    await db!.insert(trackLyrics).values({
      trackId: track.id,
      status: "not_found",
      syncedLyrics: null,
      plainLyrics: null,
      source: "lrclib",
      fetchedAt: new Date(Date.now() - LYRICS_NOT_FOUND_TTL_MS - 60_000),
    });

    lyricsProvider.results.set(track.title, {
      status: "synced",
      syncedLyrics: "[00:02.00]Đã có lời mới",
      plainLyrics: "Đã có lời mới",
      source: "lrclib",
    });

    const res = await agent.get(`/api/tracks/${track.id}/lyrics`);
    expect(res.status).toBe(200);
    const lyrics = trackLyricsResponseSchema.parse(res.body).lyrics;
    expect(lyrics.status).toBe("synced");
    expect(lyrics.lines).toEqual([{ timeSec: 2, text: "Đã có lời mới" }]);
    expect(lyricsProvider.calls).toHaveLength(1);
  });

  it("returns 503 LYRICS_UNAVAILABLE on provider error/timeout without caching not_found or breaking streaming", async () => {
    const lyricsProvider = new FakeLyricsProvider();
    const app = createApp({
      storageProvider: new InMemoryStorageProvider(),
      musicProvider: new FakeMusicProvider(),
      lyricsProvider,
      sponsorBlockProvider: new FakeSponsorBlockProvider(),
    });
    const { agent } = await registerAgent(app, "error");
    const track = await insertTrack({ title: `Timeout-${randomUUID().slice(0, 6)}` });

    lyricsProvider.results.set(
      track.title,
      new LyricsProviderError("LRCLIB timeout", "LYRICS_TIMEOUT")
    );

    const failRes = await agent.get(`/api/tracks/${track.id}/lyrics`);
    expect(failRes.status).toBe(503);
    expect(failRes.body.code).toBe("LYRICS_UNAVAILABLE");

    // Transient failure must not be cached as not_found
    const cachedRows = await db!
      .select()
      .from(trackLyrics)
      .where(eq(trackLyrics.trackId, track.id));
    expect(cachedRows).toHaveLength(0);

    // Track streaming still works independently
    const streamRes = await agent.get(`/api/tracks/${track.id}/stream`);
    expect(streamRes.status).toBe(200);
    expect(Buffer.from(streamRes.body).toString("utf8")).toBe("AUDIO");
  });

  it("cascades delete from tracks to track_lyrics", async () => {
    const lyricsProvider = new FakeLyricsProvider();
    const app = createApp({
      storageProvider: new InMemoryStorageProvider(),
      musicProvider: new FakeMusicProvider(),
      lyricsProvider,
      sponsorBlockProvider: new FakeSponsorBlockProvider(),
    });
    const { agent } = await registerAgent(app, "cascade");
    const track = await insertTrack({ title: `Cascade-${randomUUID().slice(0, 6)}` });

    lyricsProvider.results.set(track.title, {
      status: "plain",
      syncedLyrics: null,
      plainLyrics: "Sẽ tự xóa theo track",
      source: "lrclib",
    });

    const res = await agent.get(`/api/tracks/${track.id}/lyrics`);
    expect(res.status).toBe(200);

    await db!.delete(tracks).where(eq(tracks.id, track.id));
    const remaining = await db!
      .select()
      .from(trackLyrics)
      .where(eq(trackLyrics.trackId, track.id));
    expect(remaining).toHaveLength(0);
  });

  it("supports ?refresh=1 to bypass fresh not_found cache, plus manual lyrics search and PUT selection", async () => {
    const lyricsProvider = new FakeLyricsProvider();
    lyricsProvider.searchResults = [
      {
        id: 777,
        trackName: "thế giới của anh",
        artistName: "Dangrangto",
        albumName: null,
        durationSec: 264,
        status: "synced",
        syncedLyrics: "[00:04.00]Lời thủ công",
        plainLyrics: "Lời thủ công",
      },
    ];
    const app = createApp({
      storageProvider: new InMemoryStorageProvider(),
      musicProvider: new FakeMusicProvider(),
      lyricsProvider,
      sponsorBlockProvider: new FakeSponsorBlockProvider(),
    });
    const { agent } = await registerAgent(app, "manual");
    const track = await insertTrack({ title: `Manual-${randomUUID().slice(0, 6)}` });

    // Seed a fresh not_found cache entry.
    await db!.insert(trackLyrics).values({
      trackId: track.id,
      status: "not_found",
      syncedLyrics: null,
      plainLyrics: null,
      source: "lrclib",
      fetchedAt: new Date(),
    });

    // Normal GET serves cached not_found without calling provider.
    const cachedRes = await agent.get(`/api/tracks/${track.id}/lyrics`);
    expect(cachedRes.status).toBe(200);
    expect(cachedRes.body.lyrics.status).toBe("not_found");
    expect(lyricsProvider.calls).toHaveLength(0);

    // ?refresh=1 bypasses fresh not_found cache and re-queries provider.
    lyricsProvider.results.set(track.title, {
      status: "plain",
      syncedLyrics: null,
      plainLyrics: "Tìm lại thành công",
      source: "lrclib",
    });
    const refreshRes = await agent.get(`/api/tracks/${track.id}/lyrics?refresh=1`);
    expect(refreshRes.status).toBe(200);
    expect(refreshRes.body.lyrics.status).toBe("plain");
    expect(lyricsProvider.calls).toHaveLength(1);

    // Manual search returns candidates.
    const badSearch = await agent.get(`/api/tracks/${track.id}/lyrics/search?q=%20`);
    expect(badSearch.status).toBe(400);

    const searchRes = await agent
      .get(`/api/tracks/${track.id}/lyrics/search`)
      .query({ q: "thế giới của anh" });
    expect(searchRes.status).toBe(200);
    const parsedSearch = lyricsSearchResponseSchema.parse(searchRes.body);
    expect(parsedSearch.candidates).toHaveLength(1);
    expect(parsedSearch.candidates[0]?.id).toBe(777);
    expect(lyricsProvider.searchCalls).toEqual(["thế giới của anh"]);

    // PUT persists the selected candidate so subsequent GET returns synced lyrics directly.
    const putRes = await agent.put(`/api/tracks/${track.id}/lyrics`).send({
      status: "synced",
      syncedLyrics: "[00:04.00]Lời thủ công",
      plainLyrics: "Lời thủ công",
    });
    expect(putRes.status).toBe(200);
    const putLyrics = trackLyricsResponseSchema.parse(putRes.body).lyrics;
    expect(putLyrics.status).toBe("synced");
    expect(putLyrics.source).toBe("manual");
    expect(putLyrics.lines).toEqual([{ timeSec: 4, text: "Lời thủ công" }]);

    const afterGet = await agent.get(`/api/tracks/${track.id}/lyrics`);
    expect(afterGet.status).toBe(200);
    expect(afterGet.body.lyrics.status).toBe("synced");
    expect(lyricsProvider.calls).toHaveLength(1);
  });

  it("subtracts SponsorBlock music_offtopic duration before lookup and persists segments", async () => {
    const lyricsProvider = new FakeLyricsProvider();
    const sponsorBlockProvider = new FakeSponsorBlockProvider();
    const app = createApp({
      storageProvider: new InMemoryStorageProvider(),
      musicProvider: new FakeMusicProvider(),
      lyricsProvider,
      sponsorBlockProvider,
    });
    const { agent } = await registerAgent(app, "sponsorblock");
    const mvTrack = await insertTrack({
      title: `MV-${randomUUID().slice(0, 6)}`,
      durationSec: 260,
    });

    sponsorBlockProvider.segmentsByVideoId.set(mvTrack.sourceId!, [
      { startSec: 0, endSec: 25 },
      { startSec: 245, endSec: 260 },
    ]);
    lyricsProvider.results.set(mvTrack.title, {
      status: "synced",
      syncedLyrics: "[00:05.00]Câu mở đầu",
      plainLyrics: "Câu mở đầu",
      source: "lrclib",
    });

    const res = await agent.get(`/api/tracks/${mvTrack.id}/lyrics`);
    expect(res.status).toBe(200);
    expect(sponsorBlockProvider.calls).toEqual([mvTrack.sourceId]);
    expect(lyricsProvider.calls).toEqual([
      {
        title: mvTrack.title,
        artist: mvTrack.artist,
        durationSec: 220,
        sourceId: mvTrack.sourceId,
      },
    ]);

    const parsed = trackLyricsResponseSchema.parse(res.body).lyrics;
    expect(parsed.offsetSec).toBe(0);
    expect(parsed.nonMusicSegments).toEqual([
      { startSec: 0, endSec: 25 },
      { startSec: 245, endSec: 260 },
    ]);
  });

  it("persists manual offset via PATCH /api/tracks/:id/lyrics/offset with validation and ownership checks", async () => {
    const lyricsProvider = new FakeLyricsProvider();
    const app = createApp({
      storageProvider: new InMemoryStorageProvider(),
      musicProvider: new FakeMusicProvider(),
      lyricsProvider,
      sponsorBlockProvider: new FakeSponsorBlockProvider(),
    });
    const { agent: alice, userId: aliceId } = await registerAgent(app, "offset-alice");
    const { agent: bob } = await registerAgent(app, "offset-bob");

    const noLyricsTrack = await insertTrack({ title: `NoLyrics-${randomUUID().slice(0, 6)}` });
    const missingLyricsRes = await alice
      .patch(`/api/tracks/${noLyricsTrack.id}/lyrics/offset`)
      .send({ offsetSec: 1.5 });
    expect(missingLyricsRes.status).toBe(404);
    expect(missingLyricsRes.body.code).toBe("LYRICS_NOT_FOUND");

    const badOffsetRes = await alice
      .patch(`/api/tracks/${noLyricsTrack.id}/lyrics/offset`)
      .send({ offsetSec: 9999 });
    expect(badOffsetRes.status).toBe(400);
    expect(badOffsetRes.body.code).toBe("INVALID_OFFSET");

    const uploadTrack = await insertTrack({
      sourceType: "upload",
      sourceId: null,
      uploadedBy: aliceId,
      storageKey: `uploads/${aliceId}/offset.mp3`,
      cacheStatus: "cached",
      title: `UploadOffset-${randomUUID().slice(0, 6)}`,
    });
    lyricsProvider.results.set(uploadTrack.title, {
      status: "synced",
      syncedLyrics: "[00:05.00]Câu đầu",
      plainLyrics: "Câu đầu",
      source: "lrclib",
    });

    await alice.get(`/api/tracks/${uploadTrack.id}/lyrics`);
    expect(
      (await bob.patch(`/api/tracks/${uploadTrack.id}/lyrics/offset`).send({ offsetSec: 2 })).status
    ).toBe(403);

    const patchRes = await alice
      .patch(`/api/tracks/${uploadTrack.id}/lyrics/offset`)
      .send({ offsetSec: 2.345 });
    expect(patchRes.status).toBe(200);
    const updated = trackLyricsResponseSchema.parse(patchRes.body).lyrics;
    expect(updated.offsetSec).toBe(2.345);

    const afterGet = await alice.get(`/api/tracks/${uploadTrack.id}/lyrics`);
    expect(trackLyricsResponseSchema.parse(afterGet.body).lyrics.offsetSec).toBe(2.345);
  });

  it("upgrades stale plain ytmusic lyrics in background via SWR, keeps plain on miss, and skips manual", async () => {
    const lyricsProvider = new FakeLyricsProvider();
    const app = createApp({
      storageProvider: new InMemoryStorageProvider(),
      musicProvider: new FakeMusicProvider(),
      lyricsProvider,
      sponsorBlockProvider: new FakeSponsorBlockProvider(),
    });
    const { agent } = await registerAgent(app, "swr");

    const staleAt = new Date(Date.now() - LYRICS_PLAIN_REVALIDATE_TTL_MS - 60_000);

    // 1. Stale ytmusic plain lyrics -> returns plain immediately, upgrades to synced in background.
    const upgradeTrack = await insertTrack({ title: `Upgrade-${randomUUID().slice(0, 6)}` });
    await db!.insert(trackLyrics).values({
      trackId: upgradeTrack.id,
      status: "plain",
      syncedLyrics: null,
      plainLyrics: "Lời cũ từ YTMusic",
      source: "ytmusic",
      offsetMs: 0,
      nonMusicSegments: [],
      fetchedAt: staleAt,
    });
    lyricsProvider.results.set(upgradeTrack.title, {
      status: "synced",
      syncedLyrics: "[00:02.00]Lời synced mới",
      plainLyrics: "Lời synced mới",
      source: "lrclib",
    });

    const firstRes = await agent.get(`/api/tracks/${upgradeTrack.id}/lyrics`);
    expect(firstRes.status).toBe(200);
    const firstLyrics = trackLyricsResponseSchema.parse(firstRes.body).lyrics;
    expect(firstLyrics.status).toBe("plain");
    expect(firstLyrics.source).toBe("ytmusic");
    expect(firstLyrics.plainLyrics).toBe("Lời cũ từ YTMusic");

    await vi.waitFor(
      async () => {
        const [row] = await db!
          .select()
          .from(trackLyrics)
          .where(eq(trackLyrics.trackId, upgradeTrack.id));
        expect(row?.status).toBe("synced");
        expect(row?.source).toBe("lrclib");
        expect(row?.syncedLyrics).toBe("[00:02.00]Lời synced mới");
      },
      { timeout: 10_000, interval: 150 }
    );

    // 2. Stale ytmusic plain lyrics when LRCLIB returns not_found -> preserves plain lyrics, bumps fetchedAt.
    const keepTrack = await insertTrack({ title: `KeepPlain-${randomUUID().slice(0, 6)}` });
    await db!.insert(trackLyrics).values({
      trackId: keepTrack.id,
      status: "plain",
      syncedLyrics: null,
      plainLyrics: "Giữ nguyên lời YTMusic",
      source: "ytmusic",
      offsetMs: 0,
      nonMusicSegments: [],
      fetchedAt: staleAt,
    });
    lyricsProvider.results.set(keepTrack.title, {
      status: "not_found",
      syncedLyrics: null,
      plainLyrics: null,
      source: "lrclib",
    });

    const keepRes = await agent.get(`/api/tracks/${keepTrack.id}/lyrics`);
    expect(keepRes.status).toBe(200);
    await vi.waitFor(
      async () => {
        const [row] = await db!
          .select()
          .from(trackLyrics)
          .where(eq(trackLyrics.trackId, keepTrack.id));
        expect(row?.fetchedAt.getTime()).toBeGreaterThan(staleAt.getTime());
        expect(row?.status).toBe("plain");
        expect(row?.source).toBe("ytmusic");
        expect(row?.plainLyrics).toBe("Giữ nguyên lời YTMusic");
      },
      { timeout: 10_000, interval: 150 }
    );

    // 3. Stale manual plain lyrics -> SWR never runs.
    const manualTrack = await insertTrack({ title: `Manual-${randomUUID().slice(0, 6)}` });
    await db!.insert(trackLyrics).values({
      trackId: manualTrack.id,
      status: "plain",
      syncedLyrics: null,
      plainLyrics: "Người dùng tự chọn",
      source: "manual",
      offsetMs: 0,
      nonMusicSegments: [],
      fetchedAt: staleAt,
    });
    const callsBeforeManual = lyricsProvider.calls.length;
    const manualRes = await agent.get(`/api/tracks/${manualTrack.id}/lyrics`);
    expect(manualRes.status).toBe(200);
    expect(manualRes.body.lyrics.source).toBe("manual");
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(lyricsProvider.calls).toHaveLength(callsBeforeManual);
  });
});

describe("CompositeLyricsProvider & isPlainLyricsStaleForUpgrade", () => {
  it("prioritizes LRCLIB, falls back to YTMusic on miss or error, and rethrows when fallback is empty", async () => {
    const primaryLookup = vi
      .fn<LyricsProvider["lookup"]>()
      .mockResolvedValueOnce({
        status: "synced",
        syncedLyrics: "[00:01.00]Synced",
        plainLyrics: "Synced",
        source: "lrclib",
      })
      .mockResolvedValueOnce({
        status: "not_found",
        syncedLyrics: null,
        plainLyrics: null,
        source: "lrclib",
      })
      .mockRejectedValueOnce(new LyricsProviderError("timeout", "LYRICS_TIMEOUT"))
      .mockRejectedValueOnce(new LyricsProviderError("down", "LYRICS_UPSTREAM_ERROR"));

    const fallback = vi
      .fn()
      .mockResolvedValueOnce("  Lời từ YouTube Music  ")
      .mockResolvedValueOnce("Fallback khi LRCLIB lỗi")
      .mockResolvedValueOnce(null);

    const provider = new CompositeLyricsProvider({ lookup: primaryLookup }, fallback);

    const synced = await provider.lookup({
      title: "Song A",
      artist: "Artist A",
      durationSec: 200,
      sourceId: "vid-1",
    });
    expect(synced.status).toBe("synced");
    expect(synced.source).toBe("lrclib");
    expect(fallback).not.toHaveBeenCalled();

    const fromYtm = await provider.lookup({
      title: "Song B",
      artist: "Artist B",
      durationSec: 200,
      sourceId: "vid-2",
    });
    expect(fromYtm).toEqual({
      status: "plain",
      syncedLyrics: null,
      plainLyrics: "Lời từ YouTube Music",
      source: "ytmusic",
    });

    const recovered = await provider.lookup({
      title: "Song C",
      artist: "Artist C",
      durationSec: 200,
      sourceId: "vid-3",
    });
    expect(recovered.source).toBe("ytmusic");
    expect(recovered.plainLyrics).toBe("Fallback khi LRCLIB lỗi");

    await expect(
      provider.lookup({
        title: "Song D",
        artist: "Artist D",
        durationSec: 200,
        sourceId: "vid-4",
      })
    ).rejects.toBeInstanceOf(LyricsProviderError);
  });

  it("identifies stale plain lyrics eligible for background upgrade", () => {
    const now = Date.now();
    const staleDate = new Date(now - LYRICS_PLAIN_REVALIDATE_TTL_MS - 1000);
    const freshDate = new Date(now - 60_000);

    expect(isPlainLyricsStaleForUpgrade({ status: "plain", source: "ytmusic", fetchedAt: staleDate }, now)).toBe(true);
    expect(isPlainLyricsStaleForUpgrade({ status: "plain", source: "lrclib", fetchedAt: staleDate }, now)).toBe(true);
    expect(isPlainLyricsStaleForUpgrade({ status: "plain", source: "manual", fetchedAt: staleDate }, now)).toBe(false);
    expect(isPlainLyricsStaleForUpgrade({ status: "synced", source: "lrclib", fetchedAt: staleDate }, now)).toBe(false);
    expect(isPlainLyricsStaleForUpgrade({ status: "plain", source: "ytmusic", fetchedAt: freshDate }, now)).toBe(false);
  });
});
