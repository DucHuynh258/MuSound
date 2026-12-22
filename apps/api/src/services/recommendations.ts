import type { RelatedTracksSource, SearchCandidate } from "@musound/shared";
import { and, desc, eq, inArray, notInArray, or, sql } from "drizzle-orm";
import type { db as dbClient } from "../db/index.js";
import { type TrackRow, likes, playHistory, tracks } from "../db/schema.js";
import { upsertYouTubeTracks } from "../lib/tracks.js";
import { getSuppressedTrackIds } from "./feedback.js";
import type { MusicProvider } from "./music.js";

export const MAX_RECOMMENDATION_SEEDS = 3;
export const MAX_RECOMMENDATION_DURATION_SEC = 720;
export const DEFAULT_RECOMMENDATION_LIMIT = 8;
export const MAX_RECOMMENDATION_LIMIT = 25;

const JUNK_TITLE_PATTERN =
  /(?:^|[^\p{L}\p{N}])(1\s*hour|1\s*giờ|full\s*album|playlist|nonstop|non-stop|tuyển\s*tập|liên\s*khúc|compilation|top\s*\d+|mix)(?:$|[^\p{L}\p{N}])/iu;

const STRIP_SUFFIX_PATTERN =
  /\b(official\s+music\s+video|official\s+video|official\s+mv|official\s+audio|official\s+lyric\s+video|lyric\s+video|lyrics?|audio|mv|live\s+performance|live|visualizer|hd|4k|hq)\b/g;

const FEAT_SUFFIX_PATTERN = /\b(ft\.?|feat\.?|featuring)\b.*$/g;

function normalizeText(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase();
}

export function isJunkCandidate(candidate: { title: string; durationSec: number }): boolean {
  if (candidate.durationSec > MAX_RECOMMENDATION_DURATION_SEC) {
    return true;
  }
  const title = candidate.title.trim();
  if (!title) {
    return true;
  }
  return JUNK_TITLE_PATTERN.test(title) || JUNK_TITLE_PATTERN.test(normalizeText(title));
}

export function songKey(title: string, artist: string): string {
  const artistNorm = normalizeText(artist)
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(FEAT_SUFFIX_PATTERN, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  let titleNorm = normalizeText(title)
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(FEAT_SUFFIX_PATTERN, " ");

  if (artistNorm) {
    const artistTokenPattern = artistNorm
      .split(" ")
      .map((tok) => tok.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("[^a-z0-9]+");
    titleNorm = titleNorm.replace(new RegExp(`^\\s*${artistTokenPattern}\\s*[-–—:|]\\s*`), "");
  }

  titleNorm = titleNorm
    .replace(/[-–—|•·/]+/g, " ")
    .replace(STRIP_SUFFIX_PATTERN, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  return `${artistNorm}|${titleNorm}`;
}

export function interleaveBySeed<T>(lists: readonly (readonly T[])[]): T[] {
  const result: T[] = [];
  let maxLen = 0;
  for (const list of lists) {
    if (list.length > maxLen) {
      maxLen = list.length;
    }
  }
  for (let i = 0; i < maxLen; i += 1) {
    for (const list of lists) {
      if (i < list.length) {
        result.push(list[i]!);
      }
    }
  }
  return result;
}

type DbInstance = NonNullable<typeof dbClient>;

export async function queryFallbackRelatedTracks(
  database: DbInstance,
  seedTrack: TrackRow,
  userId: string,
  excludeIds: Set<string>,
  needed: number,
  seenSongKeys: Set<string> = new Set()
): Promise<TrackRow[]> {
  if (needed <= 0) {
    return [];
  }

  const picked: TrackRow[] = [];
  const visibleToUser = or(eq(tracks.sourceType, "youtube"), eq(tracks.uploadedBy, userId));
  const seedArtistLower = seedTrack.artist.trim().toLowerCase();

  const appendUnique = (rows: TrackRow[]) => {
    for (const row of rows) {
      if (picked.length >= needed) {
        break;
      }
      if (excludeIds.has(row.id)) {
        continue;
      }
      if (isJunkCandidate(row)) {
        continue;
      }
      const key = songKey(row.title, row.artist);
      if (seenSongKeys.has(key)) {
        continue;
      }
      excludeIds.add(row.id);
      seenSongKeys.add(key);
      picked.push(row);
    }
  };

  const batchLimit = Math.max(needed * 2, needed + 10);

  // 1. Same artist (prefer cached tracks, then newest)
  if (seedArtistLower && picked.length < needed) {
    const excludeArr = Array.from(excludeIds);
    const sameArtistRows = await database
      .select()
      .from(tracks)
      .where(
        and(
          visibleToUser,
          sql`lower(btrim(${tracks.artist})) = ${seedArtistLower}`,
          excludeArr.length > 0 ? notInArray(tracks.id, excludeArr) : undefined
        )
      )
      .orderBy(
        sql`CASE WHEN ${tracks.cacheStatus} = 'cached' THEN 0 ELSE 1 END`,
        desc(tracks.createdAt)
      )
      .limit(batchLimit);
    appendUnique(sameArtistRows);
  }

  // 2. User's Library tracks (liked tracks, then user's uploads)
  if (picked.length < needed) {
    const excludeArr = Array.from(excludeIds);
    const likedRows = await database
      .select({ track: tracks })
      .from(likes)
      .innerJoin(tracks, eq(likes.trackId, tracks.id))
      .where(
        and(
          eq(likes.userId, userId),
          visibleToUser,
          excludeArr.length > 0 ? notInArray(tracks.id, excludeArr) : undefined
        )
      )
      .orderBy(desc(likes.createdAt))
      .limit(batchLimit);
    appendUnique(likedRows.map((entry) => entry.track));
  }

  if (picked.length < needed) {
    const excludeArr = Array.from(excludeIds);
    const uploadedRows = await database
      .select()
      .from(tracks)
      .where(
        and(
          eq(tracks.sourceType, "upload"),
          eq(tracks.uploadedBy, userId),
          excludeArr.length > 0 ? notInArray(tracks.id, excludeArr) : undefined
        )
      )
      .orderBy(desc(tracks.createdAt))
      .limit(batchLimit);
    appendUnique(uploadedRows);
  }

  // 3. User's recent play history
  if (picked.length < needed) {
    const excludeArr = Array.from(excludeIds);
    const historyRows = await database
      .select({ track: tracks })
      .from(playHistory)
      .innerJoin(tracks, eq(playHistory.trackId, tracks.id))
      .where(
        and(
          eq(playHistory.userId, userId),
          visibleToUser,
          excludeArr.length > 0 ? notInArray(tracks.id, excludeArr) : undefined
        )
      )
      .groupBy(tracks.id)
      .orderBy(desc(sql`max(${playHistory.playedAt})`))
      .limit(batchLimit);
    appendUnique(historyRows.map((entry) => entry.track));
  }

  // 4. Recently cached tracks visible to user
  if (picked.length < needed) {
    const excludeArr = Array.from(excludeIds);
    const cachedRows = await database
      .select()
      .from(tracks)
      .where(
        and(
          visibleToUser,
          eq(tracks.cacheStatus, "cached"),
          excludeArr.length > 0 ? notInArray(tracks.id, excludeArr) : undefined
        )
      )
      .orderBy(desc(tracks.createdAt))
      .limit(batchLimit);
    appendUnique(cachedRows);
  }

  return picked;
}

export interface GetRecommendationsInput {
  database: DbInstance;
  musicProvider: MusicProvider;
  userId: string;
  seedTracks: TrackRow[];
  excludeIds: Iterable<string>;
  limit: number;
}

export interface RecommendationsResult {
  seedTrackId: string;
  source: RelatedTracksSource;
  tracks: TrackRow[];
  reasonSeedByTrackId: Record<string, string>;
}

export async function getRecommendations({
  database,
  musicProvider,
  userId,
  seedTracks,
  excludeIds: rawExcludeIds,
  limit,
}: GetRecommendationsInput): Promise<RecommendationsResult> {
  const limitedSeeds = seedTracks.slice(0, MAX_RECOMMENDATION_SEEDS);
  const primarySeed = limitedSeeds[0]!;
  const excludeIds = new Set<string>(rawExcludeIds);
  const suppressedIds = await getSuppressedTrackIds(userId);
  for (const id of suppressedIds) {
    excludeIds.add(id);
  }
  const seedSourceIds = new Set<string>();
  for (const seed of limitedSeeds) {
    excludeIds.add(seed.id);
    if (seed.sourceType === "youtube" && seed.sourceId) {
      seedSourceIds.add(seed.sourceId.trim());
    }
  }

  const seenSongKeys = new Set<string>();
  for (const seed of limitedSeeds) {
    seenSongKeys.add(songKey(seed.title, seed.artist));
  }

  const nonSeedExcludeIds = Array.from(excludeIds).filter(
    (id) => !limitedSeeds.some((seed) => seed.id === id)
  );
  const excludedSourceIds = new Set<string>(seedSourceIds);
  if (nonSeedExcludeIds.length > 0) {
    const excludedRows = await database
      .select({ sourceId: tracks.sourceId, title: tracks.title, artist: tracks.artist })
      .from(tracks)
      .where(inArray(tracks.id, nonSeedExcludeIds));
    for (const row of excludedRows) {
      if (row.sourceId) {
        excludedSourceIds.add(row.sourceId.trim());
      }
      seenSongKeys.add(songKey(row.title, row.artist));
    }
  }

  const selectedTracks: TrackRow[] = [];
  const reasonSeedByTrackId: Record<string, string> = {};
  let gotFromProvider = false;
  let gotFromFallback = false;

  const youtubeSeeds = limitedSeeds.filter(
    (seed): seed is TrackRow & { sourceId: string } =>
      seed.sourceType === "youtube" && Boolean(seed.sourceId)
  );

  if (youtubeSeeds.length > 0) {
    const perSeedLimit = Math.min(
      MAX_RECOMMENDATION_LIMIT,
      Math.max(limit + excludeIds.size, limit * 2)
    );
    const settled = await Promise.allSettled(
      youtubeSeeds.map((seed) => musicProvider.getRelated(seed.sourceId, perSeedLimit))
    );

    const perSeedCandidates: Array<Array<{ candidate: SearchCandidate; reasonSeedId: string }>> = [];
    for (let i = 0; i < settled.length; i += 1) {
      const outcome = settled[i]!;
      const seed = youtubeSeeds[i]!;
      if (outcome.status !== "fulfilled") {
        continue;
      }
      const seedSeenKeys = new Set<string>(seenSongKeys);
      const filtered: Array<{ candidate: SearchCandidate; reasonSeedId: string }> = [];
      for (const candidate of outcome.value) {
        if (excludedSourceIds.has(candidate.sourceId.trim())) {
          continue;
        }
        if (isJunkCandidate(candidate)) {
          continue;
        }
        const key = songKey(candidate.title, candidate.artist);
        if (seedSeenKeys.has(key)) {
          continue;
        }
        seedSeenKeys.add(key);
        filtered.push({ candidate, reasonSeedId: seed.id });
      }
      if (filtered.length > 0) {
        perSeedCandidates.push(filtered);
      }
    }

    const interleaved = interleaveBySeed(perSeedCandidates);
    const uniqueCandidates: SearchCandidate[] = [];
    const reasonBySourceId = new Map<string, string>();
    for (const entry of interleaved) {
      const normalizedSourceId = entry.candidate.sourceId.trim();
      if (!normalizedSourceId || reasonBySourceId.has(normalizedSourceId)) {
        continue;
      }
      reasonBySourceId.set(normalizedSourceId, entry.reasonSeedId);
      uniqueCandidates.push(entry.candidate);
    }

    if (uniqueCandidates.length > 0) {
      const upsertedRows = await upsertYouTubeTracks(database, uniqueCandidates);
      const rowsBySourceId = new Map<string, TrackRow>();
      for (const row of upsertedRows) {
        if (row.sourceId) {
          rowsBySourceId.set(row.sourceId.trim(), row);
        }
      }

      for (const candidate of uniqueCandidates) {
        if (selectedTracks.length >= limit) {
          break;
        }
        const sourceId = candidate.sourceId.trim();
        const row = rowsBySourceId.get(sourceId);
        if (!row) {
          continue;
        }
        if (excludeIds.has(row.id) || isJunkCandidate(row)) {
          continue;
        }
        const key = songKey(row.title, row.artist);
        if (seenSongKeys.has(key)) {
          continue;
        }
        excludeIds.add(row.id);
        seenSongKeys.add(key);
        selectedTracks.push(row);
        reasonSeedByTrackId[row.id] = reasonBySourceId.get(sourceId) ?? primarySeed.id;
        gotFromProvider = true;
      }
    }
  }

  if (selectedTracks.length < limit) {
    const fallbackRows = await queryFallbackRelatedTracks(
      database,
      primarySeed,
      userId,
      excludeIds,
      limit - selectedTracks.length,
      seenSongKeys
    );
    if (fallbackRows.length > 0) {
      for (const row of fallbackRows) {
        selectedTracks.push(row);
        reasonSeedByTrackId[row.id] = primarySeed.id;
      }
      gotFromFallback = true;
    }
  }

  const source: RelatedTracksSource =
    gotFromProvider && gotFromFallback
      ? "mixed"
      : gotFromProvider
        ? "youtube_radio"
        : "library_fallback";

  return {
    seedTrackId: primarySeed.id,
    source,
    tracks: selectedTracks,
    reasonSeedByTrackId,
  };
}
