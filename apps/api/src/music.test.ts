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
});
