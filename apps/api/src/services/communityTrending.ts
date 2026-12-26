import { COMMUNITY_TRENDING_WINDOW_DAYS } from "@musound/shared";
import { and, eq, inArray, sql } from "drizzle-orm";
import { LRUCache } from "lru-cache";
import { db } from "../db/index.js";
import { type TrackRow, tracks } from "../db/schema.js";
import { getSuppressedTrackIds } from "./feedback.js";
import { isJunkCandidate } from "./recommendations.js";

export const DEFAULT_COMMUNITY_TRENDING_LIMIT = 20;
export const COMMUNITY_TRENDING_MAX_CANDIDATES = 100;
export const COMMUNITY_TRENDING_CACHE_TTL_MS = 5 * 60 * 1000;

export type CommunityTrendingWindow = "30d" | "all_time";

export interface CommunityTrendingEntry {
  track: TrackRow;
  score: number;
}

export interface CommunityTrendingResult {
  window: CommunityTrendingWindow;
  entries: CommunityTrendingEntry[];
}

type RawRankingRow = {
  track_id: string;
  score: number | string;
};

const rawRankingCache = new LRUCache<string, CommunityTrendingResult>({
  max: 20,
  ttl: COMMUNITY_TRENDING_CACHE_TTL_MS,
});

export function clearCommunityTrendingCache(): void {
  rawRankingCache.clear();
}

async function queryRawCommunityRanking(
  cutoff: Date | null
): Promise<CommunityTrendingEntry[]> {
  if (!db) {
    return [];
  }

  const playCutoffClause = cutoff
    ? sql`AND ph.played_at >= ${cutoff.toISOString()}::timestamptz`
    : sql``;
  const likeCutoffClause = cutoff
    ? sql`AND l.created_at >= ${cutoff.toISOString()}::timestamptz`
    : sql``;

  const result = await db.execute<RawRankingRow>(sql`
    WITH play_stats AS (
      SELECT
        ph.track_id,
        COUNT(*)::int AS play_count,
        COUNT(DISTINCT ph.user_id)::int AS distinct_play_users
      FROM play_history ph
      INNER JOIN tracks t ON t.id = ph.track_id
      WHERE t.source_type = 'youtube'
        ${playCutoffClause}
      GROUP BY ph.track_id
    ),
    like_stats AS (
      SELECT
        l.track_id,
        COUNT(DISTINCT l.user_id)::int AS distinct_like_users
      FROM likes l
      INNER JOIN tracks t ON t.id = l.track_id
      WHERE t.source_type = 'youtube'
        ${likeCutoffClause}
      GROUP BY l.track_id
    ),
    combined AS (
      SELECT
        COALESCE(p.track_id, l.track_id) AS track_id,
        (
          2.0 * COALESCE(p.distinct_play_users, 0) +
          0.5 * COALESCE(p.play_count, 0) +
          6.0 * COALESCE(l.distinct_like_users, 0)
        )::double precision AS score
      FROM play_stats p
      FULL OUTER JOIN like_stats l ON l.track_id = p.track_id
    )
    SELECT c.track_id, c.score
    FROM combined c
    INNER JOIN tracks t ON t.id = c.track_id
    WHERE t.source_type = 'youtube'
    ORDER BY c.score DESC, t.created_at DESC, t.id ASC
    LIMIT ${COMMUNITY_TRENDING_MAX_CANDIDATES}
  `);

  const rows = result.rows ?? [];
  if (rows.length === 0) {
    return [];
  }

  const orderedIds = rows.map((row) => row.track_id);
  const trackRows = await db
    .select()
    .from(tracks)
    .where(and(eq(tracks.sourceType, "youtube"), inArray(tracks.id, orderedIds)));

  const trackById = new Map<string, TrackRow>();
  for (const row of trackRows) {
    trackById.set(row.id, row);
  }

  const entries: CommunityTrendingEntry[] = [];
  for (const row of rows) {
    const track = trackById.get(row.track_id);
    if (!track || track.sourceType !== "youtube") {
      continue;
    }
    if (isJunkCandidate({ title: track.title, durationSec: track.durationSec })) {
      continue;
    }
    const score = Number(row.score);
    entries.push({
      track,
      score: Number.isFinite(score) ? score : 0,
    });
  }
  return entries;
}

async function loadRawCommunityTrending(
  windowDays: number,
  now?: Date
): Promise<CommunityTrendingResult> {
  const cacheKey = `w:${windowDays}`;
  if (!now) {
    const cached = rawRankingCache.get(cacheKey);
    if (cached) {
      return cached;
    }
  }

  const referenceNow = now ?? new Date();
  const cutoff = new Date(referenceNow.getTime() - windowDays * 24 * 60 * 60 * 1000);
  const recentEntries = await queryRawCommunityRanking(cutoff);

  const result: CommunityTrendingResult =
    recentEntries.length > 0
      ? { window: "30d", entries: recentEntries }
      : { window: "all_time", entries: await queryRawCommunityRanking(null) };

  if (!now) {
    rawRankingCache.set(cacheKey, result);
  }
  return result;
}

export async function getCommunityTrending(options: {
  userId?: string;
  limit?: number;
  windowDays?: number;
  now?: Date;
}): Promise<CommunityTrendingResult> {
  if (!db) {
    return { window: "30d", entries: [] };
  }

  const limit =
    typeof options.limit === "number" && Number.isFinite(options.limit) && options.limit > 0
      ? Math.min(COMMUNITY_TRENDING_MAX_CANDIDATES, Math.floor(options.limit))
      : DEFAULT_COMMUNITY_TRENDING_LIMIT;
  const windowDays =
    typeof options.windowDays === "number" &&
    Number.isFinite(options.windowDays) &&
    options.windowDays > 0
      ? Math.floor(options.windowDays)
      : COMMUNITY_TRENDING_WINDOW_DAYS;

  const [raw, suppressedIds] = await Promise.all([
    loadRawCommunityTrending(windowDays, options.now),
    options.userId ? getSuppressedTrackIds(options.userId) : Promise.resolve(new Set<string>()),
  ]);

  const filtered: CommunityTrendingEntry[] = [];
  for (const entry of raw.entries) {
    if (entry.track.sourceType !== "youtube") {
      continue;
    }
    if (suppressedIds.has(entry.track.id)) {
      continue;
    }
    filtered.push(entry);
    if (filtered.length >= limit) {
      break;
    }
  }

  return {
    window: raw.window,
    entries: filtered,
  };
}
