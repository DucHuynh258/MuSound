import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  FAST_STREAM_USER_AGENTS,
  createFastInnerTubeStreamResolver,
  parseNetscapeCookiesToHeader,
  resolveBestInnerTubeAudioFormat,
  selectBestInnerTubeAudioFormat,
} from "./services/fastStream.js";

describe("fastStream helpers", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(tempDirs.map((dir) => fsp.rm(dir, { recursive: true, force: true })));
    tempDirs.length = 0;
  });

  it("parseNetscapeCookiesToHeader keeps valid YouTube/Google cookies, strips #HttpOnly_, and drops expired or unrelated domains", () => {
    const nowSec = 1_800_000_000;
    const raw = [
      "# Netscape HTTP Cookie File",
      "",
      `.youtube.com\tTRUE\t/\tTRUE\t${nowSec + 3600}\tSID\tabc123`,
      `#HttpOnly_.youtube.com\tTRUE\t/\tTRUE\t0\tHSID\thttpOnlyVal`,
      `.google.com\tTRUE\t/\tTRUE\t${nowSec + 100}\tSAPISID\tgoo456`,
      `.youtube.com\tTRUE\t/\tTRUE\t${nowSec - 10}\tEXPIRED\tdead`,
      `.example.com\tTRUE\t/\tTRUE\t${nowSec + 3600}\tOTHER\tignoreme`,
      `.youtube.com\tTRUE\t/\tTRUE\t${nowSec + 7200}\tSID\tnewer123`,
      "malformed-line",
    ].join("\n");

    const header = parseNetscapeCookiesToHeader(raw, nowSec);
    expect(header).toBe("SID=newer123; HSID=httpOnlyVal; SAPISID=goo456");

    expect(parseNetscapeCookiesToHeader("# only comments\n", nowSec)).toBeUndefined();
  });

  it("selectBestInnerTubeAudioFormat prioritizes non-DRC audio/mp4 >= 96kbps, then audio/webm, and rejects low quality or invalid streams", () => {
    const lowQualityOnly = selectBestInnerTubeAudioFormat([
      {
        itag: 139,
        url: "https://rr1.googlevideo.com/low",
        mime_type: 'audio/mp4; codecs="mp4a.40.5"',
        bitrate: 49_000,
        has_audio: true,
        has_video: false,
      },
      {
        itag: 249,
        url: "https://rr1.googlevideo.com/low-webm",
        mime_type: 'audio/webm; codecs="opus"',
        bitrate: 64_000,
        has_audio: true,
        has_video: false,
      },
    ]);
    expect(lowQualityOnly).toBeNull();

    const prefersMp4NonDrc = selectBestInnerTubeAudioFormat([
      {
        itag: 251,
        url: "https://rr1.googlevideo.com/opus",
        mime_type: 'audio/webm; codecs="opus"',
        bitrate: 160_000,
        has_audio: true,
        has_video: false,
        is_drc: false,
      },
      {
        itag: 140,
        url: "https://rr1.googlevideo.com/m4a-drc",
        mime_type: 'audio/mp4; codecs="mp4a.40.2"',
        bitrate: 140_000,
        has_audio: true,
        has_video: false,
        is_drc: true,
      },
      {
        itag: 140,
        url: "https://rr1.googlevideo.com/m4a-clean",
        mime_type: 'audio/mp4; codecs="mp4a.40.2"',
        average_bitrate: 129_000,
        bitrate: 132_000,
        content_length: 3_456_789,
        has_audio: true,
        has_video: false,
        is_drc: false,
      },
      {
        itag: 140,
        url: "https://rr1.googlevideo.com/m4a-dubbed",
        mime_type: 'audio/mp4; codecs="mp4a.40.2"',
        bitrate: 192_000,
        has_audio: true,
        has_video: false,
        is_dubbed: true,
      },
      {
        itag: 141,
        url: "https://rr1.googlevideo.com/manifest/hls.m3u8",
        mime_type: 'audio/mp4; codecs="mp4a.40.2"',
        bitrate: 256_000,
        has_audio: true,
        has_video: false,
      },
    ]);

    expect(prefersMp4NonDrc).toEqual({
      url: "https://rr1.googlevideo.com/m4a-clean",
      contentType: "audio/mp4",
      contentLength: 3_456_789,
      httpHeaders: {},
      formatId: "140",
      abr: 129,
      acodec: "mp4a.40.2",
      protocol: "https",
    });

    const fallsBackToWebm = selectBestInnerTubeAudioFormat([
      {
        itag: 251,
        url: "https://rr1.googlevideo.com/opus-clean",
        mime_type: 'audio/webm; codecs="opus"',
        bitrate: 138_000,
        has_audio: true,
        has_video: false,
        is_drc: false,
      },
      {
        itag: 251,
        url: "https://rr1.googlevideo.com/opus-otf",
        mime_type: 'audio/webm; codecs="opus"',
        bitrate: 200_000,
        has_audio: true,
        has_video: false,
        is_type_otf: true,
      },
    ]);

    expect(fallsBackToWebm?.contentType).toBe("audio/webm");
    expect(fallsBackToWebm?.url).toBe("https://rr1.googlevideo.com/opus-clean");
    expect(fallsBackToWebm?.acodec).toBe("opus");
  });

  it("resolveBestInnerTubeAudioFormat deciphers signature_cipher formats using player when url is absent", async () => {
    const fakePlayer = { id: "player-1" };
    const decipher = vi.fn(async (player: unknown) => {
      expect(player).toBe(fakePlayer);
      return "https://rr1.googlevideo.com/deciphered-140";
    });

    const resolved = await resolveBestInnerTubeAudioFormat(
      [
        {
          itag: 140,
          signature_cipher: "s=encrypted&sp=sig&url=https://example.test",
          mime_type: 'audio/mp4; codecs="mp4a.40.2"',
          average_bitrate: 129_500,
          has_audio: true,
          has_video: false,
          is_drc: false,
          decipher,
        },
      ],
      { player: fakePlayer, userAgent: FAST_STREAM_USER_AGENTS.YTMUSIC }
    );

    expect(decipher).toHaveBeenCalledTimes(1);
    expect(resolved).toEqual({
      url: "https://rr1.googlevideo.com/deciphered-140",
      contentType: "audio/mp4",
      contentLength: undefined,
      httpHeaders: { "User-Agent": FAST_STREAM_USER_AGENTS.YTMUSIC },
      formatId: "140",
      abr: 129.5,
      acodec: "mp4a.40.2",
      protocol: "https",
    });

    // Without a player instance, cipher-only formats are skipped
    const noPlayer = await resolveBestInnerTubeAudioFormat(
      [
        {
          itag: 140,
          signature_cipher: "s=encrypted",
          mime_type: 'audio/mp4; codecs="mp4a.40.2"',
          bitrate: 129_000,
          has_audio: true,
          has_video: false,
          decipher,
        },
      ],
      { userAgent: FAST_STREAM_USER_AGENTS.YTMUSIC }
    );
    expect(noPlayer).toBeNull();
  });

  it("when cookies are configured, tries auth:YTMUSIC, auth:WEB, anon:ANDROID_VR, anon:IOS and never sends cookies to IOS/ANDROID_VR", async () => {
    const workDir = await fsp.mkdtemp(path.join(os.tmpdir(), "musound-fast-stream-"));
    tempDirs.push(workDir);
    const cookiePath = path.join(workDir, "cookies.txt");
    await fsp.writeFile(
      cookiePath,
      `.youtube.com\tTRUE\t/\tTRUE\t0\tSID\tvalid-cookie\n`,
      "utf8"
    );

    const calls: string[] = [];
    const resolver = createFastInnerTubeStreamResolver({
      cookiesFile: cookiePath,
      innertubeFactory: async (config) => ({
        session: config.retrievePlayer ? { player: { id: "cached-player" } } : undefined,
        async getBasicInfo(videoId, opts) {
          const tag = `${config.cookie ? "auth" : "anon"}:${opts?.client}:${videoId}`;
          calls.push(tag);

          if (tag === "auth:YTMUSIC:music-ok") {
            return {
              playability_status: { status: "OK" },
              streaming_data: {
                adaptive_formats: [
                  {
                    itag: 140,
                    signature_cipher: "cipher",
                    mime_type: 'audio/mp4; codecs="mp4a.40.2"',
                    bitrate: 129_000,
                    has_audio: true,
                    has_video: false,
                    decipher: async () => "https://rr1.googlevideo.com/music-ok",
                  },
                ],
              },
            };
          }

          if (tag === "auth:WEB:web-ok") {
            return {
              playability_status: { status: "OK" },
              streaming_data: {
                adaptive_formats: [
                  {
                    itag: 251,
                    url: "https://rr1.googlevideo.com/web-ok",
                    mime_type: 'audio/webm; codecs="opus"',
                    bitrate: 150_000,
                    has_audio: true,
                    has_video: false,
                  },
                ],
              },
            };
          }

          if (tag === "anon:ANDROID_VR:vr-fallback") {
            return {
              playability_status: { status: "OK" },
              streaming_data: {
                adaptive_formats: [
                  {
                    itag: 251,
                    url: "https://rr1.googlevideo.com/vr-fallback",
                    mime_type: 'audio/webm; codecs="opus"',
                    bitrate: 138_000,
                    has_audio: true,
                    has_video: false,
                  },
                ],
              },
            };
          }

          return { playability_status: { status: "LOGIN_REQUIRED" } };
        },
      }),
    });

    const r1 = await resolver("music-ok");
    expect(r1?.url).toBe("https://rr1.googlevideo.com/music-ok");
    expect(r1?.httpHeaders).toEqual({ "User-Agent": FAST_STREAM_USER_AGENTS.YTMUSIC });
    expect(calls).toEqual(["auth:YTMUSIC:music-ok"]);

    calls.length = 0;
    const r2 = await resolver("web-ok");
    expect(r2?.url).toBe("https://rr1.googlevideo.com/web-ok");
    expect(r2?.httpHeaders).toEqual({ "User-Agent": FAST_STREAM_USER_AGENTS.WEB });
    expect(calls).toEqual(["auth:YTMUSIC:web-ok", "auth:WEB:web-ok"]);

    calls.length = 0;
    const r3 = await resolver("vr-fallback");
    expect(r3?.url).toBe("https://rr1.googlevideo.com/vr-fallback");
    expect(r3?.httpHeaders).toEqual({ "User-Agent": FAST_STREAM_USER_AGENTS.ANDROID_VR });
    expect(calls).toEqual([
      "auth:YTMUSIC:vr-fallback",
      "auth:WEB:vr-fallback",
      "anon:ANDROID_VR:vr-fallback",
    ]);

    calls.length = 0;
    const r4 = await resolver("all-miss");
    expect(r4).toBeNull();
    expect(calls).toEqual([
      "auth:YTMUSIC:all-miss",
      "auth:WEB:all-miss",
      "anon:ANDROID_VR:all-miss",
      "anon:IOS:all-miss",
    ]);
  });

  it("without cookies, tries anon:ANDROID_VR, anon:IOS, then anon:YTMUSIC", async () => {
    const calls: string[] = [];
    const resolver = createFastInnerTubeStreamResolver({
      innertubeFactory: async (config) => ({
        session: config.retrievePlayer ? { player: { id: "anon-player" } } : undefined,
        async getBasicInfo(videoId, opts) {
          const tag = `${config.cookie ? "auth" : "anon"}:${opts?.client}:${videoId}`;
          calls.push(tag);
          if (tag === "anon:YTMUSIC:anon-music-ok") {
            return {
              playability_status: { status: "OK" },
              streaming_data: {
                adaptive_formats: [
                  {
                    itag: 140,
                    url: "https://rr1.googlevideo.com/anon-music-ok",
                    mime_type: 'audio/mp4; codecs="mp4a.40.2"',
                    bitrate: 129_000,
                    has_audio: true,
                    has_video: false,
                  },
                ],
              },
            };
          }
          return { playability_status: { status: "LOGIN_REQUIRED" } };
        },
      }),
    });

    const result = await resolver("anon-music-ok");
    expect(result?.url).toBe("https://rr1.googlevideo.com/anon-music-ok");
    expect(result?.httpHeaders).toEqual({ "User-Agent": FAST_STREAM_USER_AGENTS.YTMUSIC });
    expect(calls).toEqual([
      "anon:ANDROID_VR:anon-music-ok",
      "anon:IOS:anon-music-ok",
      "anon:YTMUSIC:anon-music-ok",
    ]);
  });

  it("createFastInnerTubeStreamResolver returns null on timeout or factory errors", async () => {
    const slowResolver = createFastInnerTubeStreamResolver({
      timeoutMs: 500,
      innertubeFactory: async () => ({
        async getBasicInfo() {
          await new Promise((resolve) => setTimeout(resolve, 1_500));
          return { playability_status: { status: "OK" } };
        },
      }),
    });
    expect(await slowResolver("slow-id")).toBeNull();

    const failingFactory = vi.fn(async () => {
      throw new Error("network down");
    });
    const errorResolver = createFastInnerTubeStreamResolver({
      innertubeFactory: failingFactory,
    });
    expect(await errorResolver("err-id")).toBeNull();
    expect(failingFactory).toHaveBeenCalledTimes(1);
  });
});
