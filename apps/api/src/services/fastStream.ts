import fs from "node:fs";
import { Innertube } from "youtubei.js";
import type { DirectStreamInfo } from "./music.js";

export const MIN_FAST_STREAM_ABR_KBPS = 96;
const DEFAULT_FAST_STREAM_TIMEOUT_MS = 6_000;

export const FAST_STREAM_USER_AGENTS: Record<"ANDROID_VR" | "IOS", string> = {
  ANDROID_VR:
    "com.google.android.apps.youtube.vr.oculus/1.65.10 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip",
  IOS: "com.google.ios.youtube/20.11.6 (iPhone10,4; U; CPU iOS 16_7_7 like Mac OS X)",
};

export interface InnerTubeAudioFormatLike {
  itag?: number;
  url?: string;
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
}

export interface FastInnertubeVideoInfoLike {
  playability_status?: { status?: string };
  streaming_data?: {
    adaptive_formats?: InnerTubeAudioFormatLike[];
  };
}

export interface FastInnertubeLike {
  getBasicInfo(
    videoId: string,
    options?: { client?: "ANDROID_VR" | "IOS" }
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

function pickHighestBitrate(
  candidates: ReadonlyArray<{ format: InnerTubeAudioFormatLike; abrKbps: number; baseMime: "audio/mp4" | "audio/webm"; acodec?: string }>
) {
  if (candidates.length === 0) {
    return null;
  }
  return candidates.reduce((best, current) =>
    current.abrKbps > best.abrKbps ? current : best
  );
}

export function selectBestInnerTubeAudioFormat(
  formats: readonly InnerTubeAudioFormatLike[],
  options?: { userAgent?: string }
): DirectStreamInfo | null {
  type NormalizedCandidate = {
    format: InnerTubeAudioFormatLike;
    abrKbps: number;
    baseMime: "audio/mp4" | "audio/webm";
    acodec?: string;
  };

  const valid: NormalizedCandidate[] = [];
  for (const format of formats) {
    if (format.has_audio !== true || format.has_video !== false || format.is_type_otf === true) {
      continue;
    }
    const url = typeof format.url === "string" ? format.url.trim() : "";
    if (!url.startsWith("https://") || url.includes(".m3u8") || url.includes("/manifest/")) {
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

  const chosen =
    pickHighestBitrate(mp4.filter((item) => item.format.is_drc !== true)) ??
    pickHighestBitrate(mp4) ??
    pickHighestBitrate(webm.filter((item) => item.format.is_drc !== true)) ??
    pickHighestBitrate(webm);

  if (!chosen || !chosen.format.url) {
    return null;
  }

  const rawContentLength = chosen.format.content_length;
  const contentLength =
    typeof rawContentLength === "number" &&
    Number.isSafeInteger(rawContentLength) &&
    rawContentLength > 0
      ? rawContentLength
      : undefined;

  return {
    url: chosen.format.url.trim(),
    contentType: chosen.baseMime,
    contentLength,
    httpHeaders: options?.userAgent ? { "User-Agent": options.userAgent } : {},
    formatId:
      typeof chosen.format.itag === "number" && Number.isFinite(chosen.format.itag)
        ? String(chosen.format.itag)
        : undefined,
    abr: Math.round(chosen.abrKbps * 10) / 10,
    acodec: chosen.acodec,
    protocol: "https",
  };
}

export interface FastInnerTubeStreamResolverOptions {
  cookiesFile?: string;
  timeoutMs?: number;
  innertubeFactory?: (config: { cookie?: string }) => Promise<FastInnertubeLike>;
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
  const innertubeFactory =
    options.innertubeFactory ??
    (async (config: { cookie?: string }) => {
      const instance = await Innertube.create({
        retrieve_player: false,
        ...(config.cookie ? { cookie: config.cookie } : {}),
      });
      return instance as unknown as FastInnertubeLike;
    });

  let anonClientPromise: Promise<FastInnertubeLike> | null = null;
  let authClientPromise: Promise<FastInnertubeLike> | null = null;

  function getAnonClient(): Promise<FastInnertubeLike> {
    if (!anonClientPromise) {
      anonClientPromise = innertubeFactory({}).catch((err) => {
        anonClientPromise = null;
        throw err;
      });
    }
    return anonClientPromise;
  }

  function getAuthClient(): Promise<FastInnertubeLike> | null {
    const cookieHeader = loadCookieHeaderFromFile(options.cookiesFile);
    if (!cookieHeader) {
      return null;
    }
    if (!authClientPromise) {
      authClientPromise = innertubeFactory({ cookie: cookieHeader }).catch((err) => {
        authClientPromise = null;
        throw err;
      });
    }
    return authClientPromise;
  }

  async function attemptResolve(
    clientPromise: Promise<FastInnertubeLike>,
    sourceId: string,
    clientType: "ANDROID_VR" | "IOS",
    label: "anon" | "auth",
    reasons: string[]
  ): Promise<DirectStreamInfo | null> {
    try {
      const yt = await clientPromise;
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
      const selected = selectBestInnerTubeAudioFormat(adaptiveFormats, {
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
      let anonClient: FastInnertubeLike | null = null;
      try {
        anonClient = await getAnonClient();
      } catch (error) {
        const msg = error instanceof Error ? error.message.split("\n")[0] : "init-error";
        reasons.push(`anon=err(${msg})`);
        anonClient = null;
      }

      if (anonClient) {
        const resolvedAnon = Promise.resolve(anonClient);
        const anonVr = await attemptResolve(resolvedAnon, trimmedId, "ANDROID_VR", "anon", reasons);
        if (anonVr) {
          if (shouldLog) {
            console.log(
              `[fastStream] ${trimmedId} hit via anon:ANDROID_VR (${anonVr.formatId ?? "?"} ${anonVr.abr ?? "?"}kbps) in ${Date.now() - startedAt}ms`
            );
          }
          return anonVr;
        }
        const anonIos = await attemptResolve(resolvedAnon, trimmedId, "IOS", "anon", reasons);
        if (anonIos) {
          if (shouldLog) {
            console.log(
              `[fastStream] ${trimmedId} hit via anon:IOS (${anonIos.formatId ?? "?"} ${anonIos.abr ?? "?"}kbps) in ${Date.now() - startedAt}ms`
            );
          }
          return anonIos;
        }
      }

      const authClientPromise = getAuthClient();
      if (authClientPromise) {
        let authClient: FastInnertubeLike | null = null;
        try {
          authClient = await authClientPromise;
        } catch (error) {
          const msg = error instanceof Error ? error.message.split("\n")[0] : "init-error";
          reasons.push(`auth=err(${msg})`);
          authClient = null;
        }

        if (authClient) {
          const resolvedAuth = Promise.resolve(authClient);
          const authIos = await attemptResolve(resolvedAuth, trimmedId, "IOS", "auth", reasons);
          if (authIos) {
            if (shouldLog) {
              console.log(
                `[fastStream] ${trimmedId} hit via auth:IOS (${authIos.formatId ?? "?"} ${authIos.abr ?? "?"}kbps) in ${Date.now() - startedAt}ms`
              );
            }
            return authIos;
          }
          const authVr = await attemptResolve(resolvedAuth, trimmedId, "ANDROID_VR", "auth", reasons);
          if (authVr) {
            if (shouldLog) {
              console.log(
                `[fastStream] ${trimmedId} hit via auth:ANDROID_VR (${authVr.formatId ?? "?"} ${authVr.abr ?? "?"}kbps) in ${Date.now() - startedAt}ms`
              );
            }
            return authVr;
          }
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
