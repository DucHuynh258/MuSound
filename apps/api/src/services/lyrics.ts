import {
  type LyricsSource,
  type LyricsStatus,
  type TrackLyrics,
  parseLrc,
} from "@musound/shared";
import type { TrackLyricsRow } from "../db/schema.js";

export const LYRICS_NOT_FOUND_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const DEFAULT_LRCLIB_TIMEOUT_MS = 6_000;
export const MAX_LYRICS_DURATION_DIFF_SEC = 5;

export interface LyricsLookupQuery {
  title: string;
  artist: string;
  durationSec: number;
}

export interface LyricsLookupResult {
  status: LyricsStatus;
  syncedLyrics: string | null;
  plainLyrics: string | null;
  source: LyricsSource;
}

export interface LyricsProvider {
  lookup(query: LyricsLookupQuery): Promise<LyricsLookupResult>;
}

export class LyricsProviderError extends Error {
  readonly code: "LYRICS_TIMEOUT" | "LYRICS_UPSTREAM_ERROR";

  constructor(
    message: string,
    code: "LYRICS_TIMEOUT" | "LYRICS_UPSTREAM_ERROR" = "LYRICS_UPSTREAM_ERROR",
    options?: { cause?: unknown }
  ) {
    super(message, options);
    this.name = "LyricsProviderError";
    this.code = code;
  }
}

const YOUTUBE_NOISE_TAG_PATTERN =
  /[\(\[\{]\s*(?:official(?:\s+(?:music\s+)?(?:video|audio|mv|m\/v|lyric(?:s)?(?:\s+video)?|visualizer|live(?:\s+session)?|performance))?|m\/v|mv|music\s+video|lyric(?:s)?(?:\s+video)?|audio|video|visualizer|hd|4k|hq|full\s+(?:hd|audio|mv)|vietsub(?:\s*[\+\-\/&,]\s*engsub)?|engsub|karaoke|color\s+coded(?:\s+lyrics)?)\s*[\)\]\}]/gi;

const TRAILING_NOISE_SUFFIX_PATTERN =
  /\s*[-–—]\s*(?:official(?:\s+(?:music\s+)?(?:video|audio|mv|m\/v|lyric(?:s)?(?:\s+video)?))?|lyrics?(?:\s+video)?|audio|mv|m\/v)\s*$/i;

const FEATURING_TAG_PATTERN =
  /[\(\[\{]\s*(?:ft\.?|feat\.?|featuring)\s+[^\)\]\}]+[\)\]\}]/gi;

const TRAILING_FEATURING_PATTERN = /\s+(?:ft\.?|feat\.?|featuring)\s+.+$/i;

const ARTIST_CHANNEL_SUFFIX_PATTERN =
  /\s*(?:[-–—]\s*topic|official(?:\s+(?:channel|music))?|vevo)\s*$/i;

const PIPE_NOISE_SEGMENT_PATTERN =
  /^(?:official(?:\s+(?:music\s+)?(?:video|audio|mv|m\/v|lyric(?:s)?(?:\s+video)?|visualizer|live(?:\s+session)?|performance))?|m\/v|mv|music\s+video|lyric(?:s)?(?:\s+video)?|audio|video|visualizer|hd|4k|hq|full\s+(?:hd|audio|mv)|vietsub(?:\s*[\+\-\/&,]\s*engsub)?|engsub|karaoke|color\s+coded(?:\s+lyrics)?)$/i;

function normalizeForComparison(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function segmentMatchesArtist(segment: string, normalizedArtist: string): boolean {
  if (!normalizedArtist) {
    return false;
  }
  const normalizedSegment = normalizeForComparison(segment);
  if (!normalizedSegment) {
    return false;
  }
  return (
    normalizedSegment === normalizedArtist ||
    normalizedSegment.includes(normalizedArtist) ||
    normalizedArtist.includes(normalizedSegment)
  );
}

const UNKNOWN_ARTIST_VALUES = new Set([
  "",
  "nghệ sĩ chưa rõ",
  "unknown",
  "unknown artist",
  "various artists",
]);

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

export function cleanLyricsQuery(query: LyricsLookupQuery): LyricsLookupQuery {
  let artist = normalizeWhitespace(query.artist);
  let previousArtist: string;
  do {
    previousArtist = artist;
    artist = normalizeWhitespace(artist.replace(ARTIST_CHANNEL_SUFFIX_PATTERN, ""));
  } while (artist !== previousArtist);

  const artistMissing = UNKNOWN_ARTIST_VALUES.has(artist.toLowerCase());
  const normalizedArtist = artistMissing ? "" : normalizeForComparison(artist);

  // Split by "|", clean noise/featuring tags per segment, and discard pure-noise segments.
  const segments = normalizeWhitespace(query.title)
    .split("|")
    .map((segment) =>
      normalizeWhitespace(
        segment
          .replace(YOUTUBE_NOISE_TAG_PATTERN, " ")
          .replace(FEATURING_TAG_PATTERN, " ")
          .replace(TRAILING_NOISE_SUFFIX_PATTERN, " ")
          .replace(TRAILING_FEATURING_PATTERN, " ")
      ).replace(/^[-–—\s]+|[-–—\s]+$/g, "")
    )
    .filter((segment) => segment.length > 0 && !PIPE_NOISE_SEGMENT_PATTERN.test(segment));

  let title: string;
  if (segments.length >= 2) {
    const first = segments[0]!;
    const second = segments[1]!;
    if (segmentMatchesArtist(first, normalizedArtist)) {
      title = second;
    } else if (segmentMatchesArtist(second, normalizedArtist)) {
      title = first;
    } else {
      title = first;
    }
  } else {
    title = segments[0] ?? normalizeWhitespace(query.title);
  }

  // Recover "Artist - Title" from YouTube titles (overrides channel name when present).
  const dashSplit = title.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (dashSplit?.[1] && dashSplit?.[2]) {
    artist = normalizeWhitespace(dashSplit[1]);
    title = normalizeWhitespace(dashSplit[2]);
  }

  return {
    title: title || normalizeWhitespace(query.title),
    artist: artistMissing && !dashSplit ? "" : artist,
    durationSec:
      Number.isFinite(query.durationSec) && query.durationSec > 0
        ? Math.round(query.durationSec)
        : 0,
  };
}

export function isNotFoundLyricsExpired(
  row: Pick<TrackLyricsRow, "status" | "fetchedAt">,
  nowMs = Date.now()
): boolean {
  return row.status === "not_found" && nowMs - row.fetchedAt.getTime() >= LYRICS_NOT_FOUND_TTL_MS;
}

export function toPublicTrackLyrics(row: TrackLyricsRow): TrackLyrics {
  return {
    trackId: row.trackId,
    status: row.status,
    syncedLyrics: row.syncedLyrics,
    plainLyrics: row.plainLyrics,
    lines: row.status === "synced" ? parseLrc(row.syncedLyrics) : [],
    source: row.source,
    fetchedAt: row.fetchedAt.toISOString(),
  };
}

interface LrcLibRecord {
  duration?: number | null;
  instrumental?: boolean;
  syncedLyrics?: string | null;
  plainLyrics?: string | null;
}

export interface LrcLibProviderOptions {
  baseUrl?: string;
  timeoutMs?: number;
  userAgent?: string;
  fetchFn?: typeof fetch;
}

function mapLrcLibRecord(record: LrcLibRecord): LyricsLookupResult | null {
  if (record.instrumental === true) {
    return {
      status: "instrumental",
      syncedLyrics: null,
      plainLyrics: null,
      source: "lrclib",
    };
  }

  const synced = record.syncedLyrics?.trim() || null;
  const plain = record.plainLyrics?.trim() || null;

  if (synced) {
    return {
      status: "synced",
      syncedLyrics: synced,
      plainLyrics: plain,
      source: "lrclib",
    };
  }
  if (plain) {
    return {
      status: "plain",
      syncedLyrics: null,
      plainLyrics: plain,
      source: "lrclib",
    };
  }
  return null;
}

export class LrcLibProvider implements LyricsProvider {
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly userAgent: string;
  private readonly fetchFn: typeof fetch;

  constructor(options: LrcLibProviderOptions = {}) {
    this.baseUrl = (options.baseUrl ?? "https://lrclib.net").replace(/\/+$/, "");
    this.timeoutMs = options.timeoutMs ?? DEFAULT_LRCLIB_TIMEOUT_MS;
    this.userAgent = options.userAgent ?? "MuSound/2.0 (https://github.com/musound)";
    this.fetchFn = options.fetchFn ?? globalThis.fetch;
  }

  private async requestJson(url: string): Promise<{ status: number; data: unknown }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.fetchFn(url, {
        method: "GET",
        headers: {
          Accept: "application/json",
          "User-Agent": this.userAgent,
        },
        signal: controller.signal,
      });

      if (response.status === 404) {
        return { status: 404, data: null };
      }
      if (!response.ok) {
        throw new LyricsProviderError(
          `LRCLIB trả về mã lỗi HTTP ${response.status}`,
          "LYRICS_UPSTREAM_ERROR"
        );
      }

      const data = await response.json();
      return { status: response.status, data };
    } catch (error) {
      if (error instanceof LyricsProviderError) {
        throw error;
      }
      if (error instanceof Error && error.name === "AbortError") {
        throw new LyricsProviderError("LRCLIB hết thời gian phản hồi", "LYRICS_TIMEOUT", {
          cause: error,
        });
      }
      throw new LyricsProviderError("Không thể kết nối tới LRCLIB", "LYRICS_UPSTREAM_ERROR", {
        cause: error,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  async lookup(query: LyricsLookupQuery): Promise<LyricsLookupResult> {
    const cleaned = cleanLyricsQuery(query);
    if (!cleaned.title) {
      return {
        status: "not_found",
        syncedLyrics: null,
        plainLyrics: null,
        source: "lrclib",
      };
    }

    const getParams = new URLSearchParams({
      track_name: cleaned.title,
      ...(cleaned.artist ? { artist_name: cleaned.artist } : {}),
      ...(cleaned.durationSec > 0 ? { duration: String(cleaned.durationSec) } : {}),
    });

    const exact = await this.requestJson(`${this.baseUrl}/api/get?${getParams.toString()}`);
    if (exact.status === 200 && exact.data && typeof exact.data === "object") {
      const mapped = mapLrcLibRecord(exact.data as LrcLibRecord);
      if (mapped) {
        return mapped;
      }
    }

    const searchParams = cleaned.artist
      ? new URLSearchParams({ track_name: cleaned.title, artist_name: cleaned.artist })
      : new URLSearchParams({ q: cleaned.title });

    const searched = await this.requestJson(`${this.baseUrl}/api/search?${searchParams.toString()}`);
    if (searched.status === 200 && Array.isArray(searched.data)) {
      const best = pickBestSearchCandidate(searched.data as LrcLibRecord[], cleaned.durationSec);
      if (best) {
        return best;
      }
    }

    if (cleaned.artist) {
      const broadParams = new URLSearchParams({ q: cleaned.title });
      const broadSearched = await this.requestJson(
        `${this.baseUrl}/api/search?${broadParams.toString()}`
      );
      if (broadSearched.status === 200 && Array.isArray(broadSearched.data)) {
        const best = pickBestSearchCandidate(
          broadSearched.data as LrcLibRecord[],
          cleaned.durationSec
        );
        if (best) {
          return best;
        }
      }
    }

    return {
      status: "not_found",
      syncedLyrics: null,
      plainLyrics: null,
      source: "lrclib",
    };
  }
}

const STATUS_PRIORITY: Record<LyricsStatus, number> = {
  synced: 3,
  plain: 2,
  instrumental: 1,
  not_found: 0,
};

function pickBestSearchCandidate(
  records: readonly LrcLibRecord[],
  targetDurationSec: number
): LyricsLookupResult | null {
  let best: { result: LyricsLookupResult; diff: number; priority: number } | null = null;

  for (const record of records) {
    if (!record || typeof record !== "object") {
      continue;
    }
    const mapped = mapLrcLibRecord(record);
    if (!mapped) {
      continue;
    }

    let diff = 0;
    if (targetDurationSec > 0) {
      if (typeof record.duration !== "number" || !Number.isFinite(record.duration)) {
        continue;
      }
      diff = Math.abs(record.duration - targetDurationSec);
      if (diff > MAX_LYRICS_DURATION_DIFF_SEC) {
        continue;
      }
    }

    const priority = STATUS_PRIORITY[mapped.status];
    if (!best || diff < best.diff || (diff === best.diff && priority > best.priority)) {
      best = { result: mapped, diff, priority };
    }
  }

  return best?.result ?? null;
}

export function createLyricsProvider(): LyricsProvider {
  return new LrcLibProvider();
}
