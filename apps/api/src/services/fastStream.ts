import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { Innertube, Log, Platform, UniversalCache } from "youtubei.js";
import type { DirectStreamInfo } from "./music.js";

export const MIN_FAST_STREAM_ABR_KBPS = 96;
const DEFAULT_FAST_STREAM_TIMEOUT_MS = 12_000;
export const DEFAULT_PLAYER_CACHE_DIR = path.join(os.tmpdir(), "musound-yt-cache");

export type FastStreamClientType = "ANDROID_VR" | "IOS" | "YTMUSIC" | "WEB";

export const FAST_STREAM_USER_AGENTS: Record<FastStreamClientType, string> = {
  ANDROID_VR:
    "com.google.android.apps.youtube.vr.oculus/1.65.10 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip",
  IOS: "com.google.ios.youtube/20.11.6 (iPhone10,4; U; CPU iOS 16_7_7 like Mac OS X)",
  YTMUSIC:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  WEB: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
};

let youtubeJsEvaluatorInstalled = false;

export function ensureYoutubeJsEvaluator(): void {
  if (youtubeJsEvaluatorInstalled) {
    return;
  }
  Log.setLevel(Log.Level.NONE);
  Platform.shim.eval = async (data, env) => {
    const fnCode = `(function(){\n${data.output}\n})()`;
    return vm.runInNewContext(fnCode, { env }, { timeout: 2_000 });
  };
  youtubeJsEvaluatorInstalled = true;
}

export interface InnerTubeAudioFormatLike {
  itag?: number;
  url?: string;
  signature_cipher?: string;
  cipher?: string;
  mime_type?: string;
  bitrate?: number;
  average_bitrate?: number;
  content_length?: number;
  has_audio?: boolean;
  has_video?: boolean;
  is_drc?: boolean;
  is_original?: boolean;
  is_dubbed?: boolean;
  is_descriptive?: boolean;
  is_type_otf?: boolean;
  decipher?: (player?: unknown) => Promise<string>;
}

export interface FastInnertubeVideoInfoLike {
  playability_status?: { status?: string };
  streaming_data?: {
    adaptive_formats?: InnerTubeAudioFormatLike[];
  };
}

export interface FastInnertubeLike {
  session?: { player?: unknown };
  getBasicInfo(
    videoId: string,
    options?: { client?: FastStreamClientType }
  ): Promise<FastInnertubeVideoInfoLike>;
}

const ALLOWED_COOKIE_DOMAINS = [
  "youtube.com",
  "google.com",
  "youtu.be",
  "googlevideo.com",
];

function isAllowedCookieDomain(domain: string): boolean {
  const normalized = domain.trim().toLowerCase().replace(/^\.+/, "");
  if (!normalized) {
    return false;
  }
  return ALLOWED_COOKIE_DOMAINS.some(
    (allowed) => normalized === allowed || normalized.endsWith(`.${allowed}`)
  );
}

export function parseNetscapeCookiesToHeader(
  rawContent: string,
  nowSec = Math.floor(Date.now() / 1000)
): string | undefined {
  const cookieByName = new Map<string, string>();
  const lines = rawContent.split(/\r?\n/);

  for (const rawLine of lines) {
    let line = rawLine.trim();
    if (!line) {
      continue;
    }

    if (line.startsWith("#HttpOnly_")) {
      line = line.slice("#HttpOnly_".length);
    } else if (line.startsWith("#")) {
      continue;
    }

    const parts = line.split("\t");
    if (parts.length < 7) {
      continue;
    }

    const domain = parts[0]?.trim() ?? "";
    const expiryRaw = parts[4]?.trim() ?? "0";
    const name = parts[5]?.trim() ?? "";
    const value = parts[6]?.trim() ?? "";

    if (!name || !isAllowedCookieDomain(domain)) {
      continue;
    }

    const expiry = Number(expiryRaw);
    if (!Number.isFinite(expiry)) {
      continue;
    }
    if (expiry !== 0 && expiry <= nowSec) {
      continue;
    }

    cookieByName.set(name, value);
  }

  if (cookieByName.size === 0) {
    return undefined;
  }

  return Array.from(cookieByName.entries())
    .map(([name, value]) => `${name}=${value}`)
    .join("; ");
}

function getFormatAbrKbps(format: InnerTubeAudioFormatLike): number {
  const rawBps =
    typeof format.average_bitrate === "number" && format.average_bitrate > 0
      ? format.average_bitrate
      : typeof format.bitrate === "number" && format.bitrate > 0
        ? format.bitrate
        : 0;
  return rawBps / 1000;
}

function parseMimeAndCodec(rawMimeType: string | undefined): {
  baseMime: "audio/mp4" | "audio/webm" | null;
  acodec?: string;
} {
  const raw = rawMimeType?.trim() ?? "";
  const lower = raw.toLowerCase();
  const baseMime = lower.startsWith("audio/mp4")
    ? "audio/mp4"
    : lower.startsWith("audio/webm")
      ? "audio/webm"
      : null;

  const codecMatch = /codecs="([^"]+)"/i.exec(raw);
  const acodec = codecMatch?.[1]?.trim() || undefined;
  return { baseMime, acodec };
}

function isValidDirectAudioUrl(url: string): boolean {
  return url.startsWith("https://") && !url.includes(".m3u8") && !url.includes("/manifest/");
}

type NormalizedAudioCandidate = {
  format: InnerTubeAudioFormatLike;
  abrKbps: number;
  baseMime: "audio/mp4" | "audio/webm";
  acodec?: string;
};

function pickHighestBitrate(
  candidates: readonly NormalizedAudioCandidate[]
): NormalizedAudioCandidate | null {
  if (candidates.length === 0) {
    return null;
  }
  return candidates.reduce((best, current) =>
    current.abrKbps > best.abrKbps ? current : best
  );
}

function rankBestAudioCandidate(
  formats: readonly InnerTubeAudioFormatLike[],
  allowCipherDecipher: boolean,
  hasPlayer: boolean
): NormalizedAudioCandidate | null {
  const valid: NormalizedAudioCandidate[] = [];
  for (const format of formats) {
    if (format.has_audio !== true || format.has_video !== false || format.is_type_otf === true) {
      continue;
    }

    const directUrl = typeof format.url === "string" ? format.url.trim() : "";
    const hasValidDirectUrl = directUrl.length > 0 && isValidDirectAudioUrl(directUrl);
    const canDecipher =
      allowCipherDecipher &&
      hasPlayer &&
      Boolean(format.signature_cipher || format.cipher) &&
      typeof format.decipher === "function";

    if (!hasValidDirectUrl && !canDecipher) {
      continue;
    }

    const { baseMime, acodec } = parseMimeAndCodec(format.mime_type);
    if (!baseMime) {
      continue;
    }
    const abrKbps = getFormatAbrKbps(format);
    if (abrKbps < MIN_FAST_STREAM_ABR_KBPS) {
      continue;
    }
    valid.push({ format, abrKbps, baseMime, acodec });
  }

  if (valid.length === 0) {
    return null;
  }

  const originalPool = valid.filter(
    (item) =>
      item.format.is_original === true ||
      (item.format.is_dubbed !== true && item.format.is_descriptive !== true)
  );
  const pool = originalPool.length > 0 ? originalPool : valid;

  const mp4 = pool.filter((item) => item.baseMime === "audio/mp4");
  const webm = pool.filter((item) => item.baseMime === "audio/webm");

  return (
    pickHighestBitrate(mp4.filter((item) => item.format.is_drc !== true)) ??
    pickHighestBitrate(mp4) ??
    pickHighestBitrate(webm.filter((item) => item.format.is_drc !== true)) ??
    pickHighestBitrate(webm)
  );
}

function buildDirectStreamInfo(
  chosen: NormalizedAudioCandidate,
  url: string,
  userAgent?: string
): DirectStreamInfo {
  const rawContentLength = chosen.format.content_length;
  const contentLength =
    typeof rawContentLength === "number" &&
    Number.isSafeInteger(rawContentLength) &&
    rawContentLength > 0
      ? rawContentLength
      : undefined;

  return {
    url,
    contentType: chosen.baseMime,
    contentLength,
    httpHeaders: userAgent ? { "User-Agent": userAgent } : {},
    formatId:
      typeof chosen.format.itag === "number" && Number.isFinite(chosen.format.itag)
        ? String(chosen.format.itag)
        : undefined,
    abr: Math.round(chosen.abrKbps * 10) / 10,
    acodec: chosen.acodec,
    protocol: "https",
  };
}

export function selectBestInnerTubeAudioFormat(
  formats: readonly InnerTubeAudioFormatLike[],
  options?: { userAgent?: string }
): DirectStreamInfo | null {
  const chosen = rankBestAudioCandidate(formats, false, false);
  const url = chosen?.format.url?.trim() ?? "";
  if (!chosen || !isValidDirectAudioUrl(url)) {
    return null;
  }
  return buildDirectStreamInfo(chosen, url, options?.userAgent);
}

export async function resolveBestInnerTubeAudioFormat(
  formats: readonly InnerTubeAudioFormatLike[],
  options?: { player?: unknown; userAgent?: string }
): Promise<DirectStreamInfo | null> {
  const hasPlayer = Boolean(options?.player);
  const chosen = rankBestAudioCandidate(formats, true, hasPlayer);
  if (!chosen) {
    return null;
  }

  let resolvedUrl = "";
  if (typeof chosen.format.decipher === "function" && hasPlayer) {
    resolvedUrl = (await chosen.format.decipher(options?.player)).trim();
  } else {
    resolvedUrl = chosen.format.url?.trim() ?? "";
  }

  if (!isValidDirectAudioUrl(resolvedUrl)) {
    return null;
  }

  return buildDirectStreamInfo(chosen, resolvedUrl, options?.userAgent);
}

export interface FastInnerTubeStreamResolverOptions {
  cookiesFile?: string;
  timeoutMs?: number;
  playerCacheDir?: string;
  innertubeFactory?: (config: {
    cookie?: string;
    retrievePlayer?: boolean;
  }) => Promise<FastInnertubeLike>;
}

function loadCookieHeaderFromFile(cookiesFile: string | undefined): string | undefined {
  const trimmed = cookiesFile?.trim();
  if (!trimmed) {
    return undefined;
  }
  try {
    const raw = fs.readFileSync(trimmed, "utf8");
    return parseNetscapeCookiesToHeader(raw);
  } catch {
    return undefined;
  }
}

export function createFastInnerTubeStreamResolver(
  options: FastInnerTubeStreamResolverOptions = {}
): (sourceId: string) => Promise<DirectStreamInfo | null> {
  const timeoutMs = Math.max(500, Math.floor(options.timeoutMs ?? DEFAULT_FAST_STREAM_TIMEOUT_MS));
  const cacheDir =
    options.playerCacheDir?.trim() ||
    process.env.YOUTUBE_PLAYER_CACHE_DIR?.trim() ||
    DEFAULT_PLAYER_CACHE_DIR;
  const innertubeFactory =
    options.innertubeFactory ??
    (async (config: { cookie?: string; retrievePlayer?: boolean }) => {
      Log.setLevel(Log.Level.NONE);
      if (config.retrievePlayer) {
        ensureYoutubeJsEvaluator();
      }
      const instance = await Innertube.create({
        retrieve_player: Boolean(config.retrievePlayer),
        ...(config.retrievePlayer ? { cache: new UniversalCache(true, cacheDir) } : {}),
        ...(config.cookie ? { cookie: config.cookie } : {}),
      });
      return instance as unknown as FastInnertubeLike;
    });

  let anonMobileClientPromise: Promise<FastInnertubeLike> | null = null;
  let anonPlayerClientPromise: Promise<FastInnertubeLike> | null = null;
  let authPlayerClientPromise: Promise<FastInnertubeLike> | null = null;

  function getAnonMobileClient(): Promise<FastInnertubeLike> {
    if (!anonMobileClientPromise) {
      anonMobileClientPromise = innertubeFactory({ retrievePlayer: false }).catch((err) => {
        anonMobileClientPromise = null;
        throw err;
      });
    }
    return anonMobileClientPromise;
  }

  function getAnonPlayerClient(): Promise<FastInnertubeLike> {
    if (!anonPlayerClientPromise) {
      anonPlayerClientPromise = innertubeFactory({ retrievePlayer: true }).catch((err) => {
        anonPlayerClientPromise = null;
        throw err;
      });
    }
    return anonPlayerClientPromise;
  }

  function getAuthPlayerClient(): Promise<FastInnertubeLike> | null {
    const cookieHeader = loadCookieHeaderFromFile(options.cookiesFile);
    if (!cookieHeader) {
      return null;
    }
    if (!authPlayerClientPromise) {
      authPlayerClientPromise = innertubeFactory({
        cookie: cookieHeader,
        retrievePlayer: true,
      }).catch((err) => {
        authPlayerClientPromise = null;
        throw err;
      });
    }
    return authPlayerClientPromise;
  }

  async function attemptResolve(
    yt: FastInnertubeLike,
    sourceId: string,
    clientType: FastStreamClientType,
    label: "anon" | "auth",
    reasons: string[]
  ): Promise<DirectStreamInfo | null> {
    try {
      const info = await yt.getBasicInfo(sourceId, { client: clientType });
      const status = info?.playability_status?.status;
      if (status !== "OK") {
        reasons.push(`${label}:${clientType}=${status ?? "UNKNOWN"}`);
        return null;
      }
      const adaptiveFormats = info.streaming_data?.adaptive_formats;
      if (!Array.isArray(adaptiveFormats) || adaptiveFormats.length === 0) {
        reasons.push(`${label}:${clientType}=no-adaptive-formats`);
        return null;
      }
      const selected = await resolveBestInnerTubeAudioFormat(adaptiveFormats, {
        player: yt.session?.player,
        userAgent: FAST_STREAM_USER_AGENTS[clientType],
      });
      if (!selected) {
        reasons.push(`${label}:${clientType}=no-qualifying-format`);
      }
      return selected;
    } catch (error) {
      const msg = error instanceof Error ? error.message.split("\n")[0] : "error";
      reasons.push(`${label}:${clientType}=err(${msg})`);
      return null;
    }
  }

  return async (sourceId: string): Promise<DirectStreamInfo | null> => {
    const trimmedId = sourceId.trim();
    if (!trimmedId) {
      return null;
    }

    const startedAt = Date.now();
    const reasons: string[] = [];
    const shouldLog = process.env.NODE_ENV !== "test";

    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<null>((resolve) => {
      timer = setTimeout(() => {
        reasons.push(`timeout(${timeoutMs}ms)`);
        resolve(null);
      }, timeoutMs);
      if (typeof timer.unref === "function") {
        timer.unref();
      }
    });

    const work = (async (): Promise<DirectStreamInfo | null> => {
      const maybeAuthPromise = getAuthPlayerClient();

      if (maybeAuthPromise) {
        // When web cookies are configured (e.g. cloud datacenter IPs), prefer
        // authenticated YTMUSIC / WEB first — never send web cookies to IOS / ANDROID_VR.
        let authClient: FastInnertubeLike | null = null;
        try {
          authClient = await maybeAuthPromise;
        } catch (error) {
          const msg = error instanceof Error ? error.message.split("\n")[0] : "init-error";
          reasons.push(`auth=err(${msg})`);
        }

        if (authClient) {
          const authMusic = await attemptResolve(authClient, trimmedId, "YTMUSIC", "auth", reasons);
          if (authMusic) {
            if (shouldLog) {
              console.log(
                `[fastStream] ${trimmedId} hit via auth:YTMUSIC (${authMusic.formatId ?? "?"} ${authMusic.abr ?? "?"}kbps) in ${Date.now() - startedAt}ms`
              );
            }
            return authMusic;
          }
          const authWeb = await attemptResolve(authClient, trimmedId, "WEB", "auth", reasons);
          if (authWeb) {
            if (shouldLog) {
              console.log(
                `[fastStream] ${trimmedId} hit via auth:WEB (${authWeb.formatId ?? "?"} ${authWeb.abr ?? "?"}kbps) in ${Date.now() - startedAt}ms`
              );
            }
            return authWeb;
          }
        }

        let anonMobile: FastInnertubeLike | null = null;
        try {
          anonMobile = await getAnonMobileClient();
        } catch (error) {
          const msg = error instanceof Error ? error.message.split("\n")[0] : "init-error";
          reasons.push(`anonMobile=err(${msg})`);
        }

        if (anonMobile) {
          const anonVr = await attemptResolve(anonMobile, trimmedId, "ANDROID_VR", "anon", reasons);
          if (anonVr) {
            if (shouldLog) {
              console.log(
                `[fastStream] ${trimmedId} hit via anon:ANDROID_VR (${anonVr.formatId ?? "?"} ${anonVr.abr ?? "?"}kbps) in ${Date.now() - startedAt}ms`
              );
            }
            return anonVr;
          }
          const anonIos = await attemptResolve(anonMobile, trimmedId, "IOS", "anon", reasons);
          if (anonIos) {
            if (shouldLog) {
              console.log(
                `[fastStream] ${trimmedId} hit via anon:IOS (${anonIos.formatId ?? "?"} ${anonIos.abr ?? "?"}kbps) in ${Date.now() - startedAt}ms`
              );
            }
            return anonIos;
          }
        }

        return null;
      }

      // No cookies configured: try lightweight anonymous mobile clients first, then YTMUSIC with player.
      let anonMobile: FastInnertubeLike | null = null;
      try {
        anonMobile = await getAnonMobileClient();
      } catch (error) {
        const msg = error instanceof Error ? error.message.split("\n")[0] : "init-error";
        reasons.push(`anonMobile=err(${msg})`);
        return null;
      }

      if (anonMobile) {
        const anonVr = await attemptResolve(anonMobile, trimmedId, "ANDROID_VR", "anon", reasons);
        if (anonVr) {
          if (shouldLog) {
            console.log(
              `[fastStream] ${trimmedId} hit via anon:ANDROID_VR (${anonVr.formatId ?? "?"} ${anonVr.abr ?? "?"}kbps) in ${Date.now() - startedAt}ms`
            );
          }
          return anonVr;
        }
        const anonIos = await attemptResolve(anonMobile, trimmedId, "IOS", "anon", reasons);
        if (anonIos) {
          if (shouldLog) {
            console.log(
              `[fastStream] ${trimmedId} hit via anon:IOS (${anonIos.formatId ?? "?"} ${anonIos.abr ?? "?"}kbps) in ${Date.now() - startedAt}ms`
            );
          }
          return anonIos;
        }
      }

      let anonPlayer: FastInnertubeLike | null = null;
      try {
        anonPlayer = await getAnonPlayerClient();
      } catch (error) {
        const msg = error instanceof Error ? error.message.split("\n")[0] : "init-error";
        reasons.push(`anonPlayer=err(${msg})`);
      }

      if (anonPlayer) {
        const anonMusic = await attemptResolve(anonPlayer, trimmedId, "YTMUSIC", "anon", reasons);
        if (anonMusic) {
          if (shouldLog) {
            console.log(
              `[fastStream] ${trimmedId} hit via anon:YTMUSIC (${anonMusic.formatId ?? "?"} ${anonMusic.abr ?? "?"}kbps) in ${Date.now() - startedAt}ms`
            );
          }
          return anonMusic;
        }
      }

      return null;
    })();

    try {
      const result = await Promise.race([work, timeoutPromise]);
      if (!result && shouldLog) {
        console.log(
          `[fastStream] ${trimmedId} miss in ${Date.now() - startedAt}ms (${reasons.join(", ") || "no-match"})`
        );
      }
      return result;
    } catch {
      return null;
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
    }
  };
}
