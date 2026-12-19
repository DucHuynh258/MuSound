import { execFile } from "node:child_process";
import fsp from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import { promisify } from "node:util";
import {
  MAX_IMPORT_PLAYLIST_TRACKS,
  STREAM_UNAVAILABLE,
  type SearchCandidate,
  extractYouTubePlaylistId,
  extractYouTubeVideoId,
} from "@musound/shared";
import { LRUCache } from "lru-cache";
import type { Env } from "../lib/env.js";

const DIRECT_STREAM_CACHE_MAX_ITEMS = 200;
const DIRECT_STREAM_CACHE_TTL_MS = 15 * 60 * 1000;
const RELATED_CACHE_MAX_ITEMS = 200;
const RELATED_CACHE_TTL_MS = 30 * 60 * 1000;
const RELATED_FETCH_COUNT = 25;
const DEFAULT_RELATED_LIMIT = 10;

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

export interface MusicProvider {
  search(query: string): Promise<SearchCandidate[]>;
  resolveUrl(url: string): Promise<SearchCandidate>;
  resolvePlaylist(url: string, maxItems?: number): Promise<ResolvedPlaylist>;
  getRelated(sourceId: string, limit?: number): Promise<SearchCandidate[]>;
  getDirectStreamUrl(sourceId: string): Promise<DirectStreamInfo>;
  openStreamProxy(sourceId: string, rangeHeader?: string): Promise<MusicStreamResult>;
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
  filesize?: unknown;
  filesize_approx?: unknown;
  availability?: unknown;
  http_headers?: Record<string, unknown>;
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
  private readonly timeoutMs: number;
  private readonly customRunYtDlp?: (args: string[]) => Promise<string>;
  private readonly directStreamCache: LRUCache<string, DirectStreamInfo>;
  private readonly relatedCache: LRUCache<string, SearchCandidate[]>;

  constructor(options?: {
    ytdlpPath?: string;
    timeoutMs?: number;
    streamCacheTtlMs?: number;
    relatedCacheTtlMs?: number;
    runYtDlp?: (args: string[]) => Promise<string>;
  }) {
    this.ytdlpPath = options?.ytdlpPath?.trim() || "yt-dlp";
    this.timeoutMs = options?.timeoutMs ?? 25_000;
    this.customRunYtDlp = options?.runYtDlp;
    this.directStreamCache = new LRUCache<string, DirectStreamInfo>({
      max: DIRECT_STREAM_CACHE_MAX_ITEMS,
      ttl: options?.streamCacheTtlMs ?? DIRECT_STREAM_CACHE_TTL_MS,
    });
    this.relatedCache = new LRUCache<string, SearchCandidate[]>({
      max: RELATED_CACHE_MAX_ITEMS,
      ttl: options?.relatedCacheTtlMs ?? RELATED_CACHE_TTL_MS,
    });
  }

  private async runYtDlp(args: string[]): Promise<string> {
    try {
      if (this.customRunYtDlp) {
        return await this.customRunYtDlp(args);
      }
      const { stdout } = await execFileAsync(this.ytdlpPath, args, {
        maxBuffer: 16 * 1024 * 1024,
        timeout: this.timeoutMs,
      });
      return stdout;
    } catch (error) {
      if (error instanceof StreamUnavailableError) {
        throw error;
      }
      const detail = error instanceof Error ? error.message : "yt-dlp execution failed";
      throw new StreamUnavailableError(
        `Không thể kết nối nguồn phát YouTube (${detail.split("\n")[0]})`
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

  async getDirectStreamUrl(sourceId: string): Promise<DirectStreamInfo> {
    const cached = this.directStreamCache.get(sourceId);
    if (cached) {
      return cached;
    }

    const targetUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(sourceId)}`;
    const stdout = await this.runYtDlp([
      "-f",
      "bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio",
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
    };
    this.directStreamCache.set(sourceId, info);
    return info;
  }

  async openStreamProxy(sourceId: string, rangeHeader?: string): Promise<MusicStreamResult> {
    const maxAttempts = 3;
    const trimmedRange = rangeHeader?.trim();
    let direct = await this.getDirectStreamUrl(sourceId);
    let controller = new AbortController();

    let upstream: Response | null = null;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        upstream = await fetch(direct.url, {
          headers: {
            ...direct.httpHeaders,
            ...(trimmedRange ? { Range: trimmedRange } : {}),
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

      this.directStreamCache.delete(sourceId);
      if (attempt < maxAttempts - 1) {
        controller = new AbortController();
        direct = await this.getDirectStreamUrl(sourceId);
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

    const headerLen = upstream.headers.get("content-length");
    const parsedLen = headerLen ? Number(headerLen) : direct.contentLength;
    const contentLength =
      typeof parsedLen === "number" && Number.isFinite(parsedLen) && parsedLen > 0
        ? parsedLen
        : undefined;

    const stream = Readable.fromWeb(upstream.body as unknown as WebReadableStream<Uint8Array>);
    return {
      statusCode: upstream.status === 206 ? 206 : 200,
      contentRange: upstream.headers.get("content-range") ?? undefined,
      acceptRanges: upstream.headers.get("accept-ranges") ?? "bytes",
      stream,
      contentType,
      contentLength,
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
    const outputTemplate = `${baseTarget}.%(ext)s`;

    const targetUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(sourceId)}`;
    const stdout = await this.runYtDlp([
      "-f",
      "bestaudio[ext=m4a]/bestaudio[abr<=160]/bestaudio",
      "--no-playlist",
      "--no-warnings",
      "--print",
      "after_move:filepath",
      "-o",
      outputTemplate,
      targetUrl,
    ]);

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
}

export function createMusicProvider(appEnv: Env): MusicProvider {
  return new YouTubeMusicProvider({ ytdlpPath: appEnv.YTDLP_PATH });
}
