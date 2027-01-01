import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { ProxyAgent, fetch as undiciFetch } from "undici";
import { Innertube, Log, Platform, UniversalCache } from "youtubei.js";
import type { DirectStreamInfo } from "./music.js";

export const MIN_FAST_STREAM_ABR_KBPS = 96;
const DEFAULT_FAST_STREAM_TIMEOUT_MS = 15_000;
const DEFAULT_POT_FETCH_TIMEOUT_MS = 20_000;
const DEFAULT_POT_TTL_MS = 30 * 60 * 1000;
const DEFAULT_POT_RETRY_COOLDOWN_MS = 30_000;
const DEFAULT_AUTH_COOLDOWN_MS = 5 * 60 * 1000;
export const DEFAULT_PLAYER_CACHE_DIR = path.join(os.tmpdir(), "musound-yt-cache");

export type FastStreamClientType =
  | "ANDROID_VR"
  | "IOS"
  | "YTMUSIC"
  | "WEB"
  | "MWEB"
  | "TV"
  | "TV_EMBEDDED"
  | "WEB_EMBEDDED";

export const FAST_STREAM_USER_AGENTS: Record<FastStreamClientType, string> = {
  ANDROID_VR:
    "com.google.android.apps.youtube.vr.oculus/1.65.10 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip",
  IOS: "com.google.ios.youtube/20.11.6 (iPhone10,4; U; CPU iOS 16_7_7 like Mac OS X)",
  YTMUSIC:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  WEB: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  MWEB: "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  TV: "Mozilla/5.0 (ChromiumStylePlatform) Cobalt/Version",
  TV_EMBEDDED: "Mozilla/5.0 (ChromiumStylePlatform) Cobalt/Version",
  WEB_EMBEDDED:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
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

export function redactProxyUrl(raw: string): string {
  try {
    const parsed = new URL(raw);
    if (parsed.username || parsed.password) {
      parsed.username = "***";
      parsed.password = "";
    }
    return parsed.toString();
  } catch {
    return "[invalid-proxy-url]";
  }
}

function mergeHeadersToRecord(
  ...sources: Array<HeadersInit | undefined>
): Record<string, string> {
  const merged: Record<string, string> = {};
  for (const source of sources) {
    if (!source) {
      continue;
    }
    if (typeof (source as Headers).forEach === "function" && !Array.isArray(source)) {
      (source as Headers).forEach((value, key) => {
        merged[key] = value;
      });
    } else if (Array.isArray(source)) {
      for (const [key, value] of source) {
        merged[key] = value;
      }
    } else {
      for (const [key, value] of Object.entries(source)) {
        if (value !== undefined) {
          merged[key] = value;
        }
      }
    }
  }
  return merged;
}

export function createProxiedFetch(proxyUrl?: string): typeof fetch | undefined {
  const trimmed = proxyUrl?.trim();
  if (!trimmed) {
    return undefined;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    if (process.env.NODE_ENV !== "test") {
      console.warn(
        `[fastStream] proxy protocol ${parsed.protocol} is not supported by HTTP fetch; only yt-dlp will use it (${redactProxyUrl(trimmed)})`
      );
    }
    return undefined;
  }

  const dispatcher = new ProxyAgent(trimmed);
  return (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (input instanceof Request) {
      // Unwrap global Request/Headers to avoid class mismatch with npm undici.
      const headers = mergeHeadersToRecord(input.headers, init?.headers);
      const res = await undiciFetch(input.url, {
        method: init?.method ?? input.method,
        headers,
        ...(init?.body !== undefined ? { body: init.body as never } : {}),
        redirect: init?.redirect ?? input.redirect,
        signal: (init?.signal ?? input.signal) as never,
        dispatcher,
      });
      return res as unknown as Response;
    }

    const headers = init?.headers ? mergeHeadersToRecord(init.headers) : undefined;
    const res = await undiciFetch(input.toString(), {
      method: init?.method,
      ...(headers ? { headers } : {}),
      ...(init?.body !== undefined ? { body: init.body as never } : {}),
      redirect: init?.redirect,
      ...(init?.signal ? { signal: init.signal as never } : {}),
      dispatcher,
    });
    return res as unknown as Response;
  }) as typeof fetch;
}

export interface FastInnertubeVideoInfoLike {
  playability_status?: { status?: string; reason?: string };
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

function getCookieDomainPriority(domain: string): number {
  const normalized = domain.trim().toLowerCase().replace(/^\.+/, "");
  if (!normalized) {
    return 0;
  }
  if (normalized === "youtube.com" || normalized.endsWith(".youtube.com")) {
    return 2;
  }
  if (
    normalized === "google.com" ||
    normalized.endsWith(".google.com") ||
    normalized === "youtu.be" ||
    normalized.endsWith(".youtu.be") ||
    normalized === "googlevideo.com" ||
    normalized.endsWith(".googlevideo.com")
  ) {
    return 1;
  }
  return 0;
}

export function parseNetscapeCookiesToHeader(
  rawContent: string,
  nowSec = Math.floor(Date.now() / 1000)
): string | undefined {
  const cookieByName = new Map<string, { value: string; priority: number }>();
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

    const priority = getCookieDomainPriority(domain);
    if (!name || priority === 0) {
      continue;
    }

    const expiry = Number(expiryRaw);
    if (!Number.isFinite(expiry)) {
      continue;
    }
    if (expiry !== 0 && expiry <= nowSec) {
      continue;
    }

    const existing = cookieByName.get(name);
    if (!existing || priority >= existing.priority) {
      cookieByName.set(name, { value, priority });
    }
  }

  if (cookieByName.size === 0) {
    return undefined;
  }

  return Array.from(cookieByName.entries())
    .map(([name, entry]) => `${name}=${entry.value}`)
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

export interface PotTokenResult {
  poToken: string;
  visitorData?: string;
  expiresAtMs: number;
}

export async function fetchPotTokenFromProvider(
  potProviderUrl: string,
  timeoutOrOptions: number | { timeoutMs?: number; proxyUrl?: string } = DEFAULT_POT_FETCH_TIMEOUT_MS
): Promise<PotTokenResult | null> {
  const baseUrl = potProviderUrl.trim().replace(/\/+$/, "");
  if (!baseUrl) {
    return null;
  }

  const timeoutMs =
    typeof timeoutOrOptions === "number"
      ? timeoutOrOptions
      : (timeoutOrOptions.timeoutMs ?? DEFAULT_POT_FETCH_TIMEOUT_MS);
  const proxyUrl =
    typeof timeoutOrOptions === "number"
      ? undefined
      : timeoutOrOptions.proxyUrl?.trim() || undefined;
  const shouldLog = process.env.NODE_ENV !== "test";
  const sanitize = (text: string) =>
    proxyUrl ? text.split(proxyUrl).join(redactProxyUrl(proxyUrl)) : text;

  try {
    const res = await fetch(`${baseUrl}/get_pot`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: proxyUrl ? JSON.stringify({ proxy: proxyUrl }) : "{}",
      signal: AbortSignal.timeout(Math.max(500, Math.floor(timeoutMs))),
    });
    if (!res.ok) {
      if (shouldLog) {
        let detail = "";
        try {
          const errBody = (await res.json()) as { error?: unknown } | null;
          if (errBody && typeof errBody.error === "string" && errBody.error.trim()) {
            detail = errBody.error.replace(/\s+/g, " ").trim().slice(0, 160);
          }
        } catch {
          // Non-JSON error response
        }
        console.warn(
          `[fastStream] /get_pot failed: HTTP ${res.status}${detail ? ` (${sanitize(detail)})` : ""}`
        );
      }
      return null;
    }

    const raw = (await res.json()) as Record<string, unknown> | null;
    if (!raw || typeof raw !== "object") {
      return null;
    }

    const rawPoToken = raw.poToken ?? raw.po_token;
    const poToken = typeof rawPoToken === "string" ? rawPoToken.trim() : "";
    if (!poToken) {
      return null;
    }

    const rawVisitor =
      raw.contentBinding ??
      raw.content_binding ??
      raw.visitorData ??
      raw.visitor_data ??
      raw.visit_identifier;
    const visitorData =
      typeof rawVisitor === "string" && rawVisitor.trim() ? rawVisitor.trim() : undefined;

    const rawExpires = raw.expiresAt ?? raw.expires_at;
    let expiresAtMs = Date.now() + DEFAULT_POT_TTL_MS;
    if (typeof rawExpires === "string" && rawExpires.trim()) {
      const parsed = Date.parse(rawExpires);
      if (Number.isFinite(parsed) && parsed > Date.now()) {
        expiresAtMs = parsed;
      }
    }

    return { poToken, visitorData, expiresAtMs };
  } catch (error) {
    if (shouldLog) {
      const msg = error instanceof Error ? error.message.split("\n")[0] : String(error);
      console.warn(`[fastStream] /get_pot failed: ${sanitize(msg)}`);
    }
    return null;
  }
}

export interface FastInnerTubeStreamResolverOptions {
  cookiesFile?: string;
  potProviderUrl?: string;
  proxyUrl?: string;
  potFetcher?: () => Promise<PotTokenResult | null>;
  warmPotInBackground?: boolean;
  authCooldownMs?: number;
  timeoutMs?: number;
  playerCacheDir?: string;
  innertubeFactory?: (config: {
    cookie?: string;
    retrievePlayer?: boolean;
    poToken?: string;
    visitorData?: string;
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
  const authCooldownMs = Math.max(0, Math.floor(options.authCooldownMs ?? DEFAULT_AUTH_COOLDOWN_MS));
  const potProviderUrl = options.potProviderUrl?.trim() || undefined;
  const proxyUrl = options.proxyUrl?.trim() || undefined;
  const proxiedFetch = createProxiedFetch(proxyUrl);
  const potFetcher =
    options.potFetcher ??
    (potProviderUrl
      ? () => fetchPotTokenFromProvider(potProviderUrl, { proxyUrl })
      : undefined);
  const cacheDir =
    options.playerCacheDir?.trim() ||
    process.env.YOUTUBE_PLAYER_CACHE_DIR?.trim() ||
    DEFAULT_PLAYER_CACHE_DIR;
  const innertubeFactory =
    options.innertubeFactory ??
    (async (config: {
      cookie?: string;
      retrievePlayer?: boolean;
      poToken?: string;
      visitorData?: string;
    }) => {
      Log.setLevel(Log.Level.NONE);
      if (config.retrievePlayer) {
        ensureYoutubeJsEvaluator();
      }
      const instance = await Innertube.create({
        retrieve_player: Boolean(config.retrievePlayer),
        ...(proxiedFetch ? { fetch: proxiedFetch as never } : {}),
        ...(config.retrievePlayer ? { cache: new UniversalCache(true, cacheDir) } : {}),
        ...(config.cookie ? { cookie: config.cookie } : {}),
        ...(config.poToken ? { po_token: config.poToken } : {}),
        ...(config.visitorData ? { visitor_data: config.visitorData } : {}),
      });
      return instance as unknown as FastInnertubeLike;
    });

  let anonMobileClientPromise: Promise<FastInnertubeLike> | null = null;
  let anonPlayerClientPromise: Promise<FastInnertubeLike> | null = null;
  let authPlayerClientPromise: Promise<FastInnertubeLike> | null = null;
  let cachedPot: PotTokenResult | null = null;
  let potRetryAfterMs = 0;
  let inFlightPotPromise: Promise<PotTokenResult | null> | null = null;
  let anonPotClientPromise: Promise<FastInnertubeLike> | null = null;
  let authCooldownUntil = 0;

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

  async function getAnonPotClient(): Promise<FastInnertubeLike | null> {
    if (!potFetcher) {
      return null;
    }

    const now = Date.now();
    if (cachedPot && now < cachedPot.expiresAtMs - 60_000 && anonPotClientPromise) {
      return anonPotClientPromise;
    }

    if (!cachedPot && now < potRetryAfterMs) {
      return null;
    }

    if (!inFlightPotPromise) {
      inFlightPotPromise = potFetcher()
        .then((pot) => {
          if (pot && pot.poToken.trim()) {
            cachedPot = pot;
            anonPotClientPromise = null;
            return pot;
          }
          potRetryAfterMs = Date.now() + DEFAULT_POT_RETRY_COOLDOWN_MS;
          return null;
        })
        .catch(() => {
          potRetryAfterMs = Date.now() + DEFAULT_POT_RETRY_COOLDOWN_MS;
          return null;
        })
        .finally(() => {
          inFlightPotPromise = null;
        });
    }

    const pot = await inFlightPotPromise;
    if (!pot) {
      return null;
    }

    if (!anonPotClientPromise) {
      anonPotClientPromise = innertubeFactory({
        retrievePlayer: true,
        poToken: pot.poToken,
        visitorData: pot.visitorData,
      }).catch((err) => {
        anonPotClientPromise = null;
        throw err;
      });
    }

    return anonPotClientPromise;
  }

  if (options.warmPotInBackground && potFetcher) {
    void getAnonPotClient().catch(() => {});
  }

  async function attemptResolve(
    yt: FastInnertubeLike,
    sourceId: string,
    clientType: FastStreamClientType,
    label: "anon" | "auth" | "anon+pot",
    reasons: string[]
  ): Promise<DirectStreamInfo | null> {
    try {
      const info = await yt.getBasicInfo(sourceId, { client: clientType });
      const status = info?.playability_status?.status;
      if (status !== "OK") {
        const rawReason = info?.playability_status?.reason;
        const reason =
          typeof rawReason === "string"
            ? rawReason.replace(/\s+/g, " ").trim().slice(0, 80)
            : "";
        reasons.push(
          `${label}:${clientType}=${status ?? "UNKNOWN"}${reason ? `:${reason}` : ""}`
        );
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

    const tryPotClients = async (): Promise<DirectStreamInfo | null> => {
      if (!potFetcher) {
        return null;
      }
      let potClient: FastInnertubeLike | null = null;
      try {
        potClient = await getAnonPotClient();
      } catch (error) {
        const msg = error instanceof Error ? error.message.split("\n")[0] : "init-error";
        reasons.push(`anon+pot=err(${msg})`);
        return null;
      }
      if (!potClient) {
        reasons.push("anon+pot=unavailable");
        return null;
      }

      for (const clientType of ["MWEB", "WEB", "WEB_EMBEDDED", "YTMUSIC"] as const) {
        const hit = await attemptResolve(potClient, trimmedId, clientType, "anon+pot", reasons);
        if (hit) {
          if (shouldLog) {
            console.log(
              `[fastStream] ${trimmedId} hit via anon+pot:${clientType} (${hit.formatId ?? "?"} ${hit.abr ?? "?"}kbps) in ${Date.now() - startedAt}ms`
            );
          }
          return hit;
        }
      }
      return null;
    };

    const work = (async (): Promise<DirectStreamInfo | null> => {
      const maybeAuthPromise = getAuthPlayerClient();

      if (maybeAuthPromise) {
        // When web cookies are configured (e.g. cloud datacenter IPs), prefer
        // authenticated YTMUSIC / TV / WEB first — never send web cookies to IOS / ANDROID_VR.
        let attemptedAuth = false;
        let allAuthDead = false;

        if (Date.now() >= authCooldownUntil) {
          let authClient: FastInnertubeLike | null = null;
          try {
            authClient = await maybeAuthPromise;
          } catch (error) {
            const msg = error instanceof Error ? error.message.split("\n")[0] : "init-error";
            reasons.push(`auth=err(${msg})`);
          }

          if (authClient) {
            const authClients: readonly FastStreamClientType[] = ["YTMUSIC", "TV", "WEB"];
            const authReasonsStart = reasons.length;
            attemptedAuth = true;
            for (const clientType of authClients) {
              const hit = await attemptResolve(authClient, trimmedId, clientType, "auth", reasons);
              if (hit) {
                if (shouldLog) {
                  console.log(
                    `[fastStream] ${trimmedId} hit via auth:${clientType} (${hit.formatId ?? "?"} ${hit.abr ?? "?"}kbps) in ${Date.now() - startedAt}ms`
                  );
                }
                return hit;
              }
            }
            const authReasons = reasons.slice(authReasonsStart);
            allAuthDead =
              authReasons.length === authClients.length &&
              authReasons.every((entry) => /=(LOGIN_REQUIRED|UNPLAYABLE)(:|$)/.test(entry));
          }
        } else {
          reasons.push("auth=cooldown");
        }

        const potHit = await tryPotClients();
        if (potHit) {
          if (attemptedAuth && allAuthDead && authCooldownMs > 0) {
            authCooldownUntil = Date.now() + authCooldownMs;
          }
          return potHit;
        }

        let anonMobile: FastInnertubeLike | null = null;
        try {
          anonMobile = await getAnonMobileClient();
        } catch (error) {
          const msg = error instanceof Error ? error.message.split("\n")[0] : "init-error";
          reasons.push(`anonMobile=err(${msg})`);
        }

        if (anonMobile) {
          for (const clientType of ["ANDROID_VR", "IOS"] as const) {
            const hit = await attemptResolve(anonMobile, trimmedId, clientType, "anon", reasons);
            if (hit) {
              if (attemptedAuth && allAuthDead && authCooldownMs > 0) {
                authCooldownUntil = Date.now() + authCooldownMs;
              }
              if (shouldLog) {
                console.log(
                  `[fastStream] ${trimmedId} hit via anon:${clientType} (${hit.formatId ?? "?"} ${hit.abr ?? "?"}kbps) in ${Date.now() - startedAt}ms`
                );
              }
              return hit;
            }
          }
        }

        return null;
      }

      // No cookies configured: try lightweight anonymous mobile clients first,
      // then anon+pot (BotGuard), then anon:YTMUSIC with player.
      let anonMobile: FastInnertubeLike | null = null;
      try {
        anonMobile = await getAnonMobileClient();
      } catch (error) {
        const msg = error instanceof Error ? error.message.split("\n")[0] : "init-error";
        reasons.push(`anonMobile=err(${msg})`);
        if (!potFetcher) {
          return null;
        }
      }

      if (anonMobile) {
        for (const clientType of ["ANDROID_VR", "IOS"] as const) {
          const hit = await attemptResolve(anonMobile, trimmedId, clientType, "anon", reasons);
          if (hit) {
            if (shouldLog) {
              console.log(
                `[fastStream] ${trimmedId} hit via anon:${clientType} (${hit.formatId ?? "?"} ${hit.abr ?? "?"}kbps) in ${Date.now() - startedAt}ms`
              );
            }
            return hit;
          }
        }
      }

      const potHit = await tryPotClients();
      if (potHit) {
        return potHit;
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
