import {
  type LyricsSearchCandidate,
  type LyricsSource,
  type LyricsStatus,
  type TrackLyrics,
  normalizeNonMusicSegments,
  parseLrc,
} from "@musound/shared";
import type { TrackLyricsRow } from "../db/schema.js";

export const LYRICS_NOT_FOUND_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const LYRICS_PLAIN_REVALIDATE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const DEFAULT_LRCLIB_TIMEOUT_MS = 6_000;
export const MAX_LYRICS_DURATION_DIFF_SEC = 5;
export const MAX_LYRICS_PLAIN_DURATION_DIFF_SEC = 20;
const MAX_RECALL_SEARCH_CALLS = 3;

export interface LyricsLookupQuery {
  title: string;
  artist: string;
  durationSec: number;
  sourceId?: string | null;
}

export interface LyricsLookupResult {
  status: LyricsStatus;
  syncedLyrics: string | null;
  plainLyrics: string | null;
  source: LyricsSource;
}

export interface LyricsProvider {
  lookup(query: LyricsLookupQuery): Promise<LyricsLookupResult>;
  searchCandidates?(query: string): Promise<LyricsSearchCandidate[]>;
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

const NOISE_KEYWORDS =
  "official|m\\/v|mv|music\\s+video|lyric(?:s)?|audio|video|visualizer|live|session|performance|prod\\.?|produced\\s+by|dir\\.?|directed\\s+by|ft\\.?|feat\\.?|featuring|ver(?:sion)?\\.?|lofi|lo-fi|remix|cover|acoustic|instrumental|karaoke|vietsub|engsub|color\\s+coded|ost|soundtrack|hd|4k|hq|full\\s+(?:hd|audio|mv|ver(?:sion)?)";

const NOISE_BRACKET_CONTENT_PATTERN = new RegExp(`\\b(?:${NOISE_KEYWORDS})\\b`, "i");
const BRACKET_GROUP_PATTERN = /[\(\[\{「【《]([^\)\]\}」】》]+)[\)\]\}」】》]/g;

const FAKE_FILE_EXT_PATTERN = /\.(?:mp3|wav|m4a|flac|mp4|mov|ogg|aac)\b/gi;
const EMOJI_PATTERN = /[\p{Extended_Pictographic}\uFE0F\u200D]/gu;

const TRAILING_NOISE_SUFFIX_PATTERN =
  /\s*[-–—]\s*(?:official(?:\s+(?:music\s+)?(?:video|audio|mv|m\/v|lyric(?:s)?(?:\s+video)?))?|lyrics?(?:\s+video)?|audio|mv|m\/v|visualizer)\s*$/i;

const TRAILING_FEATURING_PATTERN = /\s+(?:ft\.?|feat\.?|featuring)\s+.+$/i;

const ARTIST_CHANNEL_SUFFIX_PATTERN =
  /\s*(?:[-–—]\s*topic|official(?:\s+(?:channel|music))?|vevo)\s*$/i;

const PURE_NOISE_SEGMENT_PATTERN =
  /^(?:official(?:\s+(?:music\s+)?(?:video|audio|mv|m\/v|lyric(?:s)?(?:\s+video)?|visualizer|live(?:\s+session)?|performance))?|m\/v|mv|music\s+video|lyric(?:s)?(?:\s+video)?|audio|video|visualizer|hd|4k|hq|full\s+(?:hd|audio|mv)|vietsub(?:\s*[\+\-\/&,]\s*engsub)?|engsub|karaoke|color\s+coded(?:\s+lyrics)?|live(?:\s+session)?|acoustic|lofi|lo-fi|remix|ost)$/i;

const WRAPPING_QUOTE_PAIRS: Array<[string, string]> = [
  ["'", "'"],
  ['"', '"'],
  ["\u2018", "\u2019"],
  ["\u201C", "\u201D"],
  ["\u300A", "\u300B"],
  ["\u300C", "\u300D"],
  ["\u3010", "\u3011"],
];

const UNKNOWN_ARTIST_VALUES = new Set([
  "",
  "nghe si chua ro",
  "nghệ sĩ chưa rõ",
  "unknown",
  "unknown artist",
  "various artists",
]);

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function normalizeForComparison(value: string): string {
  return value
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function tokenizeNormalized(value: string): string[] {
  const norm = normalizeForComparison(value);
  return norm ? norm.split(/\s+/).filter(Boolean) : [];
}

function stripWrappingQuotes(value: string): string {
  let result = normalizeWhitespace(value);
  let changed = true;
  while (changed && result.length >= 2) {
    changed = false;
    for (const [open, close] of WRAPPING_QUOTE_PAIRS) {
      if (result.startsWith(open) && result.endsWith(close)) {
        result = normalizeWhitespace(result.slice(open.length, result.length - close.length));
        changed = true;
        break;
      }
    }
  }
  // Unwrap inline single/double-quoted phrases while preserving contractions like "don't".
  result = result.replace(/(^|\s)['"\u2018\u201C]([^'"\u2019\u201D]+)['"\u2019\u201D](?=\s|$)/g, "$1$2");
  return normalizeWhitespace(result);
}

/**
 * Strips Unicode emojis, decorative symbols, fake audio extensions, surrounding
 * quotes, and credit/noise brackets (e.g., Prod., Ft., Official M/V, Lofi Ver.).
 */
export function stripUnicodeDecorations(value: string): string {
  let result = value.replace(EMOJI_PATTERN, " ");
  result = result.replace(FAKE_FILE_EXT_PATTERN, " ");
  result = result.replace(BRACKET_GROUP_PATTERN, (_full, inner: string) => {
    const trimmedInner = normalizeWhitespace(inner);
    if (!trimmedInner || NOISE_BRACKET_CONTENT_PATTERN.test(trimmedInner)) {
      return " ";
    }
    return ` ${trimmedInner} `;
  });
  result = result.replace(TRAILING_NOISE_SUFFIX_PATTERN, " ");
  result = result.replace(TRAILING_FEATURING_PATTERN, " ");
  result = stripWrappingQuotes(result);
  return normalizeWhitespace(result).replace(/^[-–—\s]+|[-–—\s]+$/g, "");
}

function cleanChannelArtist(rawArtist: string): string {
  let artist = normalizeWhitespace(rawArtist.replace(EMOJI_PATTERN, " "));
  let prev: string;
  do {
    prev = artist;
    artist = normalizeWhitespace(artist.replace(ARTIST_CHANNEL_SUFFIX_PATTERN, ""));
  } while (artist !== prev);
  return artist;
}

/**
 * Splits multi-artist metadata (e.g., "Dfoxie37 & Myhoa & Tuann", "BIGDADDY x EMILY")
 * into normalized individual artist tokens.
 */
export function extractArtistTokens(rawArtist: string): string[] {
  const cleaned = cleanChannelArtist(rawArtist);
  if (!cleaned || UNKNOWN_ARTIST_VALUES.has(cleaned.toLowerCase())) {
    return [];
  }

  const parts = cleaned
    .split(/\s*(?:&|,|\/|\bx\b|\bfeat\.?\b|\bft\.?\b|\bwith\b|\+)\s*/i)
    .map((part) => normalizeForComparison(part))
    .filter(Boolean);

  return [...new Set(parts)];
}

function segmentsShareArtistToken(segment: string, channelArtistTokens: readonly string[]): boolean {
  if (channelArtistTokens.length === 0) {
    return false;
  }
  const segTokens = extractArtistTokens(segment);
  const segNorm = normalizeForComparison(segment);
  if (!segNorm) {
    return false;
  }

  for (const chToken of channelArtistTokens) {
    if (segNorm === chToken) {
      return true;
    }
    if (segTokens.some((token) => token === chToken)) {
      return true;
    }
    if (chToken.length >= 3 && segNorm.includes(chToken)) {
      return true;
    }
  }
  return false;
}

function sanitizeDuration(durationSec: number): number {
  return Number.isFinite(durationSec) && durationSec > 0 ? Math.round(durationSec) : 0;
}

function pushUniqueCandidate(
  list: LyricsLookupQuery[],
  seen: Set<string>,
  candidate: LyricsLookupQuery
): void {
  const title = normalizeWhitespace(candidate.title);
  const artist = normalizeWhitespace(candidate.artist);
  if (!title) {
    return;
  }
  const key = `${normalizeForComparison(title)}||${normalizeForComparison(artist)}`;
  if (seen.has(key)) {
    return;
  }
  seen.add(key);
  list.push({ title, artist, durationSec: candidate.durationSec });
}

/**
 * Generates prioritized (title, artist) candidates from noisy YouTube metadata.
 * Preserves intra-word hyphens (e.g., "M-TP", "3107-2") while splitting on "|"
 * and spaced dashes. Emits both orientations when neither side matches the channel artist.
 */
export function extractLyricsCandidates(query: LyricsLookupQuery): LyricsLookupQuery[] {
  const durationSec = sanitizeDuration(query.durationSec);
  const cleanedArtist = cleanChannelArtist(query.artist);
  const artistMissing = UNKNOWN_ARTIST_VALUES.has(cleanedArtist.toLowerCase());
  const effectiveArtist = artistMissing ? "" : cleanedArtist;
  const channelArtistTokens = extractArtistTokens(cleanedArtist);

  // First split by "|", clean decorations per segment, and drop pure-noise segments.
  const pipeSegments = normalizeWhitespace(query.title)
    .split("|")
    .map((segment) => stripUnicodeDecorations(segment))
    .filter((segment) => segment.length > 0 && !PURE_NOISE_SEGMENT_PATTERN.test(segment));

  const candidates: LyricsLookupQuery[] = [];
  const seen = new Set<string>();

  if (pipeSegments.length >= 2) {
    const first = pipeSegments[0]!;
    const second = pipeSegments[1]!;
    const firstIsArtist = segmentsShareArtistToken(first, channelArtistTokens);
    const secondIsArtist = segmentsShareArtistToken(second, channelArtistTokens);

    if (firstIsArtist && !secondIsArtist) {
      pushUniqueCandidate(candidates, seen, {
        title: second,
        artist: effectiveArtist || first,
        durationSec,
      });
    } else if (secondIsArtist && !firstIsArtist) {
      pushUniqueCandidate(candidates, seen, {
        title: first,
        artist: effectiveArtist || second,
        durationSec,
      });
    } else {
      // Ambiguous pipe title (e.g. re-upload channel): try both orientations.
      pushUniqueCandidate(candidates, seen, {
        title: first,
        artist: effectiveArtist || second,
        durationSec,
      });
      pushUniqueCandidate(candidates, seen, {
        title: first,
        artist: second,
        durationSec,
      });
      pushUniqueCandidate(candidates, seen, {
        title: second,
        artist: first,
        durationSec,
      });
    }
  } else {
    const baseTitle = pipeSegments[0] ?? stripUnicodeDecorations(query.title);
    const dashParts = baseTitle
      .split(/\s+[-–—]\s+/)
      .map((part) => stripUnicodeDecorations(part))
      .filter((part) => part.length > 0 && !PURE_NOISE_SEGMENT_PATTERN.test(part));

    if (dashParts.length >= 2) {
      const left = dashParts[0]!;
      const right = dashParts.slice(1).join(" - ");
      const leftIsArtist = segmentsShareArtistToken(left, channelArtistTokens);
      const rightIsArtist = segmentsShareArtistToken(right, channelArtistTokens);

      if (leftIsArtist && !rightIsArtist) {
        pushUniqueCandidate(candidates, seen, { title: right, artist: left, durationSec });
        if (effectiveArtist && normalizeForComparison(effectiveArtist) !== normalizeForComparison(left)) {
          pushUniqueCandidate(candidates, seen, { title: right, artist: effectiveArtist, durationSec });
        }
      } else if (rightIsArtist && !leftIsArtist) {
        pushUniqueCandidate(candidates, seen, { title: left, artist: right, durationSec });
        if (effectiveArtist && normalizeForComparison(effectiveArtist) !== normalizeForComparison(right)) {
          pushUniqueCandidate(candidates, seen, { title: left, artist: effectiveArtist, durationSec });
        }
      } else {
        // Neither side matches channel artist (e.g., "Artist - Title" or Vietnamese "Title - Artist").
        pushUniqueCandidate(candidates, seen, { title: right, artist: left, durationSec });
        pushUniqueCandidate(candidates, seen, { title: left, artist: right, durationSec });
      }
    } else if (baseTitle) {
      pushUniqueCandidate(candidates, seen, {
        title: baseTitle,
        artist: effectiveArtist,
        durationSec,
      });
    }
  }

  if (candidates.length === 0) {
    const fallbackTitle = stripUnicodeDecorations(query.title) || normalizeWhitespace(query.title);
    if (fallbackTitle) {
      pushUniqueCandidate(candidates, seen, {
        title: fallbackTitle,
        artist: effectiveArtist,
        durationSec,
      });
    }
  }

  return candidates;
}

export function cleanLyricsQuery(query: LyricsLookupQuery): LyricsLookupQuery {
  const candidates = extractLyricsCandidates(query);
  if (candidates[0]) {
    return candidates[0];
  }
  return {
    title: normalizeWhitespace(query.title),
    artist: cleanChannelArtist(query.artist),
    durationSec: sanitizeDuration(query.durationSec),
  };
}

export function isNotFoundLyricsExpired(
  row: Pick<TrackLyricsRow, "status" | "fetchedAt">,
  nowMs = Date.now()
): boolean {
  return row.status === "not_found" && nowMs - row.fetchedAt.getTime() >= LYRICS_NOT_FOUND_TTL_MS;
}

export function isPlainLyricsStaleForUpgrade(
  row: Pick<TrackLyricsRow, "status" | "source" | "fetchedAt">,
  nowMs = Date.now()
): boolean {
  return (
    row.status === "plain" &&
    row.source !== "manual" &&
    nowMs - row.fetchedAt.getTime() >= LYRICS_PLAIN_REVALIDATE_TTL_MS
  );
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
    offsetSec: Math.round(row.offsetMs ?? 0) / 1000,
    nonMusicSegments: normalizeNonMusicSegments(
      Array.isArray(row.nonMusicSegments) ? row.nonMusicSegments : []
    ),
  };
}

export interface LrcLibRecord {
  id?: number;
  trackName?: string | null;
  artistName?: string | null;
  albumName?: string | null;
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

function stripLrcTimestamps(rawLrc: string): string {
  return rawLrc
    .split(/\r?\n/)
    .map((line) => line.replace(/\[\d{1,3}:\d{2}(?:\.\d{1,3})?\]/g, "").trim())
    .filter(Boolean)
    .join("\n");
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

function computeTokenOverlap(a: string, b: string): number {
  const normA = normalizeForComparison(a);
  const normB = normalizeForComparison(b);
  if (!normA || !normB) {
    return 0;
  }
  if (normA === normB) {
    return 1;
  }

  const tokensA = tokenizeNormalized(a);
  const tokensB = tokenizeNormalized(b);
  if (tokensA.length === 0 || tokensB.length === 0) {
    return 0;
  }

  const setA = new Set(tokensA);
  const setB = new Set(tokensB);
  let shared = 0;
  for (const token of setA) {
    if (setB.has(token)) {
      shared += 1;
    }
  }
  if (shared === 0) {
    return 0;
  }

  // F1-like Dice coefficient rewards exact token alignment and penalizes extra unrelated words.
  return (2 * shared) / (setA.size + setB.size);
}

function computeBestArtistScore(
  recordArtistName: string,
  expectedArtistTokens: readonly string[]
): number {
  if (expectedArtistTokens.length === 0) {
    return 0;
  }
  const recordTokens = extractArtistTokens(recordArtistName);
  const recordNorm = normalizeForComparison(recordArtistName);
  let best = 0;

  for (const expected of expectedArtistTokens) {
    if (!expected) {
      continue;
    }
    if (recordNorm === expected) {
      return 1;
    }
    if (recordTokens.some((token) => token === expected)) {
      best = Math.max(best, 1);
      continue;
    }
    for (const token of recordTokens) {
      best = Math.max(best, computeTokenOverlap(expected, token));
    }
    best = Math.max(best, computeTokenOverlap(expected, recordNorm));
  }

  return best;
}

export interface ScoredLyricsCandidate {
  result: LyricsLookupResult;
  score: number;
  titleScore: number;
  artistScore: number;
  durationDiff: number;
}

const STATUS_PRIORITY: Record<LyricsStatus, number> = {
  synced: 3,
  plain: 2,
  instrumental: 1,
  not_found: 0,
};

/**
 * Evaluates a single LRCLIB record against extracted query candidates using
 * combined title similarity, multi-artist token match, and duration constraints.
 */
export function scoreLrcLibCandidate(
  record: LrcLibRecord,
  query: LyricsLookupQuery,
  candidates: readonly LyricsLookupQuery[],
  targetDurationSec: number
): ScoredLyricsCandidate | null {
  if (!record || typeof record !== "object") {
    return null;
  }
  const mapped = mapLrcLibRecord(record);
  if (!mapped) {
    return null;
  }

  const hasTrackName = typeof record.trackName === "string" && record.trackName.trim().length > 0;
  const hasArtistName =
    typeof record.artistName === "string" && record.artistName.trim().length > 0;

  let titleScore = 1;
  let artistScore = 0.5;
  let bestCandidateTitleScore = 0;

  if (hasTrackName) {
    const cleanedRecordTrack = stripUnicodeDecorations(record.trackName!);
    for (const cand of candidates) {
      const s = Math.max(
        computeTokenOverlap(record.trackName!, cand.title),
        computeTokenOverlap(cleanedRecordTrack, cand.title)
      );
      if (s > bestCandidateTitleScore) {
        bestCandidateTitleScore = s;
      }
    }
    // Also compare against the full cleaned title if no segments matched strongly.
    const fullTitle = stripUnicodeDecorations(query.title);
    bestCandidateTitleScore = Math.max(
      bestCandidateTitleScore,
      computeTokenOverlap(record.trackName!, fullTitle)
    );
    titleScore = bestCandidateTitleScore;
    if (titleScore < 0.55) {
      return null;
    }
  }

  if (hasArtistName) {
    const artistTokens = new Set<string>(extractArtistTokens(query.artist));
    for (const cand of candidates) {
      for (const token of extractArtistTokens(cand.artist)) {
        artistTokens.add(token);
      }
    }
    const tokenList = [...artistTokens];
    artistScore = tokenList.length > 0 ? computeBestArtistScore(record.artistName!, tokenList) : 0.5;
  }

  let durationDiff = 0;
  let adjustedResult: LyricsLookupResult = mapped;

  if (targetDurationSec > 0) {
    if (typeof record.duration !== "number" || !Number.isFinite(record.duration)) {
      return null;
    }
    durationDiff = Math.abs(record.duration - targetDurationSec);

    if (durationDiff <= MAX_LYRICS_DURATION_DIFF_SEC) {
      // Exact/close duration match allows synced, plain, or instrumental.
      adjustedResult = mapped;
    } else if (
      hasTrackName &&
      durationDiff <= MAX_LYRICS_PLAIN_DURATION_DIFF_SEC &&
      titleScore >= 0.85 &&
      artistScore >= 0.5 &&
      (mapped.plainLyrics || mapped.syncedLyrics)
    ) {
      // Moderate MV intro/outro drift: return plain lyrics so karaoke timestamps never drift.
      adjustedResult = {
        status: "plain",
        syncedLyrics: null,
        plainLyrics: mapped.plainLyrics ?? stripLrcTimestamps(mapped.syncedLyrics ?? ""),
        source: "lrclib",
      };
    } else {
      return null;
    }
  }

  const durationScore =
    targetDurationSec > 0
      ? Math.max(0, 1 - durationDiff / (MAX_LYRICS_PLAIN_DURATION_DIFF_SEC + 1))
      : 0.5;
  const statusBonus = STATUS_PRIORITY[adjustedResult.status] * 0.05;
  const score =
    titleScore * 0.5 + artistScore * 0.3 + durationScore * 0.2 + statusBonus;

  return {
    result: adjustedResult,
    score,
    titleScore,
    artistScore,
    durationDiff,
  };
}

function pickBestScoredCandidate(
  records: readonly LrcLibRecord[],
  query: LyricsLookupQuery,
  candidates: readonly LyricsLookupQuery[],
  targetDurationSec: number
): LyricsLookupResult | null {
  let best: ScoredLyricsCandidate | null = null;
  let bestPriority = -1;

  for (const record of records) {
    const scored = scoreLrcLibCandidate(record, query, candidates, targetDurationSec);
    if (!scored) {
      continue;
    }
    const priority = STATUS_PRIORITY[scored.result.status];
    if (!best) {
      best = scored;
      bestPriority = priority;
      continue;
    }

    // For minimal records without track/artist names (pure duration matching), break ties by priority.
    const scoreDiff = scored.score - best.score;
    if (
      scoreDiff > 0.01 ||
      (Math.abs(scoreDiff) <= 0.01 &&
        (scored.durationDiff < best.durationDiff ||
          (scored.durationDiff === best.durationDiff && priority > bestPriority)))
    ) {
      best = scored;
      bestPriority = priority;
    }
  }

  return best?.result ?? null;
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
    const candidates = extractLyricsCandidates(query);
    const top = candidates[0];
    if (!top || !top.title) {
      return {
        status: "not_found",
        syncedLyrics: null,
        plainLyrics: null,
        source: "lrclib",
      };
    }

    const durationSec = top.durationSec;

    // Tier 1: Fast exact /api/get lookup on the top candidate.
    const getParams = new URLSearchParams({
      track_name: top.title,
      ...(top.artist ? { artist_name: top.artist } : {}),
      ...(durationSec > 0 ? { duration: String(durationSec) } : {}),
    });

    const exact = await this.requestJson(`${this.baseUrl}/api/get?${getParams.toString()}`);
    if (exact.status === 200 && exact.data && typeof exact.data === "object") {
      const mapped = mapLrcLibRecord(exact.data as LrcLibRecord);
      if (mapped) {
        return mapped;
      }
    }

    // Tier 2: Broad recall across deduplicated /api/search queries (capped at 3 calls).
    const searchUrls: string[] = [];
    const seenUrls = new Set<string>();
    const addSearchUrl = (params: URLSearchParams) => {
      const url = `${this.baseUrl}/api/search?${params.toString()}`;
      if (!seenUrls.has(url) && searchUrls.length < MAX_RECALL_SEARCH_CALLS) {
        seenUrls.add(url);
        searchUrls.push(url);
      }
    };

    if (top.artist) {
      addSearchUrl(new URLSearchParams({ track_name: top.title, artist_name: top.artist }));
    }
    for (const candidate of candidates) {
      addSearchUrl(new URLSearchParams({ q: candidate.title }));
    }

    const pooledRecords: LrcLibRecord[] = [];
    const seenRecordKeys = new Set<string>();
    const collectRecords = (items: readonly unknown[]) => {
      for (const item of items) {
        if (!item || typeof item !== "object") {
          continue;
        }
        const rec = item as LrcLibRecord;
        const key =
          typeof rec.id === "number"
            ? `id:${rec.id}`
            : `${rec.trackName ?? ""}|${rec.artistName ?? ""}|${rec.duration ?? ""}|${rec.syncedLyrics?.slice(0, 24) ?? ""}|${rec.plainLyrics?.slice(0, 24) ?? ""}`;
        if (!seenRecordKeys.has(key)) {
          seenRecordKeys.add(key);
          pooledRecords.push(rec);
        }
      }
    };

    for (const url of searchUrls) {
      const searched = await this.requestJson(url);
      if (searched.status === 200 && Array.isArray(searched.data)) {
        collectRecords(searched.data);
      }
    }

    const bestTier2 = pickBestScoredCandidate(pooledRecords, query, candidates, durationSec);
    if (bestTier2) {
      return bestTier2;
    }

    // Tier 3: Last-resort free-text search on the full decorated-stripped title.
    const fullCleanedTitle = stripUnicodeDecorations(query.title);
    if (fullCleanedTitle) {
      const tier3Url = `${this.baseUrl}/api/search?${new URLSearchParams({ q: fullCleanedTitle }).toString()}`;
      if (!seenUrls.has(tier3Url)) {
        const tier3Res = await this.requestJson(tier3Url);
        if (tier3Res.status === 200 && Array.isArray(tier3Res.data)) {
          collectRecords(tier3Res.data);
          const bestTier3 = pickBestScoredCandidate(pooledRecords, query, candidates, durationSec);
          if (bestTier3) {
            return bestTier3;
          }
        }
      }
    }

    if (process.env.NODE_ENV !== "test") {
      console.info(
        `[lyrics] not_found title="${query.title}" artist="${query.artist}" duration=${durationSec} candidates=${JSON.stringify(
          candidates.map((c) => ({ t: c.title, a: c.artist }))
        )}`
      );
    }

    return {
      status: "not_found",
      syncedLyrics: null,
      plainLyrics: null,
      source: "lrclib",
    };
  }

  async searchCandidates(rawQuery: string): Promise<LyricsSearchCandidate[]> {
    const trimmed = normalizeWhitespace(rawQuery);
    if (!trimmed) {
      return [];
    }

    const res = await this.requestJson(
      `${this.baseUrl}/api/search?${new URLSearchParams({ q: trimmed }).toString()}`
    );
    if (res.status !== 200 || !Array.isArray(res.data)) {
      return [];
    }

    const mapped: LyricsSearchCandidate[] = [];
    for (const item of res.data) {
      if (!item || typeof item !== "object") {
        continue;
      }
      const rec = item as LrcLibRecord;
      if (typeof rec.id !== "number" || !Number.isInteger(rec.id) || rec.id <= 0) {
        continue;
      }
      const lyrics = mapLrcLibRecord(rec);
      if (!lyrics) {
        continue;
      }
      mapped.push({
        id: rec.id,
        trackName: typeof rec.trackName === "string" ? rec.trackName : "",
        artistName: typeof rec.artistName === "string" ? rec.artistName : "",
        albumName: typeof rec.albumName === "string" && rec.albumName.trim() ? rec.albumName.trim() : null,
        durationSec:
          typeof rec.duration === "number" && Number.isFinite(rec.duration) && rec.duration >= 0
            ? Math.round(rec.duration)
            : 0,
        status: lyrics.status,
        syncedLyrics: lyrics.syncedLyrics,
        plainLyrics: lyrics.plainLyrics,
      });
    }

    return mapped;
  }
}

export type FallbackPlainLyricsFetcher = (sourceId: string) => Promise<string | null>;

export class CompositeLyricsProvider implements LyricsProvider {
  private readonly primary: LyricsProvider;
  private readonly fallbackPlainLyrics?: FallbackPlainLyricsFetcher;

  constructor(primary: LyricsProvider, fallbackPlainLyrics?: FallbackPlainLyricsFetcher) {
    this.primary = primary;
    this.fallbackPlainLyrics = fallbackPlainLyrics;
  }

  async lookup(query: LyricsLookupQuery): Promise<LyricsLookupResult> {
    const trimmedSourceId = query.sourceId?.trim() || "";
    const tryFallback = async (): Promise<LyricsLookupResult | null> => {
      if (!trimmedSourceId || !this.fallbackPlainLyrics) {
        return null;
      }
      const ytLyrics = await this.fallbackPlainLyrics(trimmedSourceId).catch(() => null);
      const cleaned = ytLyrics?.trim() || "";
      if (!cleaned) {
        return null;
      }
      return {
        status: "plain",
        syncedLyrics: null,
        plainLyrics: cleaned,
        source: "ytmusic",
      };
    };

    let primaryResult: LyricsLookupResult;
    try {
      primaryResult = await this.primary.lookup(query);
    } catch (error) {
      const fallbackResult = await tryFallback();
      if (fallbackResult) {
        return fallbackResult;
      }
      throw error;
    }

    if (primaryResult.status !== "not_found") {
      return primaryResult;
    }

    return (await tryFallback()) ?? primaryResult;
  }

  searchCandidates(rawQuery: string): Promise<LyricsSearchCandidate[]> {
    return this.primary.searchCandidates
      ? this.primary.searchCandidates(rawQuery)
      : Promise.resolve([]);
  }
}

export function createLyricsProvider(options?: {
  fallbackPlainLyrics?: FallbackPlainLyricsFetcher;
}): LyricsProvider {
  if (options?.fallbackPlainLyrics) {
    return new CompositeLyricsProvider(new LrcLibProvider(), options.fallbackPlainLyrics);
  }
  return new LrcLibProvider();
}
