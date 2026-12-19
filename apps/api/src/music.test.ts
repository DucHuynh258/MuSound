import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { YouTubeMusicProvider } from "./services/music.js";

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
});
