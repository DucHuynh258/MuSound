import { execFile } from "node:child_process";
import fsp from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import { promisify } from "node:util";
import {
  STREAM_UNAVAILABLE,
  type SearchCandidate,
  extractYouTubeVideoId,
} from "@musound/shared";
import type { Env } from "../lib/env.js";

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
}

export interface MusicProvider {
  search(query: string): Promise<SearchCandidate[]>;
  resolveUrl(url: string): Promise<SearchCandidate>;
  getDirectStreamUrl(sourceId: string): Promise<DirectStreamInfo>;
  openStreamProxy(sourceId: string): Promise<MusicStreamResult>;
  downloadLightweightAudio(sourceId: string, targetPath: string): Promise<DownloadedAudioResult>;
}

interface YtDlpRawEntry {
  id?: unknown;
  title?: unknown;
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
  http_headers?: Record<string, unknown>;
}

function extToMimeType(ext: unknown): string {
  const normalized = typeof ext === "string" ? ext.trim().toLowerCase() : "";
  switch (normalized) {
    case "m4a":
    case "mp4":
      return "audio/mp4";
    case "webm":
    case "opus":
      return "audio/webm";
    case "mp3":
      return "audio/mpeg";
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

export class YouTubeMusicProvider implements MusicProvider {
  private readonly ytdlpPath: string;
  private readonly timeoutMs: number;

  constructor(options?: { ytdlpPath?: string; timeoutMs?: number }) {
    this.ytdlpPath = options?.ytdlpPath?.trim() || "yt-dlp";
    this.timeoutMs = options?.timeoutMs ?? 25_000;
  }

  private async runYtDlp(args: string[]): Promise<string> {
    try {
      const { stdout } = await execFileAsync(this.ytdlpPath, args, {
        maxBuffer: 16 * 1024 * 1024,
        timeout: this.timeoutMs,
      });
      return stdout;
    } catch (error) {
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

  async getDirectStreamUrl(sourceId: string): Promise<DirectStreamInfo> {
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

    return {
      url: directUrl,
      contentType: extToMimeType(parsed.ext),
      contentLength: rawLength,
      httpHeaders: sanitizeHeaders(parsed.http_headers),
    };
  }

  async openStreamProxy(sourceId: string): Promise<MusicStreamResult> {
    const direct = await this.getDirectStreamUrl(sourceId);
    const controller = new AbortController();

    let upstream: Response;
    try {
      upstream = await fetch(direct.url, {
        headers: direct.httpHeaders,
        signal: controller.signal,
      });
    } catch {
      throw new StreamUnavailableError();
    }

    if (!upstream.ok || !upstream.body) {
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

    const targetUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(sourceId)}`;
    await this.runYtDlp([
      "-f",
      "bestaudio[ext=m4a]/bestaudio[abr<=160]/bestaudio",
      "--no-playlist",
      "--no-warnings",
      "-o",
      resolvedTarget,
      targetUrl,
    ]);

    const stat = await fsp.stat(resolvedTarget);
    if (!stat.isFile() || stat.size <= 0) {
      throw new StreamUnavailableError("Không thể tải tệp âm thanh nhẹ từ YouTube");
    }

    const ext = path.extname(resolvedTarget).replace(/^\./, "").toLowerCase();
    return {
      mimeType: extToMimeType(ext || "m4a"),
      fileSizeBytes: stat.size,
    };
  }
}

export function createMusicProvider(appEnv: Env): MusicProvider {
  return new YouTubeMusicProvider({ ytdlpPath: appEnv.YTDLP_PATH });
}
