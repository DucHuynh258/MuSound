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
});
