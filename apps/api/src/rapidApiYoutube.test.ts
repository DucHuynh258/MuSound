import { describe, expect, it, vi } from "vitest";
import {
  isSafeExternalHttpsUrl,
  isValidDownloadedAudioBuffer,
  resolveRapidApiYoutubeAudio,
} from "./services/rapidApiYoutube.js";

describe("rapidApiYoutube helpers", () => {
  it("isSafeExternalHttpsUrl accepts external HTTPS URLs and blocks HTTP or local/private hosts", () => {
    expect(isSafeExternalHttpsUrl("https://p.savenow.to/api/progress?id=abc")).toBe(true);
    expect(isSafeExternalHttpsUrl("https://erin89.savenow.to/api/v2/download/xyz")).toBe(true);

    expect(isSafeExternalHttpsUrl("http://p.savenow.to/file.mp3")).toBe(false);
    expect(isSafeExternalHttpsUrl("https://localhost/file.mp3")).toBe(false);
    expect(isSafeExternalHttpsUrl("https://127.0.0.1:8080/file.mp3")).toBe(false);
    expect(isSafeExternalHttpsUrl("https://169.254.169.254/latest/meta-data")).toBe(false);
    expect(isSafeExternalHttpsUrl("https://10.0.0.1/file.mp3")).toBe(false);
    expect(isSafeExternalHttpsUrl("https://192.168.1.5/file.mp3")).toBe(false);
    expect(isSafeExternalHttpsUrl("https://172.16.0.1/file.mp3")).toBe(false);
    expect(isSafeExternalHttpsUrl("https://[::1]/file.mp3")).toBe(false);
    expect(isSafeExternalHttpsUrl("https://0.0.0.0/file.mp3")).toBe(false);
    expect(isSafeExternalHttpsUrl("not-a-url")).toBe(false);
  });

  it("isValidDownloadedAudioBuffer validates MP3 and M4A magic bytes and rejects HTML", () => {
    expect(isValidDownloadedAudioBuffer(Buffer.from([0x49, 0x44, 0x33, 0x03]), "audio/mpeg")).toBe(
      true
    );
    expect(isValidDownloadedAudioBuffer(Buffer.from([0xff, 0xfb, 0x90, 0x64]), "audio/mpeg")).toBe(
      true
    );
    expect(isValidDownloadedAudioBuffer(Buffer.from("<!DOCTYPE html>"), "audio/mpeg")).toBe(false);

    const mp4 = Buffer.alloc(16);
    mp4.write("ftypM4A ", 4, "ascii");
    expect(isValidDownloadedAudioBuffer(mp4, "audio/mp4")).toBe(true);
    expect(isValidDownloadedAudioBuffer(Buffer.from("<!DOCTYPE html>"), "audio/mp4")).toBe(false);
  });

  it("resolveRapidApiYoutubeAudio polls progress_url without leaking RapidAPI headers and handles 429 cleanly", async () => {
    const fakeKey = "test-rapidapi-key-never-leak";
    const calls: Array<{ url: string; headers?: HeadersInit }> = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, headers: init?.headers });
      if (url.includes("/ajax/download.php")) {
        return new Response(
          JSON.stringify({
            success: true,
            format: "mp3",
            progress_url: "https://p.savenow.to/api/progress?id=job1",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      const pollCount = calls.filter((c) => c.url.includes("progress?id=job1")).length;
      if (pollCount === 1) {
        return new Response(JSON.stringify({ success: 0, progress: 500, text: "Downloading" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(
        JSON.stringify({
          success: 1,
          progress: 1000,
          format: "mp3",
          download_url: "https://erin89.savenow.to/api/v2/download/abc",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as unknown as typeof fetch;

    const result = await resolveRapidApiYoutubeAudio("wPPpPuj0a3I", {
      apiKey: fakeKey,
      host: "youtube-info-download-api.p.rapidapi.com",
      format: "mp3",
      fetchImpl: fetchMock,
      pollIntervalMs: 10,
      maxWaitMs: 2_000,
    });

    expect(result).toEqual({
      url: "https://erin89.savenow.to/api/v2/download/abc",
      mimeType: "audio/mpeg",
    });
    expect(calls).toHaveLength(3);
    expect(calls[0]?.url).toContain("youtube-info-download-api.p.rapidapi.com/ajax/download.php");
    expect(calls[0]?.headers).toEqual({
      "x-rapidapi-host": "youtube-info-download-api.p.rapidapi.com",
      "x-rapidapi-key": fakeKey,
    });
    expect(calls[1]?.headers).toBeUndefined();
    expect(calls[2]?.headers).toBeUndefined();

    const rateLimitedFetch = vi.fn(
      async () => new Response("Too many requests", { status: 429 })
    ) as unknown as typeof fetch;
    await expect(
      resolveRapidApiYoutubeAudio("wPPpPuj0a3I", {
        apiKey: fakeKey,
        fetchImpl: rateLimitedFetch,
      })
    ).rejects.toThrow(/429/);
    await expect(
      resolveRapidApiYoutubeAudio("wPPpPuj0a3I", {
        apiKey: fakeKey,
        fetchImpl: rateLimitedFetch,
      })
    ).rejects.not.toThrow(new RegExp(fakeKey));
  });

  it("resolveRapidApiYoutubeAudio fails over to youtube-mp36 on primary 429 and retries processing status up to 3 attempts", async () => {
    const fakeKey = "test-rapidapi-fallback-key";
    const calls: Array<{ url: string; headers?: HeadersInit }> = [];
    let mp36Count = 0;

    const failoverFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, headers: init?.headers });
      if (url.includes("youtube-info-download-api.p.rapidapi.com")) {
        return new Response(`rate limit ${fakeKey}`, { status: 429 });
      }
      if (url.includes("youtube-mp36.p.rapidapi.com/dl?id=wPPpPuj0a3I")) {
        mp36Count += 1;
        if (mp36Count === 1) {
          return new Response(JSON.stringify({ status: "processing", msg: "in queue" }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response(
          JSON.stringify({
            status: "ok",
            msg: "success",
            link: "https://omicron.123tokyo.xyz/get.php/1/d8/wPPpPuj0a3I.mp3?h=abc",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as unknown as typeof fetch;

    const result = await resolveRapidApiYoutubeAudio("wPPpPuj0a3I", {
      apiKey: fakeKey,
      host: "youtube-info-download-api.p.rapidapi.com",
      fallbackHost: "youtube-mp36.p.rapidapi.com",
      fetchImpl: failoverFetch,
      pollIntervalMs: 5,
      maxWaitMs: 2_000,
    });

    expect(result).toEqual({
      url: "https://omicron.123tokyo.xyz/get.php/1/d8/wPPpPuj0a3I.mp3?h=abc",
      mimeType: "audio/mpeg",
    });
    expect(calls).toHaveLength(3);
    expect(calls[1]?.headers).toEqual({
      "x-rapidapi-host": "youtube-mp36.p.rapidapi.com",
      "x-rapidapi-key": fakeKey,
    });
    expect(calls[2]?.headers).toEqual({
      "x-rapidapi-host": "youtube-mp36.p.rapidapi.com",
      "x-rapidapi-key": fakeKey,
    });

    let stuckCalls = 0;
    const stuckFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("youtube-info-download-api.p.rapidapi.com")) {
        return new Response(`quota ${fakeKey}`, { status: 429 });
      }
      stuckCalls += 1;
      return new Response(JSON.stringify({ status: "processing", msg: `wait ${fakeKey}` }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as unknown as typeof fetch;

    let thrownMessage = "";
    try {
      await resolveRapidApiYoutubeAudio("wPPpPuj0a3I", {
        apiKey: fakeKey,
        host: "youtube-info-download-api.p.rapidapi.com",
        fallbackHost: "youtube-mp36.p.rapidapi.com",
        fetchImpl: stuckFetch,
        pollIntervalMs: 5,
        maxWaitMs: 2_000,
      });
    } catch (error) {
      thrownMessage = error instanceof Error ? error.message : String(error);
    }
    expect(stuckCalls).toBe(3);
    expect(thrownMessage).toMatch(/429/);
    expect(thrownMessage).toMatch(/processing/i);
    expect(thrownMessage).not.toContain(fakeKey);
  });

  it("resolveRapidApiYoutubeAudio fails over across comma-separated hosts to youtube-mp3-2025 and sanitizes errors", async () => {
    const fakeKey = "test-rapidapi-2025-key";
    const calls: Array<{ url: string; headers?: HeadersInit }> = [];
    const expectedUrl =
      "https://youtube-mp3-2025.p.rapidapi.com/v1/social/youtube/audio?id=wPPpPuj0a3I&quality=128kbps&ext=m4a";
    const expectedDownload =
      "https://cdn-ytb-h2.zm.io.vn/download?video_id=wPPpPuj0a3I&ext=m4a&token=abc";

    const chainFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, headers: init?.headers });
      if (
        url.includes("youtube-info-download-api.p.rapidapi.com") ||
        url.includes("youtube-mp36.p.rapidapi.com")
      ) {
        return new Response("Too many requests", { status: 429 });
      }
      if (url === expectedUrl) {
        return new Response(
          JSON.stringify({ error: false, linkDownload: expectedDownload }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as unknown as typeof fetch;

    const result = await resolveRapidApiYoutubeAudio("wPPpPuj0a3I", {
      apiKey: fakeKey,
      host: "youtube-info-download-api.p.rapidapi.com",
      fallbackHost: "youtube-mp36.p.rapidapi.com, youtube-mp3-2025.p.rapidapi.com",
      fetchImpl: chainFetch,
    });

    expect(result).toEqual({
      url: expectedDownload,
      mimeType: "audio/mp4",
    });
    expect(calls).toHaveLength(3);
    expect(calls[2]?.headers).toEqual({
      "x-rapidapi-host": "youtube-mp3-2025.p.rapidapi.com",
      "x-rapidapi-key": fakeKey,
    });

    const errFetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({ error: true, message: `bad ${fakeKey}` }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as unknown as typeof fetch;

    let thrownMessage = "";
    try {
      await resolveRapidApiYoutubeAudio("wPPpPuj0a3I", {
        apiKey: fakeKey,
        host: "youtube-mp3-2025.p.rapidapi.com",
        fetchImpl: errFetch,
      });
    } catch (error) {
      thrownMessage = error instanceof Error ? error.message : String(error);
    }
    expect(thrownMessage).toMatch(/conversion failed/i);
    expect(thrownMessage).not.toContain(fakeKey);
  });
});
