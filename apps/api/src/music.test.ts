import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { StreamUnavailableError, YouTubeMusicProvider } from "./services/music.js";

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
});
