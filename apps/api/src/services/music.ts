import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import { promisify } from "node:util";
import {
  type ArtistCandidate,
  type ExploreMoodResponse,
  type ExploreOverviewResponse,
  type ExploreRegion,
  type ExternalCollectionDetail,
  type ExternalCollectionKind,
  MAX_IMPORT_PLAYLIST_TRACKS,
  STREAM_UNAVAILABLE,
  type SearchCandidate,
  type SearchCollectionCandidate,
  extractYouTubePlaylistId,
  extractYouTubeVideoId,
} from "@musound/shared";
import { LRUCache } from "lru-cache";
import type { Env } from "../lib/env.js";
import { parseByteRange } from "./storage.js";
import {
  createFastInnerTubeStreamResolver,
  createProxiedFetch,
  redactProxyUrl,
} from "./fastStream.js";
import {
  type RapidApiYoutubeConfig,
  isValidDownloadedAudioBuffer,
  resolveRapidApiYoutubeAudio,
} from "./rapidApiYoutube.js";
import {
  type ArtistProfile,
  type DiscoveryPool,
  type MetadataProvider,
  type SearchCatalogOptions,
  type SearchCatalogResult,
  YouTubeMusicInnerTubeClient,
  getFallbackSuggestedArtists,
} from "./ytMusicMetadata.js";

const DIRECT_STREAM_CACHE_MAX_ITEMS = 200;
const DIRECT_STREAM_CACHE_TTL_MS = 15 * 60 * 1000;
const RELATED_CACHE_MAX_ITEMS = 200;
const RELATED_CACHE_TTL_MS = 30 * 60 * 1000;
const IOS_STREAM_CACHE_MAX_ITEMS = 15;
const IOS_STREAM_CACHE_TTL_MS = 20 * 60 * 1000;
const DIRECT_DOWNLOAD_CHUNK_BYTES = 8 * 1024 * 1024;
const DEFAULT_STREAM_CHUNK_BYTES = 10 * 1024 * 1024;
const MIN_STREAM_CHUNK_BYTES = 256 * 1024;
const DEFAULT_SEFC_INITIAL_DELAY_MS = 2_000;
const DEFAULT_SEFC_RETRY_DELAY_MS = 1_500;
const DEFAULT_SEFC_MAX_ELAPSED_MS = 6_000;
const DEFAULT_FAST_STREAM_COOLDOWN_MS = 5 * 60 * 1000;
const DEFAULT_UNAVAILABLE_STREAM_CACHE_TTL_MS = 60_000;
const RAPIDAPI_CACHE_MAX_ITEMS = 10;
const RAPIDAPI_CACHE_TTL_MS = 20 * 60 * 1000;
const MAX_RAPIDAPI_AUDIO_BYTES = 50 * 1024 * 1024;
const RELATED_FETCH_COUNT = 25;
const DEFAULT_RELATED_LIMIT = 10;

function parseContentRangeTotal(header: string | null): number | undefined {
  if (!header) {
    return undefined;
  }
  const match = /^bytes\s+\d+-\d+\/(\d+)$/i.exec(header.trim());
  if (!match) {
    return undefined;
  }
  const total = Number(match[1]);
  return Number.isSafeInteger(total) && total > 0 ? total : undefined;
}

function parseContentRangeEnd(header: string | null): number | undefined {
  if (!header) {
    return undefined;
  }
  const match = /^bytes\s+\d+-(\d+)\/(?:\d+|\*)$/i.exec(header.trim());
  if (!match) {
    return undefined;
  }
  const end = Number(match[1]);
  return Number.isSafeInteger(end) && end >= 0 ? end : undefined;
}

function urlHasSefcParam(rawUrl: string): boolean {
  try {
    return new URL(rawUrl).searchParams.get("sefc") === "1";
  } catch {
    return false;
  }
}

function parseHttpChunkSize(raw: unknown): number | undefined {
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0) {
    return undefined;
  }
  return Math.max(MIN_STREAM_CHUNK_BYTES, Math.min(DEFAULT_STREAM_CHUNK_BYTES, Math.floor(raw)));
}

function sleepMs(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new Error("Aborted"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    if (typeof timer.unref === "function") {
      timer.unref();
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new Error("Aborted"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export type UpstreamRangePlan =
  | {
      kind: "bounded";
      upstreamRange: string;
      requestedStart: number;
      requestedEnd?: number;
      chunkEnd: number;
      clientRequestedRange: boolean;
    }
  | {
      kind: "passthrough";
      upstreamRange: string;
      clientRequestedRange: true;
    };

export function computeUpstreamRangePlan(
  rangeHeader: string | undefined,
  contentLength: number | undefined,
  chunkSize = DEFAULT_STREAM_CHUNK_BYTES
): UpstreamRangePlan | "invalid" {
  const effectiveChunk = Math.max(
    MIN_STREAM_CHUNK_BYTES,
    Math.min(DEFAULT_STREAM_CHUNK_BYTES, Math.floor(chunkSize))
  );
  const safeTotal =
    typeof contentLength === "number" && Number.isFinite(contentLength) && contentLength > 0
      ? Math.floor(contentLength)
      : undefined;
  const trimmed = rangeHeader?.trim();
  if (!trimmed) {
    const requestedEnd = safeTotal !== undefined ? safeTotal - 1 : undefined;
    const chunkEnd =
      requestedEnd !== undefined ? Math.min(requestedEnd, effectiveChunk - 1) : effectiveChunk - 1;
    return {
      kind: "bounded",
      upstreamRange: `bytes=0-${chunkEnd}`,
      requestedStart: 0,
      requestedEnd,
      chunkEnd,
      clientRequestedRange: false,
    };
  }

  const match = /^bytes=(\d*)-(\d*)$/i.exec(trimmed);
  if (!match || (match[1] === "" && match[2] === "")) {
    return {
      kind: "passthrough",
      upstreamRange: trimmed,
      clientRequestedRange: true,
    };
  }

  const startStr = match[1] ?? "";
  const endStr = match[2] ?? "";
  if (startStr === "") {
    return {
      kind: "passthrough",
      upstreamRange: trimmed,
      clientRequestedRange: true,
    };
  }

  const start = Number(startStr);
  const parsedEnd = endStr !== "" ? Number(endStr) : undefined;
  if (
    !Number.isSafeInteger(start) ||
    start < 0 ||
    (parsedEnd !== undefined && (!Number.isSafeInteger(parsedEnd) || parsedEnd < start))
  ) {
    return "invalid";
  }

  if (safeTotal !== undefined && start >= safeTotal) {
    return "invalid";
  }

  const requestedEnd =
    parsedEnd !== undefined
      ? safeTotal !== undefined
        ? Math.min(parsedEnd, safeTotal - 1)
        : parsedEnd
      : safeTotal !== undefined
        ? safeTotal - 1
        : undefined;
  const chunkEnd =
    requestedEnd !== undefined
      ? Math.min(requestedEnd, start + effectiveChunk - 1)
      : start + effectiveChunk - 1;

  return {
    kind: "bounded",
    upstreamRange: `bytes=${start}-${chunkEnd}`,
    requestedStart: start,
    requestedEnd,
    chunkEnd,
    clientRequestedRange: true,
  };
}

export const DIRECT_AUDIO_FORMAT_SELECTOR =
  "bestaudio[ext=m4a][protocol=https][format_id!*=drc][abr>=96]/bestaudio[ext=m4a][protocol=https][abr>=96]/bestaudio[ext=webm][protocol=https][format_id!*=drc][abr>=96]/bestaudio[ext=webm][protocol=https][abr>=96]/bestaudio[ext=m4a][protocol=https]/bestaudio[ext=webm][protocol=https]/bestaudio[ext=m4a]/bestaudio";

export const DOWNLOAD_AUDIO_FORMAT_SELECTOR =
  "bestaudio[ext=m4a][format_id!*=drc][abr>=96]/bestaudio[ext=m4a][abr>=96]/bestaudio[ext=webm][format_id!*=drc][abr>=96]/bestaudio[ext=m4a]/bestaudio[abr<=160]/bestaudio";

export function isAppleWebKitAudioClient(userAgent: string | undefined): boolean {
  if (!userAgent) {
    return false;
  }
  if (/\b(iPhone|iPad|iPod)\b/i.test(userAgent)) {
    return true;
  }
  return (
    /\bAppleWebKit\//i.test(userAgent) &&
    /\bSafari\//i.test(userAgent) &&
    !/\b(Chrome|Chromium|CriOS|Edg|OPR|Firefox|FxiOS|Android)\b/i.test(userAgent)
  );
}

const execFileAsync = promisify(execFile);

export class StreamUnavailableError extends Error {
  readonly code = STREAM_UNAVAILABLE;

  constructor(message = "Không thể trích xuất luồng âm thanh từ YouTube lúc này") {
    super(message);
    this.name = "StreamUnavailableError";
  }
}

export interface MusicStreamResult {
  stream: Readable;
  contentType: string;
  contentLength?: number;
  statusCode?: number;
  contentRange?: string;
  acceptRanges?: string;
  cleanup?: () => void;
}

export interface DirectStreamInfo {
  url: string;
  contentType: string;
  contentLength?: number;
  httpHeaders?: Record<string, string>;
  formatId?: string;
  abr?: number;
  acodec?: string;
  protocol?: string;
  extractedAtMs?: number;
  httpChunkSize?: number;
  requiresSefcDelay?: boolean;
}

export interface StreamProxyOptions {
  preferAppleSafeM4a?: boolean;
  skipRapidApi?: boolean;
}

interface PreparedAudioEntry {
  filePath: string;
  fileSizeBytes: number;
  mimeType: string;
}

export interface DownloadedAudioResult {
  mimeType: string;
  fileSizeBytes: number;
  filePath?: string;
}

export interface ResolvedPlaylist {
  playlistId: string;
  title: string;
  description: string | null;
  entries: SearchCandidate[];
  truncated: boolean;
}

export interface StreamProbeInfo {
  contentType: string;
  contentLength?: number;
}

export interface MusicProvider {
  search(query: string): Promise<SearchCandidate[]>;
  searchCatalog?(query: string, options?: SearchCatalogOptions): Promise<SearchCatalogResult>;
  getSearchSuggestions?(query: string, source?: "ytmusic" | "youtube"): Promise<string[]>;
  resolveUrl(url: string): Promise<SearchCandidate>;
  resolvePlaylist(url: string, maxItems?: number): Promise<ResolvedPlaylist>;
  getRelated(sourceId: string, limit?: number): Promise<SearchCandidate[]>;
  getDiscoveryPool?(sourceId: string): Promise<DiscoveryPool>;
  getExploreOverview?(region?: ExploreRegion): Promise<ExploreOverviewResponse>;
  getMoodCategory?(params: string, region?: ExploreRegion): Promise<ExploreMoodResponse>;
  getCollectionDetail?(
    kind: ExternalCollectionKind,
    id: string
  ): Promise<ExternalCollectionDetail>;
  getAlbumsForArtists?(
    seedSourceIds: readonly string[],
    artistNames: readonly string[],
    artistIds?: readonly string[]
  ): Promise<SearchCollectionCandidate[]>;
  getArtistProfile?(
    artistId: string,
    options?: { artistName?: string; region?: ExploreRegion }
  ): Promise<ArtistProfile>;
  searchArtists?(query: string, region?: ExploreRegion): Promise<ArtistCandidate[]>;
  getSuggestedArtists?(
    region: ExploreRegion,
    genreParams?: readonly string[]
  ): Promise<ArtistCandidate[]>;
  getLyrics?(sourceId: string): Promise<string | null>;
  getDirectStreamUrl(
    sourceId: string,
    options?: { skipFastResolver?: boolean }
  ): Promise<DirectStreamInfo>;
  probeStream?(sourceId: string, options?: { skipRapidApi?: boolean }): Promise<StreamProbeInfo>;
  openStreamProxy(
    sourceId: string,
    rangeHeader?: string,
    options?: StreamProxyOptions
  ): Promise<MusicStreamResult>;
  downloadLightweightAudio(sourceId: string, targetPath: string): Promise<DownloadedAudioResult>;
}

interface YtDlpRawEntry {
  _type?: unknown;
  id?: unknown;
  title?: unknown;
  description?: unknown;
  channel?: unknown;
  uploader?: unknown;
  artist?: unknown;
  creator?: unknown;
  duration?: unknown;
  thumbnail?: unknown;
  thumbnails?: Array<{ url?: unknown }>;
  webpage_url?: unknown;
  url?: unknown;
  ext?: unknown;
  format_id?: unknown;
  abr?: unknown;
  acodec?: unknown;
  protocol?: unknown;
  filesize?: unknown;
  filesize_approx?: unknown;
  availability?: unknown;
  http_headers?: Record<string, unknown>;
  downloader_options?: { http_chunk_size?: unknown };
}

interface YtDlpRawPlaylist extends YtDlpRawEntry {
  playlist_count?: unknown;
  entries?: unknown;
}

const UNAVAILABLE_PLAYLIST_TITLE_PATTERN = /^\[(private|deleted|unavailable) video\]$/i;

function isUnavailablePlaylistEntry(entry: YtDlpRawEntry): boolean {
  if (entry._type === "playlist") {
    return true;
  }
  const rawTitle = typeof entry.title === "string" ? entry.title.trim() : "";
  if (UNAVAILABLE_PLAYLIST_TITLE_PATTERN.test(rawTitle)) {
    return true;
  }
  if (entry.availability === "private") {
    return true;
  }
  return false;
}

function extToMimeType(ext: unknown): string {
  const normalized = typeof ext === "string" ? ext.trim().toLowerCase() : "";
  switch (normalized) {
    case "m4a":
    case "mp4":
      return "audio/mp4";
    case "webm":
      return "audio/webm";
    case "mp3":
      return "audio/mpeg";
    case "opus":
    case "ogg":
      return "audio/ogg";
    case "wav":
      return "audio/wav";
    default:
      return "audio/mp4";
  }
}

function mimeTypeToExt(mimeType: string): string {
  const normalized = mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
  switch (normalized) {
    case "audio/mp4":
    case "audio/m4a":
    case "audio/aac":
      return ".m4a";
    case "audio/webm":
      return ".webm";
    case "audio/ogg":
    case "audio/opus":
      return ".ogg";
    case "audio/mpeg":
      return ".mp3";
    case "audio/wav":
      return ".wav";
    default:
      return ".m4a";
  }
}

function normalizeAudioMime(headerMime: string | null | undefined, fallback: string): string {
  const trimmed = headerMime?.split(";")[0]?.trim().toLowerCase();
  if (trimmed && trimmed.startsWith("audio/")) {
    return trimmed;
  }
  return fallback;
}

function pickThumbnailUrl(entry: YtDlpRawEntry, sourceId: string): string | null {
  if (typeof entry.thumbnail === "string" && entry.thumbnail.trim()) {
    return entry.thumbnail.trim();
  }
  if (Array.isArray(entry.thumbnails)) {
    for (let i = entry.thumbnails.length - 1; i >= 0; i--) {
      const candidate = entry.thumbnails[i]?.url;
      if (typeof candidate === "string" && candidate.trim()) {
        return candidate.trim();
      }
    }
  }
  return `https://i.ytimg.com/vi/${encodeURIComponent(sourceId)}/hqdefault.jpg`;
}

function normalizeYtDlpCandidate(entry: YtDlpRawEntry): SearchCandidate | null {
  const rawId = typeof entry.id === "string" ? entry.id.trim() : "";
  if (!rawId) {
    return null;
  }

  const rawTitle = typeof entry.title === "string" ? entry.title.trim() : "";
  const title = rawTitle || "Bài hát YouTube";

  const rawArtist =
    (typeof entry.artist === "string" && entry.artist.trim()) ||
    (typeof entry.channel === "string" && entry.channel.trim()) ||
    (typeof entry.uploader === "string" && entry.uploader.trim()) ||
    (typeof entry.creator === "string" && entry.creator.trim()) ||
    "YouTube";

  const durationSec =
    typeof entry.duration === "number" && Number.isFinite(entry.duration) && entry.duration > 0
      ? Math.round(entry.duration)
      : 0;

  const rawWebUrl = typeof entry.webpage_url === "string" ? entry.webpage_url.trim() : "";
  const fallbackWebUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(rawId)}`;
  let webpageUrl = fallbackWebUrl;
  if (rawWebUrl) {
    try {
      const parsed = new URL(rawWebUrl);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        webpageUrl = parsed.toString();
      }
    } catch {
      webpageUrl = fallbackWebUrl;
    }
  }

  return {
    sourceId: rawId,
    title,
    artist: rawArtist,
    durationSec,
    thumbnailUrl: pickThumbnailUrl(entry, rawId),
    webpageUrl,
  };
}

function sanitizeHeaders(raw: Record<string, unknown> | undefined): Record<string, string> {
  const headers: Record<string, string> = {};
  if (!raw) {
    return headers;
  }
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === "string" && value.trim()) {
      headers[key] = value;
    }
  }
  return headers;
}

async function resolveDownloadedFilePath(
  stdout: string,
  baseTarget: string,
  fallbackTarget: string
): Promise<string> {
  const lines = stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const printedPath = lines.length > 0 ? lines[lines.length - 1] : undefined;

  if (printedPath) {
    const candidate = path.resolve(printedPath);
    try {
      const stat = await fsp.stat(candidate);
      if (stat.isFile()) {
        return candidate;
      }
    } catch {
      // Fallback to directory scan below
    }
  }

  const dir = path.dirname(baseTarget);
  const prefix = path.basename(baseTarget);
  try {
    const entries = await fsp.readdir(dir);
    const match = entries.find(
      (entry) => entry === prefix || entry.startsWith(`${prefix}.`)
    );
    if (match) {
      return path.join(dir, match);
    }
  } catch {
    // Fallback to original path
  }

  return fallbackTarget;
}

export class YouTubeMusicProvider implements MusicProvider {
  private readonly ytdlpPath: string;
  private readonly ffmpegPath: string;
  private readonly timeoutMs: number;
  private readonly cookiesFile?: string;
  private readonly playerClients?: string;
  private readonly potProviderUrl?: string;
  private readonly proxyUrl?: string;
  private readonly customFetch?: typeof fetch;
  private readonly customRunYtDlp?: (args: string[]) => Promise<string>;
  private readonly customRunFfmpeg?: (args: string[]) => Promise<void>;
  private readonly fastDirectStreamResolver?: (
    sourceId: string
  ) => Promise<DirectStreamInfo | null>;
  private readonly sefcInitialDelayMs: number;
  private readonly sefcRetryDelayMs: number;
  private readonly sefcMaxElapsedMs: number;
  private readonly fastStreamCooldownMs: number;
  private fastStreamCooldownUntil = 0;
  private readonly unavailableStreamCacheTtlMs: number;
  private readonly youtubeServerStreamEnabled: boolean;
  private readonly rapidApiConfig?: RapidApiYoutubeConfig;
  private readonly rapidApiCacheDir: string;
  private readonly iosStreamCacheDir: string;
  private readonly directStreamCache: LRUCache<string, DirectStreamInfo>;
  private readonly unavailableStreamCache: LRUCache<string, string>;
  private readonly relatedCache: LRUCache<string, SearchCandidate[]>;
  private readonly preparedM4aCache: LRUCache<string, PreparedAudioEntry>;
  private readonly rapidApiCache: LRUCache<string, PreparedAudioEntry>;
  private readonly inFlightDirectStreams = new Map<string, Promise<DirectStreamInfo>>();
  private readonly inFlightYtDlpStreams = new Map<string, Promise<DirectStreamInfo>>();
  private readonly fastResolvedSourceIds = new Set<string>();
  private readonly inFlightPreparedM4a = new Map<string, Promise<PreparedAudioEntry>>();
  private readonly inFlightRapidApi = new Map<string, Promise<PreparedAudioEntry>>();

  constructor(options?: {
    ytdlpPath?: string;
    ffmpegPath?: string;
    timeoutMs?: number;
    streamCacheTtlMs?: number;
    relatedCacheTtlMs?: number;
    iosStreamCacheDir?: string;
    iosStreamCacheMaxItems?: number;
    iosStreamCacheTtlMs?: number;
    cookiesFile?: string;
    playerClients?: string;
    potProviderUrl?: string;
    proxyUrl?: string;
    fetchImpl?: typeof fetch;
    runYtDlp?: (args: string[]) => Promise<string>;
    runFfmpeg?: (args: string[]) => Promise<void>;
    fastDirectStreamResolver?: (sourceId: string) => Promise<DirectStreamInfo | null>;
    sefcInitialDelayMs?: number;
    sefcRetryDelayMs?: number;
    sefcMaxElapsedMs?: number;
    fastStreamCooldownMs?: number;
    unavailableStreamCacheTtlMs?: number;
    youtubeServerStreamEnabled?: boolean;
    rapidApiConfig?: RapidApiYoutubeConfig;
    rapidApiCacheDir?: string;
  }) {
    const isTest = process.env.NODE_ENV === "test";
    this.ytdlpPath = options?.ytdlpPath?.trim() || "yt-dlp";
    this.ffmpegPath = options?.ffmpegPath?.trim() || "ffmpeg";
    this.timeoutMs = options?.timeoutMs ?? 45_000;
    this.cookiesFile = options?.cookiesFile?.trim() || undefined;
    this.playerClients = options?.playerClients?.trim() || undefined;
    this.potProviderUrl = options?.potProviderUrl?.trim() || undefined;
    this.proxyUrl = options?.proxyUrl?.trim() || undefined;
    this.customFetch = options?.fetchImpl ?? createProxiedFetch(this.proxyUrl);
    this.customRunYtDlp = options?.runYtDlp;
    this.customRunFfmpeg = options?.runFfmpeg;
    this.fastDirectStreamResolver = options?.fastDirectStreamResolver;
    this.sefcInitialDelayMs =
      options?.sefcInitialDelayMs ?? (isTest ? 0 : DEFAULT_SEFC_INITIAL_DELAY_MS);
    this.sefcRetryDelayMs =
      options?.sefcRetryDelayMs ?? (isTest ? 0 : DEFAULT_SEFC_RETRY_DELAY_MS);
    this.sefcMaxElapsedMs =
      options?.sefcMaxElapsedMs ?? (isTest ? 0 : DEFAULT_SEFC_MAX_ELAPSED_MS);
    this.fastStreamCooldownMs =
      options?.fastStreamCooldownMs ?? (isTest ? 0 : DEFAULT_FAST_STREAM_COOLDOWN_MS);
    this.unavailableStreamCacheTtlMs = Math.max(
      0,
      Math.floor(
        options?.unavailableStreamCacheTtlMs ??
          (isTest ? 0 : DEFAULT_UNAVAILABLE_STREAM_CACHE_TTL_MS)
      )
    );
    this.youtubeServerStreamEnabled = options?.youtubeServerStreamEnabled ?? true;
    this.rapidApiConfig = options?.rapidApiConfig?.apiKey?.trim()
      ? options.rapidApiConfig
      : undefined;
    this.rapidApiCacheDir =
      options?.rapidApiCacheDir?.trim() || path.join(os.tmpdir(), "musound-rapidapi-audio");
    this.iosStreamCacheDir =
      options?.iosStreamCacheDir?.trim() || path.join(os.tmpdir(), "musound-ios-stream");
    this.directStreamCache = new LRUCache<string, DirectStreamInfo>({
      max: DIRECT_STREAM_CACHE_MAX_ITEMS,
      ttl: options?.streamCacheTtlMs ?? DIRECT_STREAM_CACHE_TTL_MS,
    });
    this.unavailableStreamCache = new LRUCache<string, string>({
      max: DIRECT_STREAM_CACHE_MAX_ITEMS,
      ttl: Math.max(1, this.unavailableStreamCacheTtlMs),
    });
    this.relatedCache = new LRUCache<string, SearchCandidate[]>({
      max: RELATED_CACHE_MAX_ITEMS,
      ttl: options?.relatedCacheTtlMs ?? RELATED_CACHE_TTL_MS,
    });
    this.preparedM4aCache = new LRUCache<string, PreparedAudioEntry>({
      max: options?.iosStreamCacheMaxItems ?? IOS_STREAM_CACHE_MAX_ITEMS,
      ttl: options?.iosStreamCacheTtlMs ?? IOS_STREAM_CACHE_TTL_MS,
      dispose: (value) => {
        void fsp.rm(value.filePath, { force: true }).catch(() => {});
      },
    });
    this.rapidApiCache = new LRUCache<string, PreparedAudioEntry>({
      max: RAPIDAPI_CACHE_MAX_ITEMS,
      ttl: RAPIDAPI_CACHE_TTL_MS,
      dispose: (value) => {
        void fsp.rm(value.filePath, { force: true }).catch(() => {});
      },
    });
  }

  private shouldRunFfmpegForCache(): boolean {
    return Boolean(this.customRunFfmpeg) || !this.customRunYtDlp;
  }

  private async runFfmpeg(args: string[]): Promise<void> {
    if (this.customRunFfmpeg) {
      await this.customRunFfmpeg(args);
      return;
    }
    await execFileAsync(this.ffmpegPath, args, {
      maxBuffer: 8 * 1024 * 1024,
      timeout: 60_000,
    });
  }

  private fetchUpstream(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    return (this.customFetch ?? globalThis.fetch)(input, init);
  }

  private sanitizeProxySecret(text: string): string {
    return this.proxyUrl ? text.split(this.proxyUrl).join(redactProxyUrl(this.proxyUrl)) : text;
  }

  private buildExtraYtDlpArgs(options?: { omitCookies?: boolean }): string[] {
    const extra: string[] = [];
    if (!options?.omitCookies && this.cookiesFile) {
      extra.push("--cookies", this.cookiesFile);
      extra.push("--extractor-args", "youtubetab:skip=authcheck");
    }
    if (this.playerClients) {
      extra.push("--extractor-args", `youtube:player_client=${this.playerClients}`);
    }
    if (this.potProviderUrl) {
      extra.push("--extractor-args", `youtubepot-bgutilhttp:base_url=${this.potProviderUrl}`);
    }
    if (this.proxyUrl) {
      extra.push("--proxy", this.proxyUrl);
    }
    return extra;
  }

  private async execYtDlpOnce(fullArgs: string[]): Promise<string> {
    if (this.customRunYtDlp) {
      return this.customRunYtDlp(fullArgs);
    }
    const { stdout } = await execFileAsync(this.ytdlpPath, fullArgs, {
      maxBuffer: 16 * 1024 * 1024,
      timeout: this.timeoutMs,
    });
    return stdout;
  }

  private formatYtDlpError(error: unknown): string {
    const rawStderr =
      typeof error === "object" &&
      error !== null &&
      typeof (error as { stderr?: unknown }).stderr === "string"
        ? (error as { stderr: string }).stderr
        : "";
    const stderrLines = rawStderr
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    const stderrErrorLine = stderrLines.find((line) => line.startsWith("ERROR:"));
    const wasKilled =
      typeof error === "object" &&
      error !== null &&
      (error as { killed?: unknown }).killed === true;
    const stderrDetail =
      stderrErrorLine ||
      (stderrLines.length > 0 ? stderrLines[stderrLines.length - 1] : undefined) ||
      (wasKilled ? `yt-dlp timed out after ${this.timeoutMs}ms` : undefined) ||
      (error instanceof Error ? error.message.split("\n")[0] : "yt-dlp execution failed");
    return this.sanitizeProxySecret(stderrDetail);
  }

  private async runYtDlp(args: string[]): Promise<string> {
    const tryOnce = async (omitCookies: boolean): Promise<string> => {
      const extraArgs = this.buildExtraYtDlpArgs({ omitCookies });
      const fullArgs = extraArgs.length > 0 ? [...extraArgs, ...args] : args;
      return this.execYtDlpOnce(fullArgs);
    };

    try {
      return await tryOnce(false);
    } catch (error) {
      if (error instanceof StreamUnavailableError) {
        throw error;
      }
      const firstDetail = this.formatYtDlpError(error);
      const shouldRetryWithoutCookies =
        Boolean(this.cookiesFile) &&
        /This content isn['’]t available|Sign in to confirm|cookies are no longer valid/i.test(
          firstDetail
        );
      if (shouldRetryWithoutCookies) {
        if (process.env.NODE_ENV !== "test") {
          console.warn("[yt-dlp] retrying without cookies after auth/availability error");
        }
        try {
          return await tryOnce(true);
        } catch (retryError) {
          if (retryError instanceof StreamUnavailableError) {
            throw retryError;
          }
          const retryDetail = this.formatYtDlpError(retryError);
          if (process.env.NODE_ENV !== "test") {
            console.error(`[yt-dlp] failed (without cookies): ${retryDetail}`);
          }
          throw new StreamUnavailableError(
            `Không thể kết nối nguồn phát YouTube (${retryDetail})`
          );
        }
      }
      if (process.env.NODE_ENV !== "test") {
        console.error(`[yt-dlp] failed: ${firstDetail}`);
      }
      throw new StreamUnavailableError(
        `Không thể kết nối nguồn phát YouTube (${firstDetail})`
      );
    }
  }

  async search(query: string): Promise<SearchCandidate[]> {
    const trimmed = query.trim();
    if (!trimmed) {
      return [];
    }

    const stdout = await this.runYtDlp([
      "--dump-json",
      "--flat-playlist",
      "--no-warnings",
      "--skip-download",
      `ytsearch10:${trimmed}`,
    ]);

    const candidates: SearchCandidate[] = [];
    for (const line of stdout.split(/\r?\n/)) {
      const trimmedLine = line.trim();
      if (!trimmedLine) {
        continue;
      }
      try {
        const parsed = JSON.parse(trimmedLine) as YtDlpRawEntry;
        const normalized = normalizeYtDlpCandidate(parsed);
        if (normalized) {
          candidates.push(normalized);
        }
      } catch {
        // Ignore non-JSON diagnostic lines
      }
    }
    return candidates;
  }

  async resolveUrl(url: string): Promise<SearchCandidate> {
    const videoId = extractYouTubeVideoId(url);
    const targetUrl = videoId
      ? `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`
      : url.trim();

    const stdout = await this.runYtDlp([
      "--dump-single-json",
      "--no-playlist",
      "--no-warnings",
      "--skip-download",
      targetUrl,
    ]);

    let parsed: YtDlpRawEntry;
    try {
      parsed = JSON.parse(stdout) as YtDlpRawEntry;
    } catch {
      throw new StreamUnavailableError("Không thể đọc metadata từ đường dẫn YouTube này");
    }

    const normalized = normalizeYtDlpCandidate(parsed);
    if (!normalized) {
      throw new StreamUnavailableError("Không tìm thấy thông tin bài hát từ đường dẫn YouTube này");
    }
    return normalized;
  }

  async resolvePlaylist(
    url: string,
    maxItems = MAX_IMPORT_PLAYLIST_TRACKS
  ): Promise<ResolvedPlaylist> {
    const playlistId = extractYouTubePlaylistId(url);
    if (!playlistId) {
      throw new StreamUnavailableError(
        "Đường dẫn playlist YouTube không hợp lệ. Hãy dán link playlist từ YouTube hoặc YouTube Music."
      );
    }

    const safeLimit = Math.max(1, Math.min(Math.floor(maxItems), MAX_IMPORT_PLAYLIST_TRACKS));
    const targetUrl = `https://www.youtube.com/playlist?list=${encodeURIComponent(playlistId)}`;
    const stdout = await this.runYtDlp([
      "--flat-playlist",
      "--dump-single-json",
      "--no-warnings",
      "--skip-download",
      "--playlist-end",
      String(safeLimit + 1),
      targetUrl,
    ]);

    let parsed: YtDlpRawPlaylist;
    try {
      parsed = JSON.parse(stdout) as YtDlpRawPlaylist;
    } catch {
      throw new StreamUnavailableError("Không thể đọc metadata từ playlist YouTube này");
    }

    if (!parsed || !Array.isArray(parsed.entries)) {
      throw new StreamUnavailableError("Không tìm thấy danh sách bài hát trong playlist YouTube này");
    }

    const rawEntries = parsed.entries as YtDlpRawEntry[];
    const playlistCount =
      typeof parsed.playlist_count === "number" && Number.isFinite(parsed.playlist_count)
        ? parsed.playlist_count
        : null;

    const validEntries: SearchCandidate[] = [];
    for (const entry of rawEntries) {
      if (!entry || typeof entry !== "object" || isUnavailablePlaylistEntry(entry)) {
        continue;
      }
      const normalized = normalizeYtDlpCandidate(entry);
      if (normalized) {
        validEntries.push(normalized);
      }
    }

    const truncated =
      validEntries.length > safeLimit ||
      (playlistCount !== null && playlistCount > rawEntries.length);

    const title =
      typeof parsed.title === "string" && parsed.title.trim()
        ? parsed.title.trim()
        : "Playlist YouTube";
    const description =
      typeof parsed.description === "string" && parsed.description.trim()
        ? parsed.description.trim()
        : null;

    return {
      playlistId: typeof parsed.id === "string" && parsed.id.trim() ? parsed.id.trim() : playlistId,
      title,
      description,
      entries: validEntries.slice(0, safeLimit),
      truncated,
    };
  }

  async getRelated(sourceId: string, limit = DEFAULT_RELATED_LIMIT): Promise<SearchCandidate[]> {
    const normalizedId = sourceId.trim();
    if (!normalizedId) {
      return [];
    }

    const safeLimit = Math.max(1, Math.min(RELATED_FETCH_COUNT, Math.floor(limit) || DEFAULT_RELATED_LIMIT));
    const cached = this.relatedCache.get(normalizedId);
    if (cached) {
      return cached.slice(0, safeLimit);
    }

    const radioUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(normalizedId)}&list=RD${encodeURIComponent(normalizedId)}`;
    const stdout = await this.runYtDlp([
      "--dump-json",
      "--flat-playlist",
      "--playlist-end",
      String(RELATED_FETCH_COUNT),
      "--no-warnings",
      "--skip-download",
      radioUrl,
    ]);

    const seen = new Set<string>([normalizedId]);
    const candidates: SearchCandidate[] = [];
    for (const line of stdout.split(/\r?\n/)) {
      const trimmedLine = line.trim();
      if (!trimmedLine) {
        continue;
      }
      try {
        const parsed = JSON.parse(trimmedLine) as YtDlpRawEntry;
        const normalized = normalizeYtDlpCandidate(parsed);
        if (normalized && !seen.has(normalized.sourceId)) {
          seen.add(normalized.sourceId);
          candidates.push(normalized);
        }
      } catch {
        // Ignore non-JSON diagnostic lines
      }
    }

    this.relatedCache.set(normalizedId, candidates);
    return candidates.slice(0, safeLimit);
  }

  async getDirectStreamUrl(
    sourceId: string,
    options?: { skipFastResolver?: boolean }
  ): Promise<DirectStreamInfo> {
    if (options?.skipFastResolver) {
      if (this.fastResolvedSourceIds.has(sourceId)) {
        this.directStreamCache.delete(sourceId);
        this.fastResolvedSourceIds.delete(sourceId);
      } else {
        const cached = this.directStreamCache.get(sourceId);
        if (cached) {
          return cached;
        }
      }

      const inFlightYtDlp = this.inFlightYtDlpStreams.get(sourceId);
      if (inFlightYtDlp) {
        return inFlightYtDlp;
      }

      const task = this.extractDirectStreamUrlViaYtDlp(sourceId).finally(() => {
        if (this.inFlightYtDlpStreams.get(sourceId) === task) {
          this.inFlightYtDlpStreams.delete(sourceId);
        }
      });
      this.inFlightYtDlpStreams.set(sourceId, task);
      return task;
    }

    const cached = this.directStreamCache.get(sourceId);
    if (cached) {
      return cached;
    }

    const inFlight = this.inFlightDirectStreams.get(sourceId);
    if (inFlight) {
      return inFlight;
    }

    const task = this.extractDirectStreamUrl(sourceId).finally(() => {
      if (this.inFlightDirectStreams.get(sourceId) === task) {
        this.inFlightDirectStreams.delete(sourceId);
      }
    });
    this.inFlightDirectStreams.set(sourceId, task);
    return task;
  }

  private async waitForSefcReady(
    direct: DirectStreamInfo,
    signal?: AbortSignal
  ): Promise<void> {
    if (
      !direct.requiresSefcDelay ||
      direct.extractedAtMs === undefined ||
      this.sefcInitialDelayMs <= 0
    ) {
      return;
    }
    const remaining = direct.extractedAtMs + this.sefcInitialDelayMs - Date.now();
    if (remaining > 0) {
      await sleepMs(remaining, signal);
    }
  }

  private async extractDirectStreamUrl(sourceId: string): Promise<DirectStreamInfo> {
    if (this.unavailableStreamCacheTtlMs > 0) {
      const cachedErr = this.unavailableStreamCache.get(sourceId);
      if (cachedErr) {
        throw new StreamUnavailableError(cachedErr);
      }
    }

    if (this.fastDirectStreamResolver && Date.now() >= this.fastStreamCooldownUntil) {
      try {
        const fastInfo = await this.fastDirectStreamResolver(sourceId);
        if (fastInfo) {
          this.unavailableStreamCache.delete(sourceId);
          this.directStreamCache.set(sourceId, fastInfo);
          this.fastResolvedSourceIds.add(sourceId);
          return fastInfo;
        }
      } catch {
        // Fail-open to yt-dlp fallback below
      }
    }

    try {
      const info = await this.extractDirectStreamUrlViaYtDlp(sourceId);
      this.unavailableStreamCache.delete(sourceId);
      return info;
    } catch (error) {
      if (error instanceof StreamUnavailableError && this.unavailableStreamCacheTtlMs > 0) {
        this.unavailableStreamCache.set(sourceId, error.message);
      }
      throw error;
    }
  }

  private async extractDirectStreamUrlViaYtDlp(sourceId: string): Promise<DirectStreamInfo> {
    const startedAt = Date.now();
    const targetUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(sourceId)}`;
    const stdout = await this.runYtDlp([
      "-f",
      DIRECT_AUDIO_FORMAT_SELECTOR,
      "--no-check-formats",
      "--dump-single-json",
      "--no-playlist",
      "--no-warnings",
      "--skip-download",
      targetUrl,
    ]);

    let parsed: YtDlpRawEntry;
    try {
      parsed = JSON.parse(stdout) as YtDlpRawEntry;
    } catch {
      throw new StreamUnavailableError();
    }

    const directUrl = typeof parsed.url === "string" ? parsed.url.trim() : "";
    if (!directUrl) {
      throw new StreamUnavailableError();
    }

    const rawLength =
      typeof parsed.filesize === "number" && parsed.filesize > 0
        ? parsed.filesize
        : typeof parsed.filesize_approx === "number" && parsed.filesize_approx > 0
          ? parsed.filesize_approx
          : undefined;

    const info: DirectStreamInfo = {
      url: directUrl,
      contentType: extToMimeType(parsed.ext),
      contentLength: rawLength,
      httpHeaders: sanitizeHeaders(parsed.http_headers),
      formatId: typeof parsed.format_id === "string" && parsed.format_id.trim() ? parsed.format_id.trim() : undefined,
      abr: typeof parsed.abr === "number" && Number.isFinite(parsed.abr) && parsed.abr > 0 ? parsed.abr : undefined,
      acodec: typeof parsed.acodec === "string" && parsed.acodec.trim() ? parsed.acodec.trim() : undefined,
      protocol: typeof parsed.protocol === "string" && parsed.protocol.trim() ? parsed.protocol.trim() : undefined,
      extractedAtMs: Date.now(),
      httpChunkSize: parseHttpChunkSize(parsed.downloader_options?.http_chunk_size),
      requiresSefcDelay: urlHasSefcParam(directUrl),
    };
    this.fastResolvedSourceIds.delete(sourceId);
    this.directStreamCache.set(sourceId, info);
    if (process.env.NODE_ENV !== "test") {
      console.log(
        `[stream] ${sourceId} resolved via yt-dlp (${info.formatId ?? "?"} ${info.abr ?? "?"}kbps) in ${Date.now() - startedAt}ms`
      );
    }
    return info;
  }

  async probeStream(
    sourceId: string,
    options?: { skipRapidApi?: boolean }
  ): Promise<StreamProbeInfo> {
    if (!this.youtubeServerStreamEnabled) {
      if (options?.skipRapidApi) {
        throw new StreamUnavailableError(
          "Video dài trên 15 phút phát trực tiếp qua trình phát YouTube."
        );
      }
      if (!this.rapidApiConfig) {
        throw new StreamUnavailableError();
      }
      const prepared = await this.ensureRapidApiAudio(sourceId);
      return { contentType: prepared.mimeType, contentLength: prepared.fileSizeBytes };
    }

    const maxAttempts = 2;
    let skipFastResolver = false;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const direct = await this.getDirectStreamUrl(
        sourceId,
        skipFastResolver ? { skipFastResolver: true } : undefined
      );
      const wasFastResolved = this.fastResolvedSourceIds.has(sourceId);
      await this.waitForSefcReady(direct).catch(() => {});
      let upstream: Response | null = null;
      try {
        upstream = await this.fetchUpstream(direct.url, {
          method: "HEAD",
          headers: { ...direct.httpHeaders },
        });
        if (upstream.status === 405) {
          upstream.body?.cancel().catch(() => {});
          upstream = await this.fetchUpstream(direct.url, {
            method: "GET",
            headers: { ...direct.httpHeaders, Range: "bytes=0-0" },
          });
        }
      } catch {
        upstream = null;
      }

      if (upstream && upstream.ok) {
        const upstreamContentType = upstream.headers.get("content-type")?.trim();
        const contentType =
          upstreamContentType && upstreamContentType.startsWith("audio/")
            ? upstreamContentType
            : direct.contentType;
        const contentRange = upstream.headers.get("content-range");
        let parsedLen: number | undefined;
        if (contentRange) {
          const match = /\/(\d+)$/.exec(contentRange.trim());
          if (match) {
            parsedLen = Number(match[1]);
          }
        }
        if (parsedLen === undefined) {
          const headerLen = upstream.headers.get("content-length");
          parsedLen = headerLen ? Number(headerLen) : direct.contentLength;
        }
        const contentLength =
          typeof parsedLen === "number" && Number.isFinite(parsedLen) && parsedLen > 0
            ? parsedLen
            : undefined;
        upstream.body?.cancel().catch(() => {});
        return { contentType, contentLength };
      }

      upstream?.body?.cancel().catch(() => {});
      this.directStreamCache.delete(sourceId);
      if (wasFastResolved) {
        this.fastResolvedSourceIds.delete(sourceId);
        skipFastResolver = true;
        if (this.fastStreamCooldownMs > 0) {
          this.fastStreamCooldownUntil = Date.now() + this.fastStreamCooldownMs;
        }
      }
    }

    throw new StreamUnavailableError();
  }

  private async ensureAppleSafeM4a(sourceId: string): Promise<PreparedAudioEntry> {
    const cached = this.preparedM4aCache.get(sourceId);
    if (cached) {
      try {
        const stat = await fsp.stat(cached.filePath);
        if (stat.isFile() && stat.size > 0) {
          return { filePath: cached.filePath, fileSizeBytes: stat.size, mimeType: cached.mimeType };
        }
      } catch {
        // Entry disappeared on disk; regenerate below
      }
      this.preparedM4aCache.delete(sourceId);
    }

    const inFlight = this.inFlightPreparedM4a.get(sourceId);
    if (inFlight) {
      return inFlight;
    }

    const task = this.prepareAppleSafeM4a(sourceId).finally(() => {
      if (this.inFlightPreparedM4a.get(sourceId) === task) {
        this.inFlightPreparedM4a.delete(sourceId);
      }
    });
    this.inFlightPreparedM4a.set(sourceId, task);
    return task;
  }

  private async prepareAppleSafeM4a(sourceId: string): Promise<PreparedAudioEntry> {
    await fsp.mkdir(this.iosStreamCacheDir, { recursive: true });
    const safeId = sourceId.replace(/[^a-zA-Z0-9_-]/g, "_");
    const uniqueSuffix = randomUUID();
    const rawBase = path.join(this.iosStreamCacheDir, `raw-${safeId}-${uniqueSuffix}`);
    const outPath = path.join(this.iosStreamCacheDir, `${safeId}-${uniqueSuffix}.m4a`);

    let rawDownloadedPath: string | null = null;
    let rawMimeType = "audio/mp4";

    try {
      const direct = await this.getDirectStreamUrl(sourceId);
      const fromDirect = await this.tryDownloadFromDirectUrl(sourceId, direct, rawBase, {
        skipRemux: true,
      });
      if (fromDirect?.filePath) {
        rawDownloadedPath = fromDirect.filePath;
        rawMimeType = fromDirect.mimeType;
      } else {
        this.directStreamCache.delete(sourceId);
        const outputTemplate = `${rawBase}.%(ext)s`;
        const targetUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(sourceId)}`;
        const stdout = await this.runYtDlp([
          "-f",
          DOWNLOAD_AUDIO_FORMAT_SELECTOR,
          "--no-playlist",
          "--no-warnings",
          "--print",
          "after_move:filepath",
          "-o",
          outputTemplate,
          targetUrl,
        ]);
        const resolvedPath = await resolveDownloadedFilePath(stdout, rawBase, `${rawBase}.m4a`);
        const stat = await fsp.stat(resolvedPath);
        if (!stat.isFile() || stat.size <= 0) {
          throw new StreamUnavailableError("Không thể tải tệp âm thanh chuẩn hóa cho Safari/iOS");
        }
        rawDownloadedPath = resolvedPath;
        const ext = path.extname(resolvedPath).replace(/^\./, "").toLowerCase();
        rawMimeType = extToMimeType(ext || "m4a");
      }

      const rawExt = path.extname(rawDownloadedPath).replace(/^\./, "").toLowerCase();
      const isAlreadyMp4 = rawMimeType === "audio/mp4" || rawExt === "m4a" || rawExt === "mp4";
      const ffmpegArgs = isAlreadyMp4
        ? ["-y", "-i", rawDownloadedPath, "-vn", "-c:a", "copy", "-movflags", "+faststart", outPath]
        : [
            "-y",
            "-i",
            rawDownloadedPath,
            "-vn",
            "-c:a",
            "aac",
            "-b:a",
            "192k",
            "-movflags",
            "+faststart",
            outPath,
          ];

      await this.runFfmpeg(ffmpegArgs);
      const outStat = await fsp.stat(outPath);
      if (!outStat.isFile() || outStat.size <= 0) {
        throw new Error("Tệp M4A đầu ra bị rỗng");
      }

      const entry: PreparedAudioEntry = {
        filePath: outPath,
        fileSizeBytes: outStat.size,
        mimeType: "audio/mp4",
      };
      this.preparedM4aCache.set(sourceId, entry);
      return entry;
    } catch (error) {
      await fsp.rm(outPath, { force: true }).catch(() => {});
      throw error;
    } finally {
      if (rawDownloadedPath) {
        await fsp.rm(rawDownloadedPath, { force: true }).catch(() => {});
      }
    }
  }

  private async ensureRapidApiAudio(sourceId: string): Promise<PreparedAudioEntry> {
    const config = this.rapidApiConfig;
    if (!config) {
      throw new StreamUnavailableError();
    }

    const cached = this.rapidApiCache.get(sourceId);
    if (cached) {
      try {
        const stat = await fsp.stat(cached.filePath);
        if (stat.isFile() && stat.size > 0) {
          return { filePath: cached.filePath, fileSizeBytes: stat.size, mimeType: cached.mimeType };
        }
      } catch {
        // Entry disappeared on disk; re-fetch below
      }
      this.rapidApiCache.delete(sourceId);
    }

    if (this.unavailableStreamCacheTtlMs > 0) {
      const cachedErr = this.unavailableStreamCache.get(sourceId);
      if (cachedErr) {
        throw new StreamUnavailableError(cachedErr);
      }
    }

    const inFlight = this.inFlightRapidApi.get(sourceId);
    if (inFlight) {
      return inFlight;
    }

    const task = this.downloadRapidApiAudio(sourceId, config).finally(() => {
      if (this.inFlightRapidApi.get(sourceId) === task) {
        this.inFlightRapidApi.delete(sourceId);
      }
    });
    this.inFlightRapidApi.set(sourceId, task);
    return task;
  }

  private async downloadRapidApiAudio(
    sourceId: string,
    config: RapidApiYoutubeConfig
  ): Promise<PreparedAudioEntry> {
    const safeId = sourceId.replace(/[^a-zA-Z0-9_-]/g, "_");
    let outPath: string | null = null;
    let fileHandle: fsp.FileHandle | null = null;
    const fetchFn = config.fetchImpl ?? globalThis.fetch;

    try {
      const resolved = await resolveRapidApiYoutubeAudio(sourceId, {
        ...config,
        fetchImpl: fetchFn,
      });
      const response = await fetchFn(resolved.url, {
        method: "GET",
        signal: AbortSignal.timeout(30_000),
      });
      if (!response.ok || !response.body) {
        response.body?.cancel().catch(() => {});
        throw new Error(`RapidAPI download HTTP ${response.status}`);
      }

      await fsp.mkdir(this.rapidApiCacheDir, { recursive: true });
      const ext = mimeTypeToExt(resolved.mimeType);
      outPath = path.join(this.rapidApiCacheDir, `${safeId}-${randomUUID()}${ext}`);
      fileHandle = await fsp.open(outPath, "w");

      const headChunks: Buffer[] = [];
      let headLen = 0;
      let bytesWritten = 0;
      const nodeStream = Readable.fromWeb(
        response.body as unknown as WebReadableStream<Uint8Array>
      );
      for await (const chunk of nodeStream) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        if (buf.length === 0) {
          continue;
        }
        bytesWritten += buf.length;
        if (bytesWritten > MAX_RAPIDAPI_AUDIO_BYTES) {
          throw new Error("RapidAPI audio exceeds 50 MiB limit");
        }
        if (headLen < 16) {
          const slice = buf.subarray(0, 16 - headLen);
          headChunks.push(slice);
          headLen += slice.length;
        }
        await fileHandle.write(buf);
      }

      await fileHandle.close();
      fileHandle = null;

      const head = Buffer.concat(headChunks);
      if (bytesWritten < 1024 || !isValidDownloadedAudioBuffer(head, resolved.mimeType)) {
        throw new Error("RapidAPI returned invalid audio payload");
      }

      const entry: PreparedAudioEntry = {
        filePath: outPath,
        fileSizeBytes: bytesWritten,
        mimeType: resolved.mimeType,
      };
      this.unavailableStreamCache.delete(sourceId);
      this.rapidApiCache.set(sourceId, entry);
      if (process.env.NODE_ENV !== "test") {
        console.log(
          `[rapidapi] ${sourceId} ready (${resolved.mimeType}, ${bytesWritten} bytes)`
        );
      }
      return entry;
    } catch (error) {
      await fileHandle?.close().catch(() => {});
      if (outPath) {
        await fsp.rm(outPath, { force: true }).catch(() => {});
      }
      const rawMsg = error instanceof Error ? error.message.split("\n")[0] : String(error);
      const safeMsg = config.apiKey ? rawMsg.split(config.apiKey).join("<REDACTED>") : rawMsg;
      if (process.env.NODE_ENV !== "test") {
        console.error(`[rapidapi] failed for ${sourceId}: ${safeMsg}`);
      }
      const streamErr = new StreamUnavailableError(
        `Không thể kết nối nguồn phát YouTube (${safeMsg})`
      );
      if (this.unavailableStreamCacheTtlMs > 0) {
        this.unavailableStreamCache.set(sourceId, streamErr.message);
      }
      throw streamErr;
    }
  }

  private openPreparedAudioStream(
    prepared: PreparedAudioEntry,
    rangeHeader?: string
  ): MusicStreamResult {
    const totalSize = prepared.fileSizeBytes;
    const parsedRange = parseByteRange(rangeHeader, totalSize);
    if (parsedRange === "invalid") {
      return {
        statusCode: 416,
        contentRange: `bytes */${totalSize}`,
        acceptRanges: "bytes",
        contentType: prepared.mimeType,
        stream: Readable.from([]),
      };
    }

    if (parsedRange) {
      const stream = fs.createReadStream(prepared.filePath, {
        start: parsedRange.start,
        end: parsedRange.end,
      });
      return {
        statusCode: 206,
        contentRange: `bytes ${parsedRange.start}-${parsedRange.end}/${totalSize}`,
        acceptRanges: "bytes",
        contentType: prepared.mimeType,
        contentLength: parsedRange.end - parsedRange.start + 1,
        stream,
        cleanup: () => {
          if (!stream.destroyed) {
            stream.destroy();
          }
        },
      };
    }

    const stream = fs.createReadStream(prepared.filePath);
    return {
      statusCode: 200,
      acceptRanges: "bytes",
      contentType: prepared.mimeType,
      contentLength: totalSize,
      stream,
      cleanup: () => {
        if (!stream.destroyed) {
          stream.destroy();
        }
      },
    };
  }

  async openStreamProxy(
    sourceId: string,
    rangeHeader?: string,
    options?: StreamProxyOptions
  ): Promise<MusicStreamResult> {
    if (!this.youtubeServerStreamEnabled) {
      if (options?.skipRapidApi) {
        throw new StreamUnavailableError(
          "Video dài trên 15 phút phát trực tiếp qua trình phát YouTube."
        );
      }
      if (!this.rapidApiConfig) {
        throw new StreamUnavailableError();
      }
      const prepared = await this.ensureRapidApiAudio(sourceId);
      return this.openPreparedAudioStream(prepared, rangeHeader);
    }

    try {
      return await this.openDirectStreamProxy(sourceId, rangeHeader, options);
    } catch (error) {
      if (error instanceof StreamUnavailableError && !options?.skipRapidApi && this.rapidApiConfig) {
        const prepared = await this.ensureRapidApiAudio(sourceId);
        return this.openPreparedAudioStream(prepared, rangeHeader);
      }
      throw error;
    }
  }

  private async openDirectStreamProxy(
    sourceId: string,
    rangeHeader?: string,
    options?: StreamProxyOptions
  ): Promise<MusicStreamResult> {
    if (options?.preferAppleSafeM4a) {
      try {
        const prepared = await this.ensureAppleSafeM4a(sourceId);
        return this.openPreparedAudioStream(prepared, rangeHeader);
      } catch (error) {
        console.warn(
          `Apple-safe M4A preparation failed for ${sourceId}, falling back to direct proxy:`,
          error instanceof Error ? error.message : error
        );
      }
    }

    const maxAttempts = 3;
    const trimmedRange = rangeHeader?.trim();
    let direct = await this.getDirectStreamUrl(sourceId);
    let currentIsFastResolved = this.fastResolvedSourceIds.has(sourceId);
    let forceSkipFast = false;
    let sefcRetries = 0;
    let controller = new AbortController();

    let upstream: Response | null = null;
    let activeRangePlan: UpstreamRangePlan = {
      kind: "passthrough",
      upstreamRange: trimmedRange ?? "",
      clientRequestedRange: true,
    };
    let attempt = 0;
    while (attempt < maxAttempts) {
      const chunkSize = direct.httpChunkSize ?? DEFAULT_STREAM_CHUNK_BYTES;
      const plan = computeUpstreamRangePlan(trimmedRange, direct.contentLength, chunkSize);
      if (plan === "invalid") {
        return {
          statusCode: 416,
          contentRange:
            direct.contentLength !== undefined ? `bytes */${direct.contentLength}` : undefined,
          acceptRanges: "bytes",
          contentType: direct.contentType,
          stream: Readable.from([]),
          cleanup: () => {
            controller.abort();
          },
        };
      }
      activeRangePlan = plan;

      try {
        await this.waitForSefcReady(direct, controller.signal);
        upstream = await this.fetchUpstream(direct.url, {
          headers: {
            ...direct.httpHeaders,
            Range: plan.upstreamRange,
          },
          signal: controller.signal,
        });
      } catch {
        upstream = null;
      }

      if (upstream && upstream.status === 416) {
        const contentRange = upstream.headers.get("content-range") ?? undefined;
        upstream.body?.cancel().catch(() => {});
        return {
          statusCode: 416,
          contentRange,
          acceptRanges: upstream.headers.get("accept-ranges") ?? "bytes",
          contentType: direct.contentType,
          stream: Readable.from([]),
          cleanup: () => {
            controller.abort();
          },
        };
      }

      if (upstream && upstream.ok && upstream.body) {
        break;
      }

      if (
        upstream?.status === 403 &&
        direct.requiresSefcDelay &&
        direct.extractedAtMs !== undefined &&
        sefcRetries < 2 &&
        Date.now() - direct.extractedAtMs < this.sefcMaxElapsedMs
      ) {
        upstream.body?.cancel().catch(() => {});
        sefcRetries += 1;
        if (process.env.NODE_ENV !== "test") {
          console.log(
            `[stream] ${sourceId} sefc=1 early 403, waiting ${this.sefcRetryDelayMs}ms (retry ${sefcRetries})`
          );
        }
        try {
          await sleepMs(this.sefcRetryDelayMs, controller.signal);
        } catch {
          throw new StreamUnavailableError();
        }
        continue;
      }

      if (process.env.NODE_ENV !== "test") {
        console.warn(
          `[stream] ${sourceId} upstream ${upstream?.status ?? "ERR"} (fast=${currentIsFastResolved}, attempt=${attempt + 1})`
        );
      }
      upstream?.body?.cancel().catch(() => {});
      this.directStreamCache.delete(sourceId);
      if (currentIsFastResolved) {
        this.fastResolvedSourceIds.delete(sourceId);
        forceSkipFast = true;
        if (this.fastStreamCooldownMs > 0) {
          this.fastStreamCooldownUntil = Date.now() + this.fastStreamCooldownMs;
        }
      }
      attempt += 1;
      if (attempt < maxAttempts) {
        sefcRetries = 0;
        controller = new AbortController();
        direct = await this.getDirectStreamUrl(
          sourceId,
          forceSkipFast ? { skipFastResolver: true } : undefined
        );
        currentIsFastResolved = this.fastResolvedSourceIds.has(sourceId);
        continue;
      }

      throw new StreamUnavailableError();
    }

    if (!upstream || !upstream.body) {
      this.directStreamCache.delete(sourceId);
      throw new StreamUnavailableError();
    }

    const upstreamContentType = upstream.headers.get("content-type")?.trim();
    const contentType =
      upstreamContentType && upstreamContentType.startsWith("audio/")
        ? upstreamContentType
        : direct.contentType;

    const firstContentRange = upstream.headers.get("content-range");
    const totalSize = parseContentRangeTotal(firstContentRange) ?? direct.contentLength;
    const headerLen = upstream.headers.get("content-length");
    const parsedLen = headerLen ? Number(headerLen) : direct.contentLength;
    const fallbackLength =
      typeof parsedLen === "number" && Number.isFinite(parsedLen) && parsedLen > 0
        ? parsedLen
        : undefined;

    if (activeRangePlan.kind === "bounded" && upstream.status === 206) {
      const chunkSize = direct.httpChunkSize ?? DEFAULT_STREAM_CHUNK_BYTES;
      const finalEnd =
        activeRangePlan.requestedEnd ?? (totalSize !== undefined ? totalSize - 1 : undefined);
      const firstChunkEnd =
        parseContentRangeEnd(firstContentRange) ?? activeRangePlan.chunkEnd;
      const needsMultiChunk = finalEnd !== undefined && firstChunkEnd < finalEnd;
      const firstBody = upstream.body as unknown as WebReadableStream<Uint8Array>;
      const streamUrl = direct.url;
      const streamHeaders = { ...direct.httpHeaders };
      const streamSignal = controller.signal;
      const fetchUpstreamChunk = (input: RequestInfo | URL, init?: RequestInit) =>
        this.fetchUpstream(input, init);

      const stream = needsMultiChunk
        ? Readable.from(
            (async function* () {
              let nextOffset = firstChunkEnd + 1;
              const initialStream = Readable.fromWeb(firstBody);
              for await (const chunk of initialStream) {
                yield chunk;
              }
              while (nextOffset <= finalEnd!) {
                const nextEnd = Math.min(finalEnd!, nextOffset + chunkSize - 1);
                const nextRes = await fetchUpstreamChunk(streamUrl, {
                  headers: {
                    ...streamHeaders,
                    Range: `bytes=${nextOffset}-${nextEnd}`,
                  },
                  signal: streamSignal,
                });
                if (!nextRes.ok || !nextRes.body) {
                  nextRes.body?.cancel().catch(() => {});
                  throw new Error(`Upstream chunk failed with HTTP ${nextRes.status}`);
                }
                let bytesRead = 0;
                const chunkStream = Readable.fromWeb(
                  nextRes.body as unknown as WebReadableStream<Uint8Array>
                );
                for await (const chunk of chunkStream) {
                  const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
                  bytesRead += buf.length;
                  yield chunk;
                }
                if (bytesRead <= 0) {
                  break;
                }
                nextOffset += bytesRead;
              }
            })()
          )
        : Readable.fromWeb(firstBody);

      if (!activeRangePlan.clientRequestedRange) {
        return {
          statusCode: 200,
          acceptRanges: upstream.headers.get("accept-ranges") ?? "bytes",
          stream,
          contentType,
          contentLength: totalSize ?? fallbackLength,
          cleanup: () => {
            controller.abort();
          },
        };
      }

      const fullContentRange =
        totalSize !== undefined && finalEnd !== undefined
          ? `bytes ${activeRangePlan.requestedStart}-${finalEnd}/${totalSize}`
          : (firstContentRange ?? undefined);
      const fullContentLength =
        finalEnd !== undefined && finalEnd >= activeRangePlan.requestedStart
          ? finalEnd - activeRangePlan.requestedStart + 1
          : fallbackLength;

      return {
        statusCode: 206,
        contentRange: fullContentRange,
        acceptRanges: upstream.headers.get("accept-ranges") ?? "bytes",
        stream,
        contentType,
        contentLength: fullContentLength,
        cleanup: () => {
          controller.abort();
        },
      };
    }

    const stream = Readable.fromWeb(upstream.body as unknown as WebReadableStream<Uint8Array>);
    return {
      statusCode: upstream.status === 206 ? 206 : 200,
      contentRange: firstContentRange ?? undefined,
      acceptRanges: upstream.headers.get("accept-ranges") ?? "bytes",
      stream,
      contentType,
      contentLength: fallbackLength,
      cleanup: () => {
        controller.abort();
      },
    };
  }

  async downloadLightweightAudio(
    sourceId: string,
    targetPath: string
  ): Promise<DownloadedAudioResult> {
    const resolvedTarget = path.resolve(targetPath);
    await fsp.mkdir(path.dirname(resolvedTarget), { recursive: true });

    const parsedTarget = path.parse(resolvedTarget);
    const baseTarget = parsedTarget.ext
      ? path.join(parsedTarget.dir, parsedTarget.name)
      : resolvedTarget;

    const rapidCached = this.rapidApiCache.get(sourceId);
    if (rapidCached) {
      try {
        const stat = await fsp.stat(rapidCached.filePath);
        if (stat.isFile() && stat.size > 0) {
          const destPath = `${baseTarget}${mimeTypeToExt(rapidCached.mimeType)}`;
          await fsp.copyFile(rapidCached.filePath, destPath);
          return {
            mimeType: rapidCached.mimeType,
            fileSizeBytes: stat.size,
            filePath: destPath,
          };
        }
      } catch {
        this.rapidApiCache.delete(sourceId);
      }
    }

    const copyFromRapidApi = async (): Promise<DownloadedAudioResult> => {
      const prepared = await this.ensureRapidApiAudio(sourceId);
      const destPath = `${baseTarget}${mimeTypeToExt(prepared.mimeType)}`;
      await fsp.copyFile(prepared.filePath, destPath);
      return {
        mimeType: prepared.mimeType,
        fileSizeBytes: prepared.fileSizeBytes,
        filePath: destPath,
      };
    };

    if (!this.youtubeServerStreamEnabled) {
      if (!this.rapidApiConfig) {
        throw new StreamUnavailableError();
      }
      return copyFromRapidApi();
    }

    const prepared = this.preparedM4aCache.get(sourceId);
    if (prepared) {
      try {
        const stat = await fsp.stat(prepared.filePath);
        if (stat.isFile() && stat.size > 0) {
          const destPath = `${baseTarget}.m4a`;
          await fsp.copyFile(prepared.filePath, destPath);
          return {
            mimeType: "audio/mp4",
            fileSizeBytes: stat.size,
            filePath: destPath,
          };
        }
      } catch {
        this.preparedM4aCache.delete(sourceId);
      }
    }

    const cachedDirect = this.directStreamCache.get(sourceId);
    if (cachedDirect) {
      const reused = await this.tryDownloadFromDirectUrl(sourceId, cachedDirect, baseTarget);
      if (reused) {
        return reused;
      }
      this.directStreamCache.delete(sourceId);
    }

    const outputTemplate = `${baseTarget}.%(ext)s`;

    const targetUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(sourceId)}`;
    let stdout: string;
    try {
      stdout = await this.runYtDlp([
        "-f",
        DOWNLOAD_AUDIO_FORMAT_SELECTOR,
        "--no-playlist",
        "--no-warnings",
        "--print",
        "after_move:filepath",
        "-o",
        outputTemplate,
        targetUrl,
      ]);
    } catch (error) {
      if (error instanceof StreamUnavailableError && this.rapidApiConfig) {
        return copyFromRapidApi();
      }
      throw error;
    }

    const actualFilePath = await resolveDownloadedFilePath(stdout, baseTarget, resolvedTarget);
    const stat = await fsp.stat(actualFilePath);
    if (!stat.isFile() || stat.size <= 0) {
      throw new StreamUnavailableError("Không thể tải tệp âm thanh nhẹ từ YouTube");
    }

    const ext = path.extname(actualFilePath).replace(/^\./, "").toLowerCase();
    return {
      mimeType: extToMimeType(ext || "m4a"),
      fileSizeBytes: stat.size,
      filePath: actualFilePath,
    };
  }

  private async tryDownloadFromDirectUrl(
    _sourceId: string,
    direct: DirectStreamInfo,
    baseTarget: string,
    options?: { skipRemux?: boolean }
  ): Promise<DownloadedAudioResult | null> {
    const maxChunks = 256;
    let offset = 0;
    let totalSize =
      typeof direct.contentLength === "number" &&
      Number.isFinite(direct.contentLength) &&
      direct.contentLength > 0
        ? Math.floor(direct.contentLength)
        : undefined;
    let mimeType = direct.contentType;
    let candidatePath: string | null = null;
    let fileHandle: fsp.FileHandle | null = null;

    try {
      await this.waitForSefcReady(direct);
      let sefcRetries = 0;
      for (let chunkCount = 0; chunkCount < maxChunks; chunkCount += 1) {
        const rangeEnd =
          totalSize !== undefined
            ? Math.min(totalSize - 1, offset + DIRECT_DOWNLOAD_CHUNK_BYTES - 1)
            : offset + DIRECT_DOWNLOAD_CHUNK_BYTES - 1;
        const expectedChunkBytes = rangeEnd - offset + 1;

        let response: Response;
        for (;;) {
          const controller = new AbortController();
          const connectTimer = setTimeout(() => controller.abort(), this.timeoutMs);
          try {
            response = await this.fetchUpstream(direct.url, {
              headers: {
                ...direct.httpHeaders,
                Range: `bytes=${offset}-${rangeEnd}`,
              },
              signal: controller.signal,
            });
          } finally {
            clearTimeout(connectTimer);
          }

          if (
            chunkCount === 0 &&
            response.status === 403 &&
            direct.requiresSefcDelay &&
            direct.extractedAtMs !== undefined &&
            sefcRetries < 2 &&
            Date.now() - direct.extractedAtMs < this.sefcMaxElapsedMs
          ) {
            response.body?.cancel().catch(() => {});
            sefcRetries += 1;
            await sleepMs(this.sefcRetryDelayMs);
            continue;
          }
          break;
        }

        if (!response.ok || !response.body) {
          response.body?.cancel().catch(() => {});
          await fileHandle?.close().catch(() => {});
          fileHandle = null;
          if (candidatePath) {
            await fsp.rm(candidatePath, { force: true }).catch(() => {});
          }
          return null;
        }

        if (offset === 0) {
          mimeType = normalizeAudioMime(response.headers.get("content-type"), direct.contentType);
          const ext = mimeTypeToExt(mimeType);
          candidatePath = `${baseTarget}${ext}`;
          fileHandle = await fsp.open(candidatePath, "w");
        }

        if (!fileHandle || !candidatePath) {
          response.body?.cancel().catch(() => {});
          return null;
        }

        let bytesWritten = 0;
        const nodeStream = Readable.fromWeb(response.body as unknown as WebReadableStream<Uint8Array>);
        for await (const chunk of nodeStream) {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          if (buf.length > 0) {
            await fileHandle.write(buf);
            bytesWritten += buf.length;
          }
        }

        if (response.status === 200) {
          break;
        }

        if (response.status === 206) {
          const parsedTotal = parseContentRangeTotal(response.headers.get("content-range"));
          if (parsedTotal !== undefined) {
            totalSize = parsedTotal;
          }
          offset += bytesWritten;
          if (
            bytesWritten <= 0 ||
            (totalSize !== undefined && offset >= totalSize) ||
            (totalSize === undefined && bytesWritten < expectedChunkBytes)
          ) {
            break;
          }
          continue;
        }

        break;
      }

      await fileHandle?.close().catch(() => {});
      fileHandle = null;

      if (!candidatePath) {
        return null;
      }

      let stat = await fsp.stat(candidatePath);
      if (
        !stat.isFile() ||
        stat.size <= 0 ||
        (totalSize !== undefined && stat.size < totalSize)
      ) {
        await fsp.rm(candidatePath, { force: true }).catch(() => {});
        return null;
      }

      if (!options?.skipRemux && mimeType === "audio/mp4" && this.shouldRunFfmpegForCache()) {
        const remuxPath = `${candidatePath}.faststart.m4a`;
        try {
          await this.runFfmpeg([
            "-y",
            "-i",
            candidatePath,
            "-vn",
            "-c:a",
            "copy",
            "-movflags",
            "+faststart",
            remuxPath,
          ]);
          const remuxStat = await fsp.stat(remuxPath);
          if (remuxStat.isFile() && remuxStat.size > 0) {
            await fsp.rename(remuxPath, candidatePath);
            stat = remuxStat;
          } else {
            await fsp.rm(remuxPath, { force: true }).catch(() => {});
          }
        } catch {
          await fsp.rm(remuxPath, { force: true }).catch(() => {});
        }
      }

      return {
        mimeType,
        fileSizeBytes: stat.size,
        filePath: candidatePath,
      };
    } catch {
      await fileHandle?.close().catch(() => {});
      fileHandle = null;
      if (candidatePath) {
        await fsp.rm(candidatePath, { force: true }).catch(() => {});
      }
      return null;
    } finally {
      if (fileHandle) {
        await fileHandle.close().catch(() => {});
      }
    }
  }
}

export class HybridMusicProvider implements MusicProvider {
  private readonly metadataProvider: MetadataProvider;
  private readonly fallbackProvider: MusicProvider;

  constructor(deps: { metadataProvider: MetadataProvider; fallbackProvider: MusicProvider }) {
    this.metadataProvider = deps.metadataProvider;
    this.fallbackProvider = deps.fallbackProvider;
  }

  async search(query: string): Promise<SearchCandidate[]> {
    try {
      const results = await this.metadataProvider.search(query);
      if (results.length > 0) {
        return results;
      }
    } catch {
      // Fail-open to yt-dlp fallback
    }
    return this.fallbackProvider.search(query);
  }

  async searchCatalog(
    query: string,
    options: SearchCatalogOptions = {}
  ): Promise<SearchCatalogResult> {
    const source = options.source ?? "ytmusic";
    const type = options.type ?? (source === "youtube" ? "video" : "song");
    if (this.metadataProvider.searchCatalog) {
      try {
        const result = await this.metadataProvider.searchCatalog(query, { source, type });
        if (result.candidates.length > 0 || result.collections.length > 0) {
          return result;
        }
      } catch {
        // Fail-open to yt-dlp for track/video searches
      }
    } else if (source === "ytmusic" && (type === "song" || type === "video")) {
      try {
        const results = await this.metadataProvider.search(query);
        if (results.length > 0) {
          return { candidates: results, collections: [] };
        }
      } catch {
        // Fail-open below
      }
    }

    if (source === "youtube" || type === "song" || type === "video") {
      const fallback = await this.fallbackProvider.search(query);
      return { candidates: fallback, collections: [] };
    }
    return { candidates: [], collections: [] };
  }

  async getSearchSuggestions(query: string, source: "ytmusic" | "youtube" = "ytmusic"): Promise<string[]> {
    if (this.metadataProvider.getSearchSuggestions) {
      return this.metadataProvider.getSearchSuggestions(query, source).catch(() => []);
    }
    return [];
  }

  async getDiscoveryPool(sourceId: string): Promise<DiscoveryPool> {
    if (this.metadataProvider.getDiscoveryPool) {
      try {
        const pool = await this.metadataProvider.getDiscoveryPool(sourceId);
        if (
          pool.relatedSongs.length > 0 ||
          pool.upNextSongs.length > 0 ||
          pool.similarArtistTracks.length > 0
        ) {
          return pool;
        }
      } catch {
        // Fail-open to fallbackProvider.getRelated
      }
    }
    const fallback = await this.fallbackProvider.getRelated(sourceId);
    return {
      relatedSongs: [],
      upNextSongs: fallback,
      similarArtists: [],
      similarArtistTracks: [],
      relatedAlbums: [],
    };
  }

  async getExploreOverview(region: ExploreRegion = "VN"): Promise<ExploreOverviewResponse> {
    if (this.metadataProvider.getExploreOverview) {
      return this.metadataProvider.getExploreOverview(region);
    }
    return { region, moods: [], shelves: [] };
  }

  async getMoodCategory(
    params: string,
    region: ExploreRegion = "VN"
  ): Promise<ExploreMoodResponse> {
    if (this.metadataProvider.getMoodCategory) {
      return this.metadataProvider.getMoodCategory(params, region);
    }
    return { region, params, title: "", shelves: [] };
  }

  async getCollectionDetail(
    kind: ExternalCollectionKind,
    id: string
  ): Promise<ExternalCollectionDetail> {
    if (this.metadataProvider.getCollectionDetail) {
      return this.metadataProvider.getCollectionDetail(kind, id);
    }
    if (kind === "playlist") {
      const resolved = await this.fallbackProvider.resolvePlaylist(
        `https://www.youtube.com/playlist?list=${encodeURIComponent(id)}`
      );
      return {
        kind: "playlist",
        id: resolved.playlistId,
        title: resolved.title,
        subtitle: null,
        description: resolved.description,
        thumbnailUrl: resolved.entries[0]?.thumbnailUrl ?? null,
        year: null,
        trackCount: resolved.entries.length,
        tracks: resolved.entries,
      };
    }
    throw new StreamUnavailableError("Không thể tải chi tiết album lúc này");
  }

  async getAlbumsForArtists(
    seedSourceIds: readonly string[],
    artistNames: readonly string[],
    artistIds?: readonly string[]
  ): Promise<SearchCollectionCandidate[]> {
    if (this.metadataProvider.getAlbumsForArtists) {
      const call =
        artistIds && artistIds.length > 0
          ? this.metadataProvider.getAlbumsForArtists(seedSourceIds, artistNames, artistIds)
          : this.metadataProvider.getAlbumsForArtists(seedSourceIds, artistNames);
      return call.catch(() => []);
    }
    return [];
  }

  async getArtistProfile(
    artistId: string,
    options?: { artistName?: string; region?: ExploreRegion }
  ): Promise<ArtistProfile> {
    if (this.metadataProvider.getArtistProfile) {
      return this.metadataProvider
        .getArtistProfile(artistId, options)
        .catch(() => ({ topTracks: [], albums: [] }));
    }
    return { topTracks: [], albums: [] };
  }

  async searchArtists(query: string, region: ExploreRegion = "VN"): Promise<ArtistCandidate[]> {
    if (this.metadataProvider.searchArtists) {
      return this.metadataProvider.searchArtists(query, region).catch(() => []);
    }
    return [];
  }

  async getSuggestedArtists(
    region: ExploreRegion = "VN",
    genreParams: readonly string[] = []
  ): Promise<ArtistCandidate[]> {
    if (this.metadataProvider.getSuggestedArtists) {
      try {
        const artists = await this.metadataProvider.getSuggestedArtists(region, genreParams);
        if (artists.length > 0) {
          return artists;
        }
      } catch {
        // Fall back to curated regional artists below
      }
    }
    return getFallbackSuggestedArtists(region);
  }

  async resolveUrl(url: string): Promise<SearchCandidate> {
    if (this.metadataProvider.resolveUrl) {
      try {
        const candidate = await this.metadataProvider.resolveUrl(url);
        if (candidate && candidate.title.trim() && candidate.durationSec > 0) {
          return candidate;
        }
      } catch {
        // Fail-open to yt-dlp fallback
      }
    }
    return this.fallbackProvider.resolveUrl(url);
  }

  async getLyrics(sourceId: string): Promise<string | null> {
    if (this.metadataProvider.getLyrics) {
      return this.metadataProvider.getLyrics(sourceId).catch(() => null);
    }
    return null;
  }

  async resolvePlaylist(
    url: string,
    maxItems = MAX_IMPORT_PLAYLIST_TRACKS
  ): Promise<ResolvedPlaylist> {
    const playlistId = extractYouTubePlaylistId(url);
    if (!playlistId) {
      throw new StreamUnavailableError(
        "Đường dẫn playlist YouTube không hợp lệ. Hãy dán link playlist từ YouTube hoặc YouTube Music."
      );
    }

    try {
      const resolved = await this.metadataProvider.resolvePlaylist(url, maxItems);
      if (resolved.entries.length > 0) {
        return resolved;
      }
    } catch {
      // Fail-open to yt-dlp fallback
    }
    return this.fallbackProvider.resolvePlaylist(url, maxItems);
  }

  async getRelated(sourceId: string, limit = DEFAULT_RELATED_LIMIT): Promise<SearchCandidate[]> {
    try {
      const related = await this.metadataProvider.getRelated(sourceId, limit);
      if (related.length > 0) {
        return related;
      }
    } catch {
      // Fail-open to yt-dlp fallback
    }
    return this.fallbackProvider.getRelated(sourceId, limit);
  }

  getDirectStreamUrl(
    sourceId: string,
    options?: { skipFastResolver?: boolean }
  ): Promise<DirectStreamInfo> {
    return this.fallbackProvider.getDirectStreamUrl(sourceId, options);
  }

  probeStream(sourceId: string, options?: { skipRapidApi?: boolean }): Promise<StreamProbeInfo> {
    if (this.fallbackProvider.probeStream) {
      return this.fallbackProvider.probeStream(sourceId, options);
    }
    return this.fallbackProvider.getDirectStreamUrl(sourceId).then((info) => ({
      contentType: info.contentType,
      contentLength: info.contentLength,
    }));
  }

  openStreamProxy(
    sourceId: string,
    rangeHeader?: string,
    options?: StreamProxyOptions
  ): Promise<MusicStreamResult> {
    return this.fallbackProvider.openStreamProxy(sourceId, rangeHeader, options);
  }

  downloadLightweightAudio(sourceId: string, targetPath: string): Promise<DownloadedAudioResult> {
    return this.fallbackProvider.downloadLightweightAudio(sourceId, targetPath);
  }
}

export function resolveCookiesFilePath(
  appEnv: Pick<Env, "YTDLP_COOKIES_FILE" | "YTDLP_COOKIES_BASE64">,
  tempFilePath = path.join(os.tmpdir(), "musound-ytdlp-cookies.txt")
): string | undefined {
  const explicitPath = appEnv.YTDLP_COOKIES_FILE?.trim();
  if (explicitPath) {
    return explicitPath;
  }

  const encoded = appEnv.YTDLP_COOKIES_BASE64?.trim();
  if (!encoded) {
    return undefined;
  }

  const decoded = Buffer.from(encoded, "base64");
  if (decoded.length === 0) {
    return undefined;
  }

  fs.mkdirSync(path.dirname(tempFilePath), { recursive: true });
  fs.writeFileSync(tempFilePath, decoded, { mode: 0o600 });
  return tempFilePath;
}

export function createMusicProvider(appEnv: Env): MusicProvider {
  const cookiesFile = resolveCookiesFilePath(appEnv);
  if (process.env.NODE_ENV !== "test" && appEnv.YTDLP_PROXY) {
    console.log(`[stream] proxy enabled: ${redactProxyUrl(appEnv.YTDLP_PROXY)}`);
  }
  const rapidApiConfig = appEnv.RAPIDAPI_KEY
    ? {
        apiKey: appEnv.RAPIDAPI_KEY,
        host: appEnv.RAPIDAPI_YOUTUBE_HOST,
        fallbackHost: appEnv.RAPIDAPI_YOUTUBE_FALLBACK_HOST,
        format: appEnv.RAPIDAPI_YOUTUBE_FORMAT,
      }
    : undefined;
  if (process.env.NODE_ENV !== "test" && rapidApiConfig) {
    const fallbackHosts = (rapidApiConfig.fallbackHost ?? "")
      .split(",")
      .map((entry) => entry.trim())
      .filter(Boolean);
    const hostsLabel = [rapidApiConfig.host, ...fallbackHosts].join(" -> ");
    console.log(
      `[stream] RapidAPI audio fallback enabled (${hostsLabel}, format=${rapidApiConfig.format})`
    );
  }
  const fastDirectStreamResolver =
    appEnv.YTMUSIC_INNERTUBE_ENABLED && appEnv.YOUTUBE_SERVER_STREAM_ENABLED
      ? createFastInnerTubeStreamResolver({
          cookiesFile,
          potProviderUrl: appEnv.YTDLP_POT_PROVIDER_URL,
          proxyUrl: appEnv.YTDLP_PROXY,
          warmPotInBackground: process.env.NODE_ENV !== "test",
        })
      : undefined;
  const ytDlpProvider = new YouTubeMusicProvider({
    ytdlpPath: appEnv.YTDLP_PATH,
    ffmpegPath: appEnv.FFMPEG_PATH,
    cookiesFile,
    playerClients: appEnv.YTDLP_PLAYER_CLIENTS,
    potProviderUrl: appEnv.YTDLP_POT_PROVIDER_URL,
    proxyUrl: appEnv.YTDLP_PROXY,
    youtubeServerStreamEnabled: appEnv.YOUTUBE_SERVER_STREAM_ENABLED,
    rapidApiConfig,
    fastDirectStreamResolver,
  });

  if (appEnv.YTMUSIC_INNERTUBE_ENABLED) {
    return new HybridMusicProvider({
      metadataProvider: new YouTubeMusicInnerTubeClient(),
      fallbackProvider: ytDlpProvider,
    });
  }

  return ytDlpProvider;
}
