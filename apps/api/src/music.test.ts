import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  DIRECT_AUDIO_FORMAT_SELECTOR,
  StreamUnavailableError,
  YouTubeMusicProvider,
  isAppleWebKitAudioClient,
  resolveCookiesFilePath,
} from "./services/music.js";

describe("YouTubeMusicProvider direct stream LRU cache & lightweight download format detection", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(tempDirs.map((dir) => fsp.rm(dir, { recursive: true, force: true })));
    tempDirs.length = 0;
  });

  it("caches getDirectStreamUrl() in an in-memory LRU cache and respects TTL expiration", async () => {
    let runnerCalls = 0;
    const provider = new YouTubeMusicProvider({
      streamCacheTtlMs: 60,
      runYtDlp: async (args) => {
        runnerCalls += 1;
        const target = args[args.length - 1] ?? "";
        const id = new URL(target).searchParams.get("v") ?? "unknown";
        return JSON.stringify({
          url: `https://cdn.example.test/${id}-${runnerCalls}.webm`,
          ext: "webm",
          filesize: 12345,
          http_headers: { "User-Agent": "MuSoundTest/1.0" },
        });
      },
    });

    const first = await provider.getDirectStreamUrl("abc123");
    const second = await provider.getDirectStreamUrl("abc123");

    expect(runnerCalls).toBe(1);
    expect(second).toEqual(first);
    expect(first.contentType).toBe("audio/webm");

    // Different sourceId misses cache
    const other = await provider.getDirectStreamUrl("xyz789");
    expect(runnerCalls).toBe(2);
    expect(other.url).toContain("xyz789-2.webm");

    // Wait for TTL expiry and verify re-extraction occurs
    await new Promise((resolve) => setTimeout(resolve, 80));
    const refreshed = await provider.getDirectStreamUrl("abc123");
    expect(runnerCalls).toBe(3);
    expect(refreshed.url).toContain("abc123-3.webm");
  });

  it("detects actual .webm / .opus output extension and mimeType from yt-dlp after_move:filepath", async () => {
    const workDir = await fsp.mkdtemp(path.join(os.tmpdir(), "musound-music-test-"));
    tempDirs.push(workDir);

    const provider = new YouTubeMusicProvider({
      runYtDlp: async (args) => {
        const outputIdx = args.indexOf("-o");
        const template = outputIdx >= 0 ? args[outputIdx + 1] : "";
        expect(template).toContain("%(ext)s");
        expect(args).toContain("after_move:filepath");

        const targetUrl = args[args.length - 1] ?? "";
        const id = new URL(targetUrl).searchParams.get("v") ?? "vid";
        const ext = id.includes("opus") ? "opus" : "webm";
        const actualPath = template!.replace("%(ext)s", ext);
        await fsp.mkdir(path.dirname(actualPath), { recursive: true });
        await fsp.writeFile(actualPath, Buffer.from(`AUDIO-${ext}-${id}`, "utf8"));
        return `${actualPath}\n`;
      },
    });

    const webmTarget = path.join(workDir, "track-webm", "audio");
    const webmResult = await provider.downloadLightweightAudio("vid-webm", webmTarget);
    expect(webmResult.mimeType).toBe("audio/webm");
    expect(webmResult.fileSizeBytes).toBeGreaterThan(0);
    expect(webmResult.filePath).toBe(path.resolve(`${webmTarget}.webm`));

    const opusTarget = path.join(workDir, "track-opus", "audio");
    const opusResult = await provider.downloadLightweightAudio("vid-opus", opusTarget);
    expect(opusResult.mimeType).toBe("audio/ogg");
    expect(opusResult.fileSizeBytes).toBeGreaterThan(0);
    expect(opusResult.filePath).toBe(path.resolve(`${opusTarget}.opus`));
  });

  it("resolves flat playlist metadata in one yt-dlp call, filters unavailable items, and handles truncation", async () => {
    const capturedArgs: string[][] = [];
    const provider = new YouTubeMusicProvider({
      runYtDlp: async (args) => {
        capturedArgs.push(args);
        const url = args[args.length - 1] ?? "";
        if (url.includes("PL_TRUNCATED")) {
          return JSON.stringify({
            id: "PL_TRUNCATED",
            title: "Danh sách dài",
            description: "Có nhiều hơn giới hạn",
            playlist_count: 5,
            entries: [
              { id: "v1", title: "Bài 1", channel: "Ca sĩ 1", duration: 180 },
              { id: "v2", title: "[Private video]", channel: "Unknown", duration: null },
              { id: "v3", title: "Bài 3", uploader: "Ca sĩ 3", duration: 200 },
              { id: "v4", title: "Bài 4", artist: "Ca sĩ 4", duration: 210 },
            ],
          });
        }
        return JSON.stringify({
          id: "PL_OK",
          title: "Nhạc Tập Trung",
          description: null,
          playlist_count: 4,
          entries: [
            { id: "a1", title: "Một", channel: "Nghệ sĩ A", duration: 150 },
            { id: "a2", title: "[Deleted video]" },
            { id: "a3", title: "[Unavailable video]", availability: "private" },
            { id: null, title: "Không có ID" },
            { id: "a4", title: "Hai", artist: "Nghệ sĩ B", duration: 240 },
          ],
        });
      },
    });

    const ok = await provider.resolvePlaylist("https://music.youtube.com/playlist?list=PL_OK", 10);
    expect(capturedArgs[0]).toEqual([
      "--flat-playlist",
      "--dump-single-json",
      "--no-warnings",
      "--skip-download",
      "--playlist-end",
      "11",
      "https://www.youtube.com/playlist?list=PL_OK",
    ]);
    expect(ok.playlistId).toBe("PL_OK");
    expect(ok.title).toBe("Nhạc Tập Trung");
    expect(ok.description).toBeNull();
    expect(ok.truncated).toBe(false);
    expect(ok.entries.map((e) => e.sourceId)).toEqual(["a1", "a4"]);

    const truncated = await provider.resolvePlaylist(
      "https://www.youtube.com/watch?v=v1&list=PL_TRUNCATED",
      2
    );
    expect(capturedArgs[1]).toContain("--playlist-end");
    expect(capturedArgs[1]![capturedArgs[1]!.indexOf("--playlist-end") + 1]).toBe("3");
    expect(truncated.truncated).toBe(true);
    expect(truncated.title).toBe("Danh sách dài");
    expect(truncated.description).toBe("Có nhiều hơn giới hạn");
    expect(truncated.entries.map((e) => e.sourceId)).toEqual(["v1", "v3"]);

    await expect(provider.resolvePlaylist("https://example.com/playlist?list=PL123")).rejects.toBeInstanceOf(
      StreamUnavailableError
    );
    expect(capturedArgs).toHaveLength(2);
  });

  it("does not mark playlist as truncated when 100 valid tracks are accompanied by 1 unavailable item", async () => {
    const valid100 = Array.from({ length: 100 }, (_, i) => ({
      id: `v${i + 1}`,
      title: `Bài ${i + 1}`,
      channel: "Ca sĩ Demo",
      duration: 180,
    }));
    const provider = new YouTubeMusicProvider({
      runYtDlp: async (args) => {
        const url = args[args.length - 1] ?? "";
        const isActuallyLonger = url.includes("PL_LONG_200");
        return JSON.stringify({
          id: isActuallyLonger ? "PL_LONG_200" : "PL_100_PLUS_1",
          title: "Playlist 100",
          description: null,
          playlist_count: isActuallyLonger ? 200 : 101,
          entries: [
            ...valid100,
            { id: "gone", title: "[Deleted video]", channel: "Unknown", duration: null },
          ],
        });
      },
    });

    const exact = await provider.resolvePlaylist(
      "https://www.youtube.com/playlist?list=PL_100_PLUS_1",
      100
    );
    expect(exact.entries).toHaveLength(100);
    expect(exact.truncated).toBe(false);

    const longer = await provider.resolvePlaylist(
      "https://www.youtube.com/playlist?list=PL_LONG_200",
      100
    );
    expect(longer.entries).toHaveLength(100);
    expect(longer.truncated).toBe(true);
  });

  it("fetches related YouTube Mix/Radio tracks via list=RD<sourceId>, excludes seed, respects limit, and caches with TTL", async () => {
    const calls: string[][] = [];
    let shouldFail = false;
    const provider = new YouTubeMusicProvider({
      relatedCacheTtlMs: 60,
      runYtDlp: async (args) => {
        calls.push(args);
        if (shouldFail) {
          throw new Error("yt-dlp radio unavailable");
        }
        const entries = [
          { id: "seed123", title: "Seed Song", channel: "Artist A", duration: 200 },
          { id: "rel-1", title: "Related 1", channel: "Artist A", duration: 185 },
          { id: "rel-1", title: "Related 1 Dup", channel: "Artist A", duration: 185 },
          { id: "rel-2", title: "Related 2", uploader: "Artist B", duration: 210 },
          { id: "rel-3", title: "Related 3", artist: "Artist C", duration: 240 },
        ];
        return entries.map((entry) => JSON.stringify(entry)).join("\n");
      },
    });

    const first = await provider.getRelated("seed123", 2);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("--flat-playlist");
    expect(calls[0]?.[calls[0].length - 1]).toContain("list=RDseed123");
    expect(first.map((c) => c.sourceId)).toEqual(["rel-1", "rel-2"]);

    // Second call with higher limit hits the LRU cache without re-running yt-dlp
    const cached = await provider.getRelated("seed123", 5);
    expect(calls).toHaveLength(1);
    expect(cached.map((c) => c.sourceId)).toEqual(["rel-1", "rel-2", "rel-3"]);

    // Wait for TTL expiry; failure propagates without caching
    await new Promise((resolve) => setTimeout(resolve, 80));
    shouldFail = true;
    await expect(provider.getRelated("seed123", 2)).rejects.toThrow();
    expect(calls).toHaveLength(2);

    // Next attempt retries after failure and succeeds
    shouldFail = false;
    const refreshed = await provider.getRelated("seed123", 2);
    expect(calls).toHaveLength(3);
    expect(refreshed.map((c) => c.sourceId)).toEqual(["rel-1", "rel-2"]);
  });

  it("retries openStreamProxy up to 3 attempts on fresh uncached upstream 403s and throws after exhausting retries", async () => {
    let extractCalls = 0;
    const originalFetch = globalThis.fetch;

    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("attempt-3")) {
        return new Response("AUDIO-BYTES", {
          status: 200,
          headers: { "content-type": "audio/mp4", "content-length": "11" },
        });
      }
      return new Response("Forbidden", { status: 403 });
    }) as typeof fetch;

    try {
      const succeedingProvider = new YouTubeMusicProvider({
        streamCacheTtlMs: 60_000,
        runYtDlp: async () => {
          extractCalls += 1;
          return JSON.stringify({
            url: `https://cdn.example.test/attempt-${extractCalls}.m4a`,
            ext: "m4a",
          });
        },
      });

      const streamResult = await succeedingProvider.openStreamProxy("uncached123");
      expect(extractCalls).toBe(3);
      expect(streamResult.contentType).toBe("audio/mp4");
      streamResult.cleanup?.();
      streamResult.stream.destroy();

      let failCalls = 0;
      const failingProvider = new YouTubeMusicProvider({
        streamCacheTtlMs: 60_000,
        runYtDlp: async () => {
          failCalls += 1;
          return JSON.stringify({
            url: `https://cdn.example.test/fail-${failCalls}.m4a`,
            ext: "m4a",
          });
        },
      });

      await expect(failingProvider.openStreamProxy("always403")).rejects.toBeInstanceOf(
        StreamUnavailableError
      );
      expect(failCalls).toBe(3);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("retries openStreamProxy once with a fresh URL when a cached stream URL fails upstream", async () => {
    let extractCalls = 0;
    const requestedUrls: string[] = [];
    const originalFetch = globalThis.fetch;

    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.includes("stale-1")) {
        return new Response("Forbidden", { status: 403 });
      }
      return new Response("AUDIO-BYTES", {
        status: 200,
        headers: { "content-type": "audio/mp4", "content-length": "11" },
      });
    }) as typeof fetch;

    try {
      const provider = new YouTubeMusicProvider({
        streamCacheTtlMs: 60_000,
        runYtDlp: async () => {
          extractCalls += 1;
          return JSON.stringify({
            url:
              extractCalls === 1
                ? "https://cdn.example.test/stale-1.m4a"
                : "https://cdn.example.test/fresh-2.m4a",
            ext: "m4a",
          });
        },
      });

      // Populate cache first so openStreamProxy uses a cached URL.
      await provider.getDirectStreamUrl("retry123");
      expect(extractCalls).toBe(1);

      const streamResult = await provider.openStreamProxy("retry123");
      expect(extractCalls).toBe(2);
      expect(requestedUrls).toEqual([
        "https://cdn.example.test/stale-1.m4a",
        "https://cdn.example.test/fresh-2.m4a",
      ]);
      expect(streamResult.contentType).toBe("audio/mp4");
      streamResult.cleanup?.();
      streamResult.stream.destroy();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("forwards Range header in openStreamProxy and exposes 206 status, Content-Range, Accept-Ranges, and 416 handling", async () => {
    const capturedHeaders: Array<HeadersInit | undefined> = [];
    const originalFetch = globalThis.fetch;

    globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
      capturedHeaders.push(init?.headers);
      const range =
        init?.headers && typeof init.headers === "object" && !Array.isArray(init.headers)
          ? (init.headers as Record<string, string>).Range
          : undefined;
      if (range === "bytes=99999-") {
        return new Response(null, {
          status: 416,
          headers: { "content-range": "bytes */2048" },
        });
      }
      return new Response("RANGE-CHUNK", {
        status: 206,
        headers: {
          "content-type": "audio/mp4",
          "content-length": "11",
          "content-range": "bytes 1024-1034/2048",
          "accept-ranges": "bytes",
        },
      });
    }) as typeof fetch;

    try {
      const provider = new YouTubeMusicProvider({
        runYtDlp: async () =>
          JSON.stringify({
            url: "https://cdn.example.test/range-test.m4a",
            ext: "m4a",
            filesize: 2048,
          }),
      });

      const partial = await provider.openStreamProxy("range123", "bytes=1024-1034");
      expect(partial.statusCode).toBe(206);
      expect(partial.contentRange).toBe("bytes 1024-1034/2048");
      expect(partial.acceptRanges).toBe("bytes");
      expect(partial.contentLength).toBe(11);
      expect((capturedHeaders[0] as Record<string, string>)?.Range).toBe("bytes=1024-1034");
      partial.cleanup?.();
      partial.stream.destroy();

      const unsatisfiable = await provider.openStreamProxy("range123", "bytes=99999-");
      expect(unsatisfiable.statusCode).toBe(416);
      expect(unsatisfiable.contentRange).toBe("bytes */2048");
      unsatisfiable.cleanup?.();
      unsatisfiable.stream.destroy();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("deduplicates concurrent in-flight getDirectStreamUrl() calls for the same sourceId", async () => {
    let runnerCalls = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });

    const provider = new YouTubeMusicProvider({
      streamCacheTtlMs: 60_000,
      runYtDlp: async () => {
        runnerCalls += 1;
        await gate;
        return JSON.stringify({
          url: "https://cdn.example.test/dedup.m4a",
          ext: "m4a",
          filesize: 4096,
        });
      },
    });

    const p1 = provider.getDirectStreamUrl("same-id");
    const p2 = provider.getDirectStreamUrl("same-id");
    const p3 = provider.getDirectStreamUrl("same-id");
    release();

    const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
    expect(runnerCalls).toBe(1);
    expect(r1).toEqual(r2);
    expect(r2).toEqual(r3);
  });

  it("reuses warm directStreamCache URL in downloadLightweightAudio() and falls back to yt-dlp on 403", async () => {
    const workDir = await fsp.mkdtemp(path.join(os.tmpdir(), "musound-reuse-test-"));
    tempDirs.push(workDir);

    let ytdlpCalls = 0;
    let fetchCalls = 0;
    let return403 = false;
    const originalFetch = globalThis.fetch;

    globalThis.fetch = (async () => {
      fetchCalls += 1;
      if (return403) {
        return new Response("Forbidden", { status: 403 });
      }
      return new Response("DIRECT-REUSED-AUDIO", {
        status: 200,
        headers: { "content-type": "audio/webm" },
      });
    }) as typeof fetch;

    try {
      const provider = new YouTubeMusicProvider({
        streamCacheTtlMs: 60_000,
        runYtDlp: async (args) => {
          ytdlpCalls += 1;
          if (args.includes("--dump-single-json")) {
            return JSON.stringify({
              url: "https://cdn.example.test/warm.webm",
              ext: "webm",
            });
          }
          const outputIdx = args.indexOf("-o");
          const template = outputIdx >= 0 ? args[outputIdx + 1] : "";
          const actualPath = template!.replace("%(ext)s", "m4a");
          await fsp.mkdir(path.dirname(actualPath), { recursive: true });
          await fsp.writeFile(actualPath, Buffer.from("YTDLP-FALLBACK-AUDIO", "utf8"));
          return `${actualPath}\n`;
        },
      });

      // Warm cache
      await provider.getDirectStreamUrl("warm123");
      expect(ytdlpCalls).toBe(1);

      // Should download directly via fetch without spawning yt-dlp again
      const reusedPath = path.join(workDir, "reused", "audio");
      const reused = await provider.downloadLightweightAudio("warm123", reusedPath);
      expect(ytdlpCalls).toBe(1);
      expect(fetchCalls).toBe(1);
      expect(reused.mimeType).toBe("audio/webm");
      expect(reused.fileSizeBytes).toBe(Buffer.byteLength("DIRECT-REUSED-AUDIO"));
      expect(reused.filePath).toBe(path.resolve(`${reusedPath}.webm`));
      expect(await fsp.readFile(reused.filePath!, "utf8")).toBe("DIRECT-REUSED-AUDIO");

      // Re-warm cache, simulate expired 403 -> must delete cache and fall back to yt-dlp
      return403 = true;
      const fallbackPath = path.join(workDir, "fallback", "audio");
      const fallback = await provider.downloadLightweightAudio("warm123", fallbackPath);
      expect(ytdlpCalls).toBe(2);
      expect(fetchCalls).toBe(2);
      expect(fallback.mimeType).toBe("audio/mp4");
      expect(await fsp.readFile(fallback.filePath!, "utf8")).toBe("YTDLP-FALLBACK-AUDIO");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("probeStream() uses HEAD, retries once on 403, and falls back to Range bytes=0-0 on 405", async () => {
    const methods: string[] = [];
    const ranges: Array<string | undefined> = [];
    let extractCalls = 0;
    const originalFetch = globalThis.fetch;

    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      methods.push(method);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      ranges.push(headers.Range);

      if (url.includes("stale-head")) {
        return new Response(null, { status: 403 });
      }
      if (url.includes("no-head") && method === "HEAD") {
        return new Response(null, { status: 405 });
      }
      if (url.includes("no-head") && method === "GET") {
        return new Response("A", {
          status: 206,
          headers: {
            "content-type": "audio/webm",
            "content-range": "bytes 0-0/9876",
          },
        });
      }
      return new Response(null, {
        status: 200,
        headers: {
          "content-type": "audio/mp4",
          "content-length": "54321",
        },
      });
    }) as typeof fetch;

    try {
      const provider = new YouTubeMusicProvider({
        streamCacheTtlMs: 60_000,
        runYtDlp: async () => {
          extractCalls += 1;
          return JSON.stringify({
            url:
              extractCalls === 1
                ? "https://cdn.example.test/stale-head.m4a"
                : extractCalls === 2
                  ? "https://cdn.example.test/fresh-head.m4a"
                  : "https://cdn.example.test/no-head.webm",
            ext: extractCalls === 3 ? "webm" : "m4a",
          });
        },
      });

      const probed = await provider.probeStream("vid-head");
      expect(extractCalls).toBe(2);
      expect(methods).toEqual(["HEAD", "HEAD"]);
      expect(probed).toEqual({ contentType: "audio/mp4", contentLength: 54321 });

      methods.length = 0;
      ranges.length = 0;
      const probed405 = await provider.probeStream("vid-405");
      expect(methods).toEqual(["HEAD", "GET"]);
      expect(ranges).toEqual([undefined, "bytes=0-0"]);
      expect(probed405).toEqual({ contentType: "audio/webm", contentLength: 9876 });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("prepends cookies, player_client, PO Token, and proxy args only when configured", async () => {
    const capturedArgs: string[][] = [];
    const provider = new YouTubeMusicProvider({
      cookiesFile: "/secrets/cookies.txt",
      playerClients: "mweb,tv_embedded",
      potProviderUrl: "http://pot-provider:4416",
      proxyUrl: "http://127.0.0.1:25345",
      runYtDlp: async (args) => {
        capturedArgs.push(args);
        return JSON.stringify({
          id: "vid1",
          title: "Song",
          channel: "Artist",
          duration: 180,
        });
      },
    });

    await provider.resolveUrl("https://www.youtube.com/watch?v=vid1");
    expect(capturedArgs[0]?.slice(0, 10)).toEqual([
      "--cookies",
      "/secrets/cookies.txt",
      "--extractor-args",
      "youtubetab:skip=authcheck",
      "--extractor-args",
      "youtube:player_client=mweb,tv_embedded",
      "--extractor-args",
      "youtubepot-bgutilhttp:base_url=http://pot-provider:4416",
      "--proxy",
      "http://127.0.0.1:25345",
    ]);
  });

  it("resolveCookiesFilePath() prefers explicit file, decodes base64 cookies, and returns undefined when unset", async () => {
    const workDir = await fsp.mkdtemp(path.join(os.tmpdir(), "musound-cookies-test-"));
    tempDirs.push(workDir);
    const targetFile = path.join(workDir, "cookies.txt");
    const sampleCookies = "# Netscape HTTP Cookie File\n.youtube.com\tTRUE\t/\tTRUE\t0\tSAPISID\tabc\n";
    const encoded = Buffer.from(sampleCookies, "utf8").toString("base64");

    expect(
      resolveCookiesFilePath(
        { YTDLP_COOKIES_FILE: "/explicit/cookies.txt", YTDLP_COOKIES_BASE64: encoded },
        targetFile
      )
    ).toBe("/explicit/cookies.txt");

    const decodedPath = resolveCookiesFilePath(
      { YTDLP_COOKIES_FILE: undefined, YTDLP_COOKIES_BASE64: encoded },
      targetFile
    );
    expect(decodedPath).toBe(targetFile);
    expect(await fsp.readFile(targetFile, "utf8")).toBe(sampleCookies);

    expect(
      resolveCookiesFilePath(
        { YTDLP_COOKIES_FILE: undefined, YTDLP_COOKIES_BASE64: undefined },
        targetFile
      )
    ).toBeUndefined();
  });

  it("isAppleWebKitAudioClient() detects all iOS browsers and macOS Safari without matching Chrome/Firefox/Android", () => {
    expect(
      isAppleWebKitAudioClient(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1"
      )
    ).toBe(true);
    expect(
      isAppleWebKitAudioClient(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.0.0 Mobile/15E148 Safari/604.1"
      )
    ).toBe(true);
    expect(
      isAppleWebKitAudioClient(
        "Mozilla/5.0 (iPad; CPU OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1"
      )
    ).toBe(true);
    expect(
      isAppleWebKitAudioClient(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15"
      )
    ).toBe(true);

    expect(
      isAppleWebKitAudioClient(
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
      )
    ).toBe(false);
    expect(
      isAppleWebKitAudioClient(
        "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"
      )
    ).toBe(false);
    expect(
      isAppleWebKitAudioClient(
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0"
      )
    ).toBe(false);
    expect(isAppleWebKitAudioClient("node-superagent/8.1.2")).toBe(false);
    expect(isAppleWebKitAudioClient(undefined)).toBe(false);
  });

  it("uses tightened DIRECT_AUDIO_FORMAT_SELECTOR excluding DRC and ultra-low bitrates", async () => {
    const capturedArgs: string[][] = [];
    const provider = new YouTubeMusicProvider({
      runYtDlp: async (args) => {
        capturedArgs.push(args);
        return JSON.stringify({
          url: "https://cdn.example.test/hq.m4a",
          ext: "m4a",
          format_id: "140",
          abr: 129.4,
          acodec: "mp4a.40.2",
          protocol: "https",
        });
      },
    });

    const info = await provider.getDirectStreamUrl("hq-track");
    const fmtIdx = capturedArgs[0]!.indexOf("-f");
    expect(capturedArgs[0]![fmtIdx + 1]).toBe(DIRECT_AUDIO_FORMAT_SELECTOR);
    expect(DIRECT_AUDIO_FORMAT_SELECTOR).toContain("format_id!*=drc");
    expect(DIRECT_AUDIO_FORMAT_SELECTOR).toContain("abr>=96");
    expect(DIRECT_AUDIO_FORMAT_SELECTOR).toContain("protocol=https");
    expect(info.formatId).toBe("140");
    expect(info.abr).toBe(129.4);
    expect(info.acodec).toBe("mp4a.40.2");
    expect(info.protocol).toBe("https");
  });

  it("prepares Apple-safe faststart M4A for Safari/iOS, serves exact byte ranges, deduplicates, and reuses for cache download", async () => {
    const workDir = await fsp.mkdtemp(path.join(os.tmpdir(), "musound-ios-stream-test-"));
    tempDirs.push(workDir);

    const ffmpegCalls: string[][] = [];
    let ytdlpCalls = 0;
    let fetchCalls = 0;
    const originalFetch = globalThis.fetch;

    globalThis.fetch = (async (input: string | URL | Request) => {
      fetchCalls += 1;
      const url = String(input);
      if (url.includes("opus.webm")) {
        return new Response("OPUS-RAW-BYTES", {
          status: 200,
          headers: { "content-type": "audio/webm" },
        });
      }
      return new Response("M4A-RAW-BYTES", {
        status: 200,
        headers: { "content-type": "audio/mp4" },
      });
    }) as typeof fetch;

    try {
      const provider = new YouTubeMusicProvider({
        iosStreamCacheDir: workDir,
        streamCacheTtlMs: 60_000,
        runYtDlp: async (args) => {
          ytdlpCalls += 1;
          const target = args[args.length - 1] ?? "";
          if (target.includes("webm-ios")) {
            return JSON.stringify({
              url: "https://cdn.example.test/opus.webm",
              ext: "webm",
            });
          }
          return JSON.stringify({
            url: "https://cdn.example.test/raw.m4a",
            ext: "m4a",
          });
        },
        runFfmpeg: async (args) => {
          ffmpegCalls.push(args);
          const outPath = args[args.length - 1]!;
          const tag = args.includes("aac") ? "TRANSCODED-AAC-192K" : "FASTSTART-COPY-M4A";
          await fsp.writeFile(outPath, Buffer.from(tag, "utf8"));
        },
      });

      // Concurrent iOS requests (e.g. Range bytes=0-1 and full request) only download & remux ONCE
      const [probe, full] = await Promise.all([
        provider.openStreamProxy("m4a-ios", "bytes=0-1", { preferAppleSafeM4a: true }),
        provider.openStreamProxy("m4a-ios", undefined, { preferAppleSafeM4a: true }),
      ]);
      expect(ytdlpCalls).toBe(1);
      expect(fetchCalls).toBe(1);
      expect(ffmpegCalls).toHaveLength(1);
      expect(ffmpegCalls[0]).toContain("-c:a");
      expect(ffmpegCalls[0]).toContain("copy");
      expect(ffmpegCalls[0]).toContain("+faststart");

      const expectedBytes = Buffer.from("FASTSTART-COPY-M4A", "utf8");
      expect(probe.statusCode).toBe(206);
      expect(probe.contentType).toBe("audio/mp4");
      expect(probe.contentRange).toBe(`bytes 0-1/${expectedBytes.length}`);
      expect(probe.contentLength).toBe(2);
      const probeChunks: Buffer[] = [];
      for await (const chunk of probe.stream) {
        probeChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      expect(Buffer.concat(probeChunks).toString("utf8")).toBe("FA");

      const fullChunks: Buffer[] = [];
      for await (const chunk of full.stream) {
        fullChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      expect(Buffer.concat(fullChunks).toString("utf8")).toBe("FASTSTART-COPY-M4A");

      // Invalid range returns 416 without touching upstream
      const bad = await provider.openStreamProxy("m4a-ios", "bytes=99999-", {
        preferAppleSafeM4a: true,
      });
      expect(bad.statusCode).toBe(416);
      expect(bad.contentRange).toBe(`bytes */${expectedBytes.length}`);
      expect(ytdlpCalls).toBe(1);
      expect(fetchCalls).toBe(1);

      // downloadLightweightAudio reuses prepared M4A with 0 extra downloads
      const cacheTarget = path.join(workDir, "cached", "audio");
      const cachedResult = await provider.downloadLightweightAudio("m4a-ios", cacheTarget);
      expect(ytdlpCalls).toBe(1);
      expect(fetchCalls).toBe(1);
      expect(cachedResult.mimeType).toBe("audio/mp4");
      expect(cachedResult.fileSizeBytes).toBe(expectedBytes.length);
      expect(await fsp.readFile(cachedResult.filePath!, "utf8")).toBe("FASTSTART-COPY-M4A");

      // WebM/Opus fallback transcodes cleanly to AAC 192k + faststart for iOS Safari
      const webmStream = await provider.openStreamProxy("webm-ios", undefined, {
        preferAppleSafeM4a: true,
      });
      expect(ffmpegCalls).toHaveLength(2);
      expect(ffmpegCalls[1]).toContain("aac");
      expect(ffmpegCalls[1]).toContain("192k");
      expect(ffmpegCalls[1]).toContain("+faststart");
      expect(webmStream.contentType).toBe("audio/mp4");
      const webmChunks: Buffer[] = [];
      for await (const chunk of webmStream.stream) {
        webmChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      expect(Buffer.concat(webmChunks).toString("utf8")).toBe("TRANSCODED-AAC-192K");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("downloads direct URL using bounded Range requests, reassembles multi-chunk 206 responses, and rejects truncated downloads", async () => {
    const workDir = await fsp.mkdtemp(path.join(os.tmpdir(), "musound-range-dl-test-"));
    tempDirs.push(workDir);

    const seenRanges: Array<string | null> = [];
    let reassembledPayload = "";
    let ytdlpCalls = 0;
    const originalFetch = globalThis.fetch;

    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      const range = headers.get("range");
      seenRanges.push(range);

      if (url.includes("truncated.m4a")) {
        if (range === "bytes=0-10") {
          return new Response("PART", {
            status: 206,
            headers: {
              "content-type": "audio/mp4",
              "content-range": "bytes 0-3/11",
            },
          });
        }
        return new Response("unexpected", { status: 416 });
      }

      if (range === "bytes=0-10" || range?.startsWith("bytes=0-")) {
        return new Response("HELLO-", {
          status: 206,
          headers: {
            "content-type": "audio/mp4",
            "content-range": "bytes 0-5/11",
          },
        });
      }
      if (range === "bytes=6-10") {
        return new Response("WORLD", {
          status: 206,
          headers: {
            "content-type": "audio/mp4",
            "content-range": "bytes 6-10/11",
          },
        });
      }
      return new Response("unexpected", { status: 416 });
    }) as typeof fetch;

    try {
      const provider = new YouTubeMusicProvider({
        iosStreamCacheDir: workDir,
        streamCacheTtlMs: 60_000,
        runYtDlp: async (args) => {
          ytdlpCalls += 1;
          const target = args[args.length - 1] ?? "";
          if (args.includes("after_move:filepath")) {
            const outIdx = args.indexOf("-o");
            const actualPath = args[outIdx + 1]!.replace("%(ext)s", "m4a");
            await fsp.mkdir(path.dirname(actualPath), { recursive: true });
            await fsp.writeFile(actualPath, Buffer.from("YTDLP-FALLBACK", "utf8"));
            return `${actualPath}\n`;
          }
          if (target.includes("trunc-id")) {
            return JSON.stringify({
              url: "https://cdn.example.test/truncated.m4a",
              ext: "m4a",
              filesize: 11,
            });
          }
          return JSON.stringify({
            url: "https://cdn.example.test/chunked.m4a",
            ext: "m4a",
            filesize: 11,
          });
        },
        runFfmpeg: async (args) => {
          const inIdx = args.indexOf("-i");
          const inPath = args[inIdx + 1]!;
          const outPath = args[args.length - 1]!;
          reassembledPayload = await fsp.readFile(inPath, "utf8");
          await fsp.writeFile(outPath, Buffer.from(`OUT:${reassembledPayload}`, "utf8"));
        },
      });

      const streamResult = await provider.openStreamProxy("chunk-id", undefined, {
        preferAppleSafeM4a: true,
      });
      expect(seenRanges).toEqual(["bytes=0-10", "bytes=6-10"]);
      expect(reassembledPayload).toBe("HELLO-WORLD");
      const chunks: Buffer[] = [];
      for await (const chunk of streamResult.stream) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      expect(Buffer.concat(chunks).toString("utf8")).toBe("OUT:HELLO-WORLD");

      // Truncated 206 download (4 < 11 bytes) must be rejected and fall back to yt-dlp
      const truncResult = await provider.openStreamProxy("trunc-id", undefined, {
        preferAppleSafeM4a: true,
      });
      expect(ytdlpCalls).toBe(3); // 1 chunk-id extract + 1 trunc-id extract + 1 trunc-id yt-dlp fallback
      expect(reassembledPayload).toBe("YTDLP-FALLBACK");
      const truncChunks: Buffer[] = [];
      for await (const chunk of truncResult.stream) {
        truncChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      expect(Buffer.concat(truncChunks).toString("utf8")).toBe("OUT:YTDLP-FALLBACK");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("prefers fastDirectStreamResolver without calling yt-dlp, falls back cleanly, and skips fast resolver after upstream 403", async () => {
    let ytdlpCalls = 0;
    let fastCalls = 0;
    const originalFetch = globalThis.fetch;

    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("fast-blocked")) {
        return new Response("Forbidden", { status: 403 });
      }
      return new Response("AUDIO-OK", {
        status: 200,
        headers: { "content-type": "audio/mp4", "content-length": "8" },
      });
    }) as typeof fetch;

    try {
      const provider = new YouTubeMusicProvider({
        fastDirectStreamResolver: async (sourceId) => {
          fastCalls += 1;
          if (sourceId === "fast-hit") {
            return {
              url: "https://cdn.example.test/fast-hit.m4a",
              contentType: "audio/mp4",
              httpHeaders: {},
              formatId: "140",
            };
          }
          if (sourceId === "fast-throw") {
            throw new Error("boom");
          }
          if (sourceId === "fast-403") {
            return {
              url: "https://cdn.example.test/fast-blocked.m4a",
              contentType: "audio/mp4",
              httpHeaders: {},
              formatId: "140",
            };
          }
          return null;
        },
        runYtDlp: async (args) => {
          ytdlpCalls += 1;
          expect(args).toContain("--no-check-formats");
          return JSON.stringify({
            url: `https://cdn.example.test/ytdlp-${ytdlpCalls}.m4a`,
            ext: "m4a",
          });
        },
      });

      const hit = await provider.getDirectStreamUrl("fast-hit");
      expect(hit.url).toBe("https://cdn.example.test/fast-hit.m4a");
      expect(ytdlpCalls).toBe(0);

      const miss = await provider.getDirectStreamUrl("fast-miss");
      expect(miss.url).toBe("https://cdn.example.test/ytdlp-1.m4a");
      expect(ytdlpCalls).toBe(1);

      const threw = await provider.getDirectStreamUrl("fast-throw");
      expect(threw.url).toBe("https://cdn.example.test/ytdlp-2.m4a");
      expect(ytdlpCalls).toBe(2);

      // Fast URL returns 403 -> retries immediately via yt-dlp (skipFastResolver)
      const beforeFastCalls = fastCalls;
      const proxyResult = await provider.openStreamProxy("fast-403");
      expect(fastCalls).toBe(beforeFastCalls + 1);
      expect(ytdlpCalls).toBe(3);
      expect(proxyResult.contentType).toBe("audio/mp4");
      proxyResult.cleanup?.();
      proxyResult.stream.destroy();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("retries the same sefc=1 URL after waiting on early 403 without re-running yt-dlp", async () => {
    let ytdlpCalls = 0;
    let fetchCalls = 0;
    const seenRanges: Array<string | undefined> = [];
    const originalFetch = globalThis.fetch;

    globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
      fetchCalls += 1;
      const headers = (init?.headers ?? {}) as Record<string, string>;
      seenRanges.push(headers.Range);
      if (fetchCalls === 1) {
        return new Response("Forbidden", { status: 403 });
      }
      return new Response("SEFC-READY", {
        status: 206,
        headers: {
          "content-type": "audio/mp4",
          "content-range": "bytes 0-9/10",
          "content-length": "10",
        },
      });
    }) as typeof fetch;

    try {
      const provider = new YouTubeMusicProvider({
        sefcInitialDelayMs: 10,
        sefcRetryDelayMs: 15,
        sefcMaxElapsedMs: 2_000,
        runYtDlp: async () => {
          ytdlpCalls += 1;
          return JSON.stringify({
            url: "https://cdn.example.test/videoplayback?sefc=1&c=TVHTML5",
            ext: "m4a",
            filesize: 10,
            downloader_options: { http_chunk_size: 10_485_760 },
          });
        },
      });

      const streamResult = await provider.openStreamProxy("sefc-track");
      expect(ytdlpCalls).toBe(1);
      expect(fetchCalls).toBe(2);
      expect(seenRanges).toEqual(["bytes=0-9", "bytes=0-9"]);
      expect(streamResult.statusCode).toBe(200);
      expect(streamResult.contentLength).toBe(10);
      expect(streamResult.contentRange).toBeUndefined();
      const chunks: Buffer[] = [];
      for await (const chunk of streamResult.stream) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      expect(Buffer.concat(chunks).toString("utf8")).toBe("SEFC-READY");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("bounds upstream Range requests to httpChunkSize and stitches multi-chunk 206 responses", async () => {
    const chunkSize = 256 * 1024;
    const totalSize = chunkSize + 5;
    const payload = Buffer.alloc(totalSize, 0x61);
    payload.fill(0x62, chunkSize);
    const seenRanges: Array<string | undefined> = [];
    const originalFetch = globalThis.fetch;

    globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      const range = headers.Range;
      seenRanges.push(range);
      const match = /^bytes=(\d+)-(\d+)$/.exec(range ?? "");
      if (!match) {
        return new Response("Missing Range", { status: 403 });
      }
      const start = Number(match[1]);
      const end = Math.min(totalSize - 1, Number(match[2]));
      const slice = payload.subarray(start, end + 1);
      return new Response(slice, {
        status: 206,
        headers: {
          "content-type": "audio/mp4",
          "content-range": `bytes ${start}-${end}/${totalSize}`,
          "content-length": String(slice.length),
          "accept-ranges": "bytes",
        },
      });
    }) as typeof fetch;

    try {
      const provider = new YouTubeMusicProvider({
        runYtDlp: async () =>
          JSON.stringify({
            url: "https://cdn.example.test/large.m4a",
            ext: "m4a",
            filesize: totalSize,
            downloader_options: { http_chunk_size: chunkSize },
          }),
      });

      // Desktop no-Range request -> returns 200 with full Content-Length and stitched bytes
      const fullRes = await provider.openStreamProxy("large-track");
      expect(fullRes.statusCode).toBe(200);
      expect(fullRes.contentLength).toBe(totalSize);
      expect(fullRes.contentRange).toBeUndefined();
      const fullChunks: Buffer[] = [];
      for await (const chunk of fullRes.stream) {
        fullChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      expect(Buffer.concat(fullChunks).equals(payload)).toBe(true);
      expect(seenRanges).toEqual([
        `bytes=0-${chunkSize - 1}`,
        `bytes=${chunkSize}-${totalSize - 1}`,
      ]);

      // Web open-ended Range: bytes=0- -> returns 206 with full Content-Range and stitched bytes
      seenRanges.length = 0;
      const rangeRes = await provider.openStreamProxy("large-track", "bytes=0-");
      expect(rangeRes.statusCode).toBe(206);
      expect(rangeRes.contentLength).toBe(totalSize);
      expect(rangeRes.contentRange).toBe(`bytes 0-${totalSize - 1}/${totalSize}`);
      const rangeChunks: Buffer[] = [];
      for await (const chunk of rangeRes.stream) {
        rangeChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      expect(Buffer.concat(rangeChunks).equals(payload)).toBe(true);
      expect(seenRanges).toEqual([
        `bytes=0-${chunkSize - 1}`,
        `bytes=${chunkSize}-${totalSize - 1}`,
      ]);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("never loops back into fastStream after a fastStream 403 and applies cooldown to subsequent tracks", async () => {
    let fastCalls = 0;
    let ytdlpCalls = 0;
    const originalFetch = globalThis.fetch;

    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("fast-bad") || url.includes("ytdlp-1")) {
        return new Response("Forbidden", { status: 403 });
      }
      return new Response("OK", {
        status: 200,
        headers: { "content-type": "audio/mp4", "content-length": "2" },
      });
    }) as typeof fetch;

    try {
      const provider = new YouTubeMusicProvider({
        fastStreamCooldownMs: 60_000,
        fastDirectStreamResolver: async (sourceId) => {
          fastCalls += 1;
          return {
            url: `https://cdn.example.test/fast-bad-${sourceId}.m4a`,
            contentType: "audio/mp4",
            httpHeaders: {},
            formatId: "140",
          };
        },
        runYtDlp: async () => {
          ytdlpCalls += 1;
          return JSON.stringify({
            url: `https://cdn.example.test/ytdlp-${ytdlpCalls}.m4a`,
            ext: "m4a",
          });
        },
      });

      // Attempt 1: fast-bad -> 403 (triggers cooldown + forceSkipFast)
      // Attempt 2: ytdlp-1 -> 403 (must NOT go back to fastStream!)
      // Attempt 3: ytdlp-2 -> 200
      const res1 = await provider.openStreamProxy("track-a");
      expect(fastCalls).toBe(1);
      expect(ytdlpCalls).toBe(2);
      res1.cleanup?.();
      res1.stream.destroy();

      // Next track during cooldown skips fastStream immediately
      const res2 = await provider.openStreamProxy("track-b");
      expect(fastCalls).toBe(1);
      expect(ytdlpCalls).toBe(3);
      res2.cleanup?.();
      res2.stream.destroy();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("retries yt-dlp once without cookies on auth/availability errors (including curly apostrophe) and preserves proxy args", async () => {
    const calls: string[][] = [];
    const provider = new YouTubeMusicProvider({
      cookiesFile: "/secrets/cookies.txt",
      potProviderUrl: "http://127.0.0.1:4416",
      proxyUrl: "http://user:supersecret@127.0.0.1:25345",
      runYtDlp: async (args) => {
        calls.push(args);
        if (calls.length === 1) {
          throw Object.assign(new Error("exit 1"), {
            stderr: "ERROR: [youtube] vid1: This content isn\u2019t available.",
          });
        }
        return JSON.stringify({ id: "vid1", title: "Recovered", channel: "Artist", duration: 120 });
      },
    });

    const candidate = await provider.resolveUrl("https://www.youtube.com/watch?v=vid1");
    expect(candidate.title).toBe("Recovered");
    expect(calls).toHaveLength(2);
    expect(calls[0]).toContain("--cookies");
    expect(calls[1]).not.toContain("--cookies");
    expect(calls[1]).not.toContain("youtubetab:skip=authcheck");
    expect(calls[1]).toContain("youtubepot-bgutilhttp:base_url=http://127.0.0.1:4416");
    expect(calls[1]).toContain("--proxy");
    expect(calls[1]).toContain("http://user:supersecret@127.0.0.1:25345");

    // Sign in to confirm also triggers retry; unrelated errors do not; secrets are redacted.
    const errCalls: string[][] = [];
    const redactingProvider = new YouTubeMusicProvider({
      cookiesFile: "/secrets/cookies.txt",
      proxyUrl: "http://user:supersecret@127.0.0.1:25345",
      runYtDlp: async (args) => {
        errCalls.push(args);
        if (errCalls.length === 1) {
          throw Object.assign(new Error("exit 1"), {
            stderr: "ERROR: [youtube] vid2: Sign in to confirm you're not a bot via http://user:supersecret@127.0.0.1:25345",
          });
        }
        throw Object.assign(new Error("exit 1"), {
          stderr: "ERROR: proxy http://user:supersecret@127.0.0.1:25345 unreachable",
        });
      },
    });
    await expect(redactingProvider.resolveUrl("https://www.youtube.com/watch?v=vid2")).rejects.toThrow(
      /http:\/\/\*\*\*@127\.0\.0\.1:25345\//
    );
    await expect(redactingProvider.resolveUrl("https://www.youtube.com/watch?v=vid2")).rejects.not.toThrow(
      /supersecret/
    );
    expect(errCalls).toHaveLength(3); // first call retried once (2), second call unrelated error (1)

    // Without cookies configured, never retries.
    const noCookieCalls: string[][] = [];
    const noCookieProvider = new YouTubeMusicProvider({
      runYtDlp: async (args) => {
        noCookieCalls.push(args);
        throw Object.assign(new Error("exit 1"), {
          stderr: "ERROR: [youtube] vid3: This content isn't available.",
        });
      },
    });
    await expect(noCookieProvider.resolveUrl("https://www.youtube.com/watch?v=vid3")).rejects.toThrow();
    expect(noCookieCalls).toHaveLength(1);
  });

  it("routes probeStream, openStreamProxy, and downloadLightweightAudio upstream requests through fetchImpl", async () => {
    const workDir = await fsp.mkdtemp(path.join(os.tmpdir(), "musound-fetch-impl-"));
    tempDirs.push(workDir);
    const fetchedUrls: string[] = [];
    const fetchImpl = (async (input: RequestInfo | URL) => {
      fetchedUrls.push(String(input));
      return new Response("abcd", {
        status: 200,
        headers: { "content-type": "audio/mp4", "content-length": "4" },
      });
    }) as typeof fetch;

    const provider = new YouTubeMusicProvider({
      fetchImpl,
      runYtDlp: async () =>
        JSON.stringify({
          url: "https://cdn.example.test/proxied.m4a",
          ext: "m4a",
          filesize: 4,
        }),
    });

    const probe = await provider.probeStream("proxied-id");
    expect(probe).toEqual({ contentType: "audio/mp4", contentLength: 4 });

    const proxyRes = await provider.openStreamProxy("proxied-id");
    proxyRes.cleanup?.();
    proxyRes.stream.destroy();

    const dl = await provider.downloadLightweightAudio(
      "proxied-id",
      path.join(workDir, "out.m4a")
    );
    expect(dl.fileSizeBytes).toBe(4);
    expect(fetchedUrls).toEqual([
      "https://cdn.example.test/proxied.m4a",
      "https://cdn.example.test/proxied.m4a",
      "https://cdn.example.test/proxied.m4a",
    ]);
  });

  it("caches unavailable stream errors when unavailableStreamCacheTtlMs > 0 to avoid duplicate fastStream/yt-dlp calls", async () => {
    let fastCalls = 0;
    let ytdlpCalls = 0;
    const provider = new YouTubeMusicProvider({
      unavailableStreamCacheTtlMs: 60_000,
      fastDirectStreamResolver: async () => {
        fastCalls += 1;
        return null;
      },
      runYtDlp: async () => {
        ytdlpCalls += 1;
        throw Object.assign(new Error("exit 1"), {
          stderr: "ERROR: [youtube] bad-id: This content isn't available.",
        });
      },
    });

    await expect(provider.getDirectStreamUrl("bad-id")).rejects.toThrow(StreamUnavailableError);
    await expect(provider.getDirectStreamUrl("bad-id")).rejects.toThrow(StreamUnavailableError);
    await expect(provider.probeStream("bad-id")).rejects.toThrow(StreamUnavailableError);
    expect(fastCalls).toBe(1);
    expect(ytdlpCalls).toBe(1);
  });

  it("streams RapidAPI audio with 206 Range support for iPhone Safari and reuses temp file for B2 cache download with 0 extra calls", async () => {
    const workDir = await fsp.mkdtemp(path.join(os.tmpdir(), "musound-rapidapi-test-"));
    tempDirs.push(workDir);
    const mp3Payload = Buffer.alloc(4096, 0xaa);
    mp3Payload[0] = 0x49;
    mp3Payload[1] = 0x44;
    mp3Payload[2] = 0x33;
    mp3Payload[3] = 0x03;

    let apiCalls = 0;
    let downloadCalls = 0;
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/ajax/download.php")) {
        apiCalls += 1;
        return new Response(
          JSON.stringify({
            success: true,
            format: "mp3",
            progress_url: "https://p.savenow.to/api/progress?id=r1",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("progress?id=r1")) {
        return new Response(
          JSON.stringify({
            success: 1,
            progress: 1000,
            format: "mp3",
            download_url: "https://erin89.savenow.to/api/v2/download/r1",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      downloadCalls += 1;
      return new Response(mp3Payload, {
        status: 200,
        headers: { "Content-Type": "audio/mpeg" },
      });
    }) as typeof fetch;

    const provider = new YouTubeMusicProvider({
      youtubeServerStreamEnabled: false,
      rapidApiCacheDir: workDir,
      rapidApiConfig: {
        apiKey: "unit-test-key",
        host: "youtube-info-download-api.p.rapidapi.com",
        format: "mp3",
        fetchImpl,
        pollIntervalMs: 5,
        maxWaitMs: 1_000,
      },
    });

    const streamRes = await provider.openStreamProxy("vid-rapid", "bytes=0-1023");
    expect(streamRes.statusCode).toBe(206);
    expect(streamRes.contentType).toBe("audio/mpeg");
    expect(streamRes.contentRange).toBe("bytes 0-1023/4096");
    expect(streamRes.acceptRanges).toBe("bytes");
    expect(streamRes.contentLength).toBe(1024);
    const chunks: Buffer[] = [];
    for await (const c of streamRes.stream) {
      chunks.push(Buffer.from(c));
    }
    expect(Buffer.concat(chunks).length).toBe(1024);
    streamRes.cleanup?.();

    const probe = await provider.probeStream("vid-rapid");
    expect(probe).toEqual({ contentType: "audio/mpeg", contentLength: 4096 });

    const cached = await provider.downloadLightweightAudio(
      "vid-rapid",
      path.join(workDir, "b2-out.mp3")
    );
    expect(cached.mimeType).toBe("audio/mpeg");
    expect(cached.fileSizeBytes).toBe(4096);
    expect(apiCalls).toBe(1);
    expect(downloadCalls).toBe(1);
  });
});
