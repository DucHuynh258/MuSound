import {
  type DiscoveryMode,
  type ExploreRegion,
  type RecommendationReason,
  type RelatedTracksSource,
  type SearchCandidate,
  type TasteArtist,
  WARMUP_ACTIVITY_THRESHOLD,
} from "@musound/shared";
import { and, desc, eq, inArray, notInArray, or, sql } from "drizzle-orm";
import type { db as dbClient } from "../db/index.js";
import { type TrackRow, likes, playHistory, tracks } from "../db/schema.js";
import { upsertYouTubeTracks } from "../lib/tracks.js";
import {
  type UserTasteSignals,
  getUserTasteSignals,
  normalizeArtistKey,
  normalizeText,
  songKey,
} from "./feedback.js";
import type { MusicProvider } from "./music.js";
import { getUserPreferences } from "./preferences.js";
import type { CandidateSignalMeta } from "./ytMusicMetadata.js";

export { songKey };

export const MAX_RECOMMENDATION_SEEDS = 3;
export const MAX_RECOMMENDATION_DURATION_SEC = 720;
export const DEFAULT_RECOMMENDATION_LIMIT = 8;
export const MAX_RECOMMENDATION_LIMIT = 25;
export const MAX_TRACKS_PER_ARTIST_IN_BATCH = 2;
export const MAX_TRACKS_PER_NEW_ARTIST_IN_DISCOVER = 1;

export function computeTasteWeight(activityScore: number): number {
  if (activityScore <= 0) {
    return 1.0;
  }
  if (activityScore >= WARMUP_ACTIVITY_THRESHOLD) {
    return 0;
  }
  return Math.max(0.2, 0.75 - ((activityScore - 1) / 8) * 0.55);
}

export type CandidateChannel =
  | "related_song"
  | "same_artist"
  | "similar_artist"
  | "taste_artist"
  | "up_next";
export type TrackLanguageScript = "vi" | "ko" | "ja" | "zh" | "latin";

const CHANNEL_BONUS: Record<CandidateChannel, number> = {
  related_song: 0.45,
  same_artist: 0.4,
  similar_artist: 0.35,
  taste_artist: 0.35,
  up_next: 0,
};

const VIETNAMESE_DIACRITIC_PATTERN =
  /[àáảãạăắằẳẵặâấầẩẫậèéẻẽẹêếềểễệìíỉĩịòóỏõọôốồổỗộơớờởỡợùúủũụưứừửữựỳýỷỹỵđ]/i;
const HANGUL_PATTERN = /[\uac00-\ud7af\u1100-\u11ff\u3130-\u318f]/;
const KANA_PATTERN = /[\u3040-\u30ff]/;
const CJK_PATTERN = /[\u4e00-\u9fff]/;

export function detectTrackLanguage(title: string, artist: string): TrackLanguageScript {
  const combined = `${title} ${artist}`;
  if (VIETNAMESE_DIACRITIC_PATTERN.test(combined)) {
    return "vi";
  }
  if (HANGUL_PATTERN.test(combined)) {
    return "ko";
  }
  if (KANA_PATTERN.test(combined)) {
    return "ja";
  }
  if (CJK_PATTERN.test(combined)) {
    return "zh";
  }
  return "latin";
}

export function computeQualityAndFreshnessBonus(
  meta?: CandidateSignalMeta,
  currentYear = new Date().getFullYear()
): number {
  if (!meta) {
    return 0;
  }
  let bonus = 0;
  if (typeof meta.playCount === "number" && Number.isFinite(meta.playCount) && meta.playCount > 0) {
    if (meta.playCount < 50_000) {
      bonus -= 0.25;
    } else {
      bonus += Math.min(0.35, Math.max(0, (Math.log10(meta.playCount) - 4.7) * 0.12));
    }
  }
  if (typeof meta.releaseYear === "number" && Number.isFinite(meta.releaseYear)) {
    const age = currentYear - meta.releaseYear;
    if (age >= 0 && age <= 2) {
      bonus += 0.2;
    } else if (age > 2 && age <= 4) {
      bonus += 0.1;
    }
  }
  return bonus;
}

function computeLanguageAffinityAdj(
  candidateLang: TrackLanguageScript,
  seedLanguages: readonly TrackLanguageScript[] | undefined
): number {
  if (!seedLanguages || seedLanguages.length === 0) {
    return 0;
  }
  const unique = new Set(seedLanguages);
  if (unique.size !== 1) {
    return 0;
  }
  const target = seedLanguages[0]!;
  if (target === "vi") {
    if (candidateLang === "vi") {
      return 0.2;
    }
    if (candidateLang === "ko" || candidateLang === "ja" || candidateLang === "zh") {
      return -0.45;
    }
    return -0.15;
  }
  if (target === "ko" || target === "ja") {
    return candidateLang === target ? 0.2 : -0.35;
  }
  return 0;
}

function getSeedRecencyWeight(seedIndex: number): number {
  if (seedIndex === 0) {
    return 1.0;
  }
  if (seedIndex === 1) {
    return 0.65;
  }
  return 0.5;
}

const JUNK_TITLE_PATTERN =
  /(?:^|[^\p{L}\p{N}])(1\s*hour|1\s*giờ|full\s*album|playlist|nonstop|non-stop|tuyển\s*tập|liên\s*khúc|compilation|top\s*\d+|mix)(?:$|[^\p{L}\p{N}])/iu;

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

export interface RankedSeedCandidate {
  candidate: SearchCandidate;
  reasonSeedId: string;
  channel?: CandidateChannel;
  viaArtistName?: string;
  seedIndex: number;
  rankInSeed: number;
}

function applyArtistDiversityCap<T>(
  items: readonly T[],
  getArtist: (item: T) => string,
  maxPerArtist: number
): T[] {
  if (maxPerArtist <= 0) {
    return [...items];
  }
  const artistCounts = new Map<string, number>();
  const primary: T[] = [];
  const overflow: T[] = [];

  for (const item of items) {
    const artistKey = normalizeArtistKey(getArtist(item));
    if (!artistKey) {
      primary.push(item);
      continue;
    }
    const count = artistCounts.get(artistKey) ?? 0;
    if (count < maxPerArtist) {
      artistCounts.set(artistKey, count + 1);
      primary.push(item);
    } else {
      overflow.push(item);
    }
  }

  return [...primary, ...overflow];
}

export function rankRecommendationCandidates(
  perSeedCandidates: readonly (readonly {
    candidate: SearchCandidate;
    reasonSeedId: string;
    channel?: CandidateChannel;
    viaArtistName?: string;
    inRelatedAndUpNext?: boolean;
  }[])[],
  signals: Pick<
    UserTasteSignals,
    "artistFeedbackScore" | "likedArtistCounts" | "recentArtistCounts"
  > & { recentSessionArtistKeys?: Set<string> },
  maxPerArtist = MAX_TRACKS_PER_ARTIST_IN_BATCH,
  options?: {
    novelScoring?: boolean;
    metaBySourceId?: Record<string, CandidateSignalMeta>;
    seedLanguages?: readonly TrackLanguageScript[];
    currentYear?: number;
    tasteArtistKeys?: ReadonlySet<string> | readonly string[];
  }
): Array<{
  candidate: SearchCandidate;
  reasonSeedId: string;
  score: number;
  channel: CandidateChannel;
  viaArtistName?: string;
}> {
  const novelScoring = options?.novelScoring ?? false;
  const metaBySourceId = options?.metaBySourceId;
  const seedLanguages = options?.seedLanguages;
  const currentYear = options?.currentYear;
  const normalizedTasteArtistKeys = options?.tasteArtistKeys
    ? new Set(
        Array.from(options.tasteArtistKeys, (name) => normalizeArtistKey(name)).filter(Boolean)
      )
    : undefined;

  interface AggregateEntry extends RankedSeedCandidate {
    channel: CandidateChannel;
    inRelatedAndUpNext: boolean;
    seedIndices: Set<number>;
    positionScore: number;
    score: number;
  }

  const bySourceId = new Map<string, AggregateEntry>();

  for (let seedIndex = 0; seedIndex < perSeedCandidates.length; seedIndex += 1) {
    const list = perSeedCandidates[seedIndex]!;
    const recencyWeight = getSeedRecencyWeight(seedIndex);
    for (let rankInSeed = 0; rankInSeed < list.length; rankInSeed += 1) {
      const item = list[rankInSeed]!;
      const sourceId = item.candidate.sourceId.trim();
      if (!sourceId) {
        continue;
      }

      const channel: CandidateChannel = item.channel ?? "up_next";
      const existing = bySourceId.get(sourceId);
      if (!existing) {
        bySourceId.set(sourceId, {
          candidate: item.candidate,
          reasonSeedId: item.reasonSeedId,
          channel,
          viaArtistName: item.viaArtistName,
          inRelatedAndUpNext: Boolean(item.inRelatedAndUpNext),
          seedIndex,
          rankInSeed,
          seedIndices: new Set([seedIndex]),
          positionScore: (1 / (1 + rankInSeed * 0.15)) * recencyWeight,
          score: 0,
        });
      } else {
        if (!existing.seedIndices.has(seedIndex)) {
          existing.seedIndices.add(seedIndex);
          existing.positionScore += (1 / (1 + rankInSeed * 0.15)) * recencyWeight;
        }
        if (item.inRelatedAndUpNext) {
          existing.inRelatedAndUpNext = true;
        }
        if (CHANNEL_BONUS[channel] > CHANNEL_BONUS[existing.channel]) {
          existing.channel = channel;
          existing.viaArtistName = item.viaArtistName;
        }
        if (
          seedIndex < existing.seedIndex ||
          (seedIndex === existing.seedIndex && rankInSeed < existing.rankInSeed)
        ) {
          existing.seedIndex = seedIndex;
          existing.rankInSeed = rankInSeed;
          existing.reasonSeedId = item.reasonSeedId;
        }
      }
    }
  }

  const ranked: AggregateEntry[] = [];
  for (const entry of bySourceId.values()) {
    const occurrences = entry.seedIndices.size;
    const consensusBonus = (occurrences - 1) * 0.8;
    const overlapBonus = entry.inRelatedAndUpNext ? 0.4 : 0;
    const artistKey = normalizeArtistKey(entry.candidate.artist);
    const feedbackAdj = artistKey
      ? Math.max(-1.5, Math.min(1.0, (signals.artistFeedbackScore.get(artistKey) ?? 0) * 0.35))
      : 0;
    const qualityAdj = computeQualityAndFreshnessBonus(
      metaBySourceId?.[entry.candidate.sourceId.trim()],
      currentYear
    );
    const langAdj = computeLanguageAffinityAdj(
      detectTrackLanguage(entry.candidate.title, entry.candidate.artist),
      seedLanguages
    );
    const tasteArtistBonus =
      artistKey && normalizedTasteArtistKeys?.has(artistKey) ? 0.25 : 0;

    if (novelScoring) {
      const channelBonus = CHANNEL_BONUS[entry.channel];
      const freshArtistBonus =
        artistKey && !signals.recentSessionArtistKeys?.has(artistKey) ? 0.3 : 0;
      entry.score =
        entry.positionScore +
        consensusBonus +
        overlapBonus +
        channelBonus +
        freshArtistBonus +
        tasteArtistBonus +
        feedbackAdj +
        qualityAdj +
        langAdj;
    } else {
      const likedBonus = artistKey
        ? Math.min(signals.likedArtistCounts.get(artistKey) ?? 0, 4) * 0.25
        : 0;
      const recentBonus = artistKey
        ? Math.min(signals.recentArtistCounts.get(artistKey) ?? 0, 4) * 0.15
        : 0;
      entry.score =
        entry.positionScore +
        consensusBonus +
        overlapBonus +
        likedBonus +
        recentBonus +
        tasteArtistBonus +
        feedbackAdj +
        qualityAdj +
        langAdj;
    }
    ranked.push(entry);
  }

  ranked.sort((a, b) => {
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    if (a.rankInSeed !== b.rankInSeed) {
      return a.rankInSeed - b.rankInSeed;
    }
    return a.seedIndex - b.seedIndex;
  });

  return applyArtistDiversityCap(
    ranked.map((entry) => ({
      candidate: entry.candidate,
      reasonSeedId: entry.reasonSeedId,
      score: entry.score,
      channel: entry.channel,
      viaArtistName: entry.viaArtistName,
    })),
    (item) => item.candidate.artist,
    maxPerArtist
  );
}

function getTargetNovelCount(limit: number, mode: DiscoveryMode): number {
  if (mode === "discover") {
    return limit;
  }
  if (mode === "familiar") {
    return Math.round(limit * 0.3);
  }
  return Math.round(limit * 0.75);
}

function interleaveNovelAndFamiliar<T>(
  novel: readonly T[],
  familiar: readonly T[],
  mode: DiscoveryMode,
  limit: number
): T[] {
  const result: T[] = [];
  let nIdx = 0;
  let fIdx = 0;

  if (mode === "discover") {
    while (result.length < limit && nIdx < novel.length) {
      result.push(novel[nIdx++]!);
    }
    while (result.length < limit && fIdx < familiar.length) {
      result.push(familiar[fIdx++]!);
    }
    return result;
  }

  if (mode === "balanced") {
    // 3 novel then 1 familiar, leading with novel discoveries
    while (result.length < limit && (nIdx < novel.length || fIdx < familiar.length)) {
      for (let i = 0; i < 3 && result.length < limit && nIdx < novel.length; i += 1) {
        result.push(novel[nIdx++]!);
      }
      if (result.length < limit && fIdx < familiar.length) {
        result.push(familiar[fIdx++]!);
      }
      if (nIdx >= novel.length && fIdx < familiar.length && result.length < limit) {
        result.push(familiar[fIdx++]!);
      }
      if (fIdx >= familiar.length && nIdx < novel.length && result.length < limit) {
        result.push(novel[nIdx++]!);
      }
    }
    return result;
  }

  // familiar: ~30% novel / 70% familiar -> 1 novel every 2-3 familiar
  while (result.length < limit && (nIdx < novel.length || fIdx < familiar.length)) {
    if (result.length < limit && nIdx < novel.length) {
      result.push(novel[nIdx++]!);
    }
    for (let i = 0; i < 2 && result.length < limit && fIdx < familiar.length; i += 1) {
      result.push(familiar[fIdx++]!);
    }
    if (nIdx >= novel.length && fIdx < familiar.length && result.length < limit) {
      result.push(familiar[fIdx++]!);
    }
    if (fIdx >= familiar.length && nIdx < novel.length && result.length < limit) {
      result.push(novel[nIdx++]!);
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
  seenSongKeys: Set<string> = new Set(),
  signals?: Pick<UserTasteSignals, "heardTrackIds" | "heardSongKeys">
): Promise<TrackRow[]> {
  if (needed <= 0) {
    return [];
  }

  const picked: TrackRow[] = [];
  const visibleToUser = or(eq(tracks.sourceType, "youtube"), eq(tracks.uploadedBy, userId));
  const seedArtistLower = seedTrack.artist.trim().toLowerCase();

  const appendUnique = (rows: TrackRow[], requireUnheard = false) => {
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
      if (
        requireUnheard &&
        signals &&
        (signals.heardTrackIds.has(row.id) || signals.heardSongKeys.has(key))
      ) {
        continue;
      }
      excludeIds.add(row.id);
      seenSongKeys.add(key);
      picked.push(row);
    }
  };

  const batchLimit = Math.max(needed * 3, needed + 15);

  // 0. Unheard YouTube tracks in DB (novelty-first fallback)
  if (picked.length < needed && signals) {
    const excludeSet = new Set<string>([...excludeIds, ...signals.heardTrackIds]);
    const excludeArr = Array.from(excludeSet);
    const unheardRows = await database
      .select()
      .from(tracks)
      .where(
        and(
          eq(tracks.sourceType, "youtube"),
          excludeArr.length > 0 ? notInArray(tracks.id, excludeArr) : undefined
        )
      )
      .orderBy(
        seedArtistLower
          ? sql`CASE WHEN lower(btrim(${tracks.artist})) = ${seedArtistLower} THEN 0 ELSE 1 END`
          : sql`1`,
        sql`CASE WHEN ${tracks.cacheStatus} = 'cached' THEN 0 ELSE 1 END`,
        desc(tracks.createdAt)
      )
      .limit(batchLimit);
    appendUnique(unheardRows, true);
  }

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
        seedArtistLower
          ? sql`CASE WHEN lower(btrim(${tracks.artist})) = ${seedArtistLower} THEN 0 ELSE 1 END`
          : sql`1`,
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
  mode?: DiscoveryMode;
  radio?: boolean;
  tasteSignals?: UserTasteSignals;
  tasteArtists?: readonly TasteArtist[];
  tasteArtistKeys?: ReadonlySet<string> | readonly string[];
  exploreRegion?: ExploreRegion;
}

export interface RecommendationsResult {
  seedTrackId: string;
  source: RelatedTracksSource;
  mode: DiscoveryMode;
  tracks: TrackRow[];
  reasonSeedByTrackId: Record<string, string>;
  reasonByTrackId: Record<string, RecommendationReason>;
}

interface TaggedCandidate {
  candidate: SearchCandidate;
  reasonSeedId: string;
  channel: CandidateChannel;
  viaArtistName?: string;
  inRelatedAndUpNext?: boolean;
}

function buildReasonLabel(
  kind: RecommendationReason["kind"],
  seedTitle: string,
  viaArtistName?: string
): string {
  switch (kind) {
    case "radio":
      return `Radio theo ${seedTitle}`;
    case "similar_artist":
      return viaArtistName ? `Nghệ sĩ tương tự · ${viaArtistName}` : `Cùng gu với ${seedTitle}`;
    case "familiar":
      return `Quen thuộc · Hợp gu với ${seedTitle}`;
    default:
      return `Cùng gu với ${seedTitle}`;
  }
}

export async function getRecommendations({
  database,
  musicProvider,
  userId,
  seedTracks,
  excludeIds: rawExcludeIds,
  limit,
  mode: rawMode = "balanced",
  radio = false,
  tasteSignals: providedTasteSignals,
  tasteArtists: providedTasteArtists,
  tasteArtistKeys: providedTasteArtistKeys,
  exploreRegion: providedExploreRegion,
}: GetRecommendationsInput): Promise<RecommendationsResult> {
  const effectiveMode: DiscoveryMode = radio ? "discover" : rawMode;
  const limitedSeeds = radio ? seedTracks.slice(0, 1) : seedTracks.slice(0, MAX_RECOMMENDATION_SEEDS);
  const primarySeed = limitedSeeds[0]!;
  const seedTitleById = new Map<string, string>();
  for (const seed of limitedSeeds) {
    seedTitleById.set(seed.id, seed.title);
  }

  const excludeIds = new Set<string>(rawExcludeIds);
  const seedIdSet = new Set<string>(limitedSeeds.map((seed) => seed.id));
  const seedSourceIds = new Set<string>();
  for (const seed of limitedSeeds) {
    excludeIds.add(seed.id);
    if (seed.sourceType === "youtube" && seed.sourceId) {
      seedSourceIds.add(seed.sourceId.trim());
    }
  }

  const youtubeSeeds = limitedSeeds.filter(
    (seed): seed is TrackRow & { sourceId: string } =>
      seed.sourceType === "youtube" && Boolean(seed.sourceId)
  );
  const initialNonSeedExcludeIds = Array.from(excludeIds).filter((id) => !seedIdSet.has(id));
  const initialNonSeedExcludeSet = new Set<string>(initialNonSeedExcludeIds);
  const needsPrefs =
    !radio && providedTasteArtists === undefined && providedTasteArtistKeys === undefined;
  const hasDiscoveryPool =
    youtubeSeeds.length > 0 && typeof musicProvider.getDiscoveryPool === "function";

  const [tasteSignals, loadedPrefs, initialExcludedRows, discoveryPoolsSettled] = await Promise.all([
    providedTasteSignals ? Promise.resolve(providedTasteSignals) : getUserTasteSignals(userId),
    needsPrefs ? getUserPreferences(userId) : Promise.resolve(null),
    initialNonSeedExcludeIds.length > 0
      ? database
          .select({ sourceId: tracks.sourceId, title: tracks.title, artist: tracks.artist })
          .from(tracks)
          .where(inArray(tracks.id, initialNonSeedExcludeIds))
      : Promise.resolve([]),
    hasDiscoveryPool
      ? Promise.allSettled(
          youtubeSeeds.map((seed) => musicProvider.getDiscoveryPool!(seed.sourceId))
        )
      : Promise.resolve(null),
  ]);

  for (const id of tasteSignals.suppressedTrackIds) {
    excludeIds.add(id);
  }

  let resolvedTasteArtists: readonly TasteArtist[] = providedTasteArtists ?? [];
  let resolvedExploreRegion: ExploreRegion = providedExploreRegion ?? "VN";
  let resolvedTasteArtistKeys: ReadonlySet<string> | readonly string[] | undefined = radio
    ? undefined
    : providedTasteArtistKeys;

  if (needsPrefs && loadedPrefs) {
    resolvedTasteArtists = loadedPrefs.tasteArtists;
    if (providedExploreRegion === undefined) {
      resolvedExploreRegion = loadedPrefs.exploreRegion;
    }
    resolvedTasteArtistKeys = loadedPrefs.tasteArtists.map((artist) => artist.name);
  } else if (!radio && resolvedTasteArtistKeys === undefined && resolvedTasteArtists.length > 0) {
    resolvedTasteArtistKeys = resolvedTasteArtists.map((artist) => artist.name);
  }

  const seenSongKeys = new Set<string>();
  for (const seed of limitedSeeds) {
    seenSongKeys.add(songKey(seed.title, seed.artist));
  }

  const excludedSourceIds = new Set<string>(seedSourceIds);
  for (const row of initialExcludedRows) {
    if (row.sourceId) {
      excludedSourceIds.add(row.sourceId.trim());
    }
    seenSongKeys.add(songKey(row.title, row.artist));
  }

  const extraSuppressedIds = Array.from(tasteSignals.suppressedTrackIds).filter(
    (id) => !seedIdSet.has(id) && !initialNonSeedExcludeSet.has(id)
  );
  if (extraSuppressedIds.length > 0) {
    const extraExcludedRows = await database
      .select({ sourceId: tracks.sourceId, title: tracks.title, artist: tracks.artist })
      .from(tracks)
      .where(inArray(tracks.id, extraSuppressedIds));
    for (const row of extraExcludedRows) {
      if (row.sourceId) {
        excludedSourceIds.add(row.sourceId.trim());
      }
      seenSongKeys.add(songKey(row.title, row.artist));
    }
  }

  const selectedTracks: TrackRow[] = [];
  const reasonSeedByTrackId: Record<string, string> = {};
  const reasonByTrackId: Record<string, RecommendationReason> = {};
  let gotFromProvider = false;
  let gotFromFallback = false;

  if (youtubeSeeds.length > 0) {
    const perSeedLimit = Math.min(
      MAX_RECOMMENDATION_LIMIT,
      Math.max(limit + excludeIds.size, limit * 2)
    );

    const perSeedRaw: TaggedCandidate[][] = [];
    const mergedMetaBySourceId: Record<string, CandidateSignalMeta> = {};
    const seedLanguages = limitedSeeds.map((seed) =>
      detectTrackLanguage(seed.title, seed.artist)
    );
    if (discoveryPoolsSettled) {
      const settled = discoveryPoolsSettled;
      for (let i = 0; i < settled.length; i += 1) {
        const outcome = settled[i]!;
        const seed = youtubeSeeds[i]!;
        if (outcome.status !== "fulfilled") {
          continue;
        }
        const pool = outcome.value;
        if (pool.metaBySourceId) {
          for (const [sid, meta] of Object.entries(pool.metaBySourceId)) {
            const prev = mergedMetaBySourceId[sid];
            mergedMetaBySourceId[sid] = prev
              ? {
                  playCount: prev.playCount ?? meta.playCount,
                  releaseYear: prev.releaseYear ?? meta.releaseYear,
                }
              : meta;
          }
        }
        const upNextSourceIds = new Set(pool.upNextSongs.map((c) => c.sourceId.trim()));
        const seedSeenKeys = new Set<string>(seenSongKeys);
        const seedSeenSourceIds = new Set<string>();
        const list: TaggedCandidate[] = [];

        const pushTagged = (
          candidate: SearchCandidate,
          channel: CandidateChannel,
          viaArtistName?: string,
          inRelatedAndUpNext = false
        ) => {
          const sourceId = candidate.sourceId.trim();
          if (!sourceId || excludedSourceIds.has(sourceId) || seedSeenSourceIds.has(sourceId)) {
            return;
          }
          if (isJunkCandidate(candidate)) {
            return;
          }
          const key = songKey(candidate.title, candidate.artist);
          if (seedSeenKeys.has(key)) {
            return;
          }
          seedSeenSourceIds.add(sourceId);
          seedSeenKeys.add(key);
          list.push({
            candidate,
            reasonSeedId: seed.id,
            channel,
            viaArtistName,
            inRelatedAndUpNext,
          });
        };

        // Interleave relatedSongs, sameArtistTracks, and similarArtistTracks before upNextSongs
        for (const c of pool.relatedSongs) {
          pushTagged(c, "related_song", undefined, upNextSourceIds.has(c.sourceId.trim()));
        }
        for (const c of pool.sameArtistTracks ?? []) {
          pushTagged(c, "same_artist", undefined, upNextSourceIds.has(c.sourceId.trim()));
        }
        for (const sim of pool.similarArtistTracks) {
          pushTagged(
            sim.candidate,
            "similar_artist",
            sim.viaArtistName,
            upNextSourceIds.has(sim.candidate.sourceId.trim())
          );
        }
        for (const c of pool.upNextSongs) {
          pushTagged(c, "up_next");
        }

        if (list.length > 0) {
          perSeedRaw.push(list);
        }
      }
    } else {
      const settled = await Promise.allSettled(
        youtubeSeeds.map((seed) => musicProvider.getRelated(seed.sourceId, perSeedLimit))
      );
      for (let i = 0; i < settled.length; i += 1) {
        const outcome = settled[i]!;
        const seed = youtubeSeeds[i]!;
        if (outcome.status !== "fulfilled") {
          continue;
        }
        const seedSeenKeys = new Set<string>(seenSongKeys);
        const list: TaggedCandidate[] = [];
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
          list.push({ candidate, reasonSeedId: seed.id, channel: "related_song" });
        }
        if (list.length > 0) {
          perSeedRaw.push(list);
        }
      }
    }

    if (
      !radio &&
      tasteSignals.stage === "warming" &&
      resolvedTasteArtists.length > 0 &&
      typeof musicProvider.getArtistProfile === "function"
    ) {
      const onboardingArtists = resolvedTasteArtists.slice(0, 2);
      const profileOutcomes = await Promise.allSettled(
        onboardingArtists.map((artist) =>
          musicProvider.getArtistProfile!(artist.id, {
            artistName: artist.name,
            region: resolvedExploreRegion,
          })
        )
      );

      const perArtistLists: TaggedCandidate[][] = [];
      const seenOnboardingSourceIds = new Set<string>();
      const seenOnboardingSongKeys = new Set<string>(seenSongKeys);

      for (let i = 0; i < onboardingArtists.length; i += 1) {
        const artist = onboardingArtists[i]!;
        const outcome = profileOutcomes[i];
        if (!outcome || outcome.status !== "fulfilled") {
          continue;
        }
        const artistList: TaggedCandidate[] = [];
        for (const candidate of outcome.value.topTracks ?? []) {
          const sid = candidate.sourceId.trim();
          if (
            !sid ||
            excludedSourceIds.has(sid) ||
            seenOnboardingSourceIds.has(sid) ||
            isJunkCandidate(candidate)
          ) {
            continue;
          }
          const key = songKey(candidate.title, candidate.artist);
          if (seenOnboardingSongKeys.has(key)) {
            continue;
          }
          seenOnboardingSourceIds.add(sid);
          seenOnboardingSongKeys.add(key);
          artistList.push({
            candidate,
            reasonSeedId: primarySeed.id,
            channel: "taste_artist",
            viaArtistName: artist.name,
          });
        }
        if (artistList.length > 0) {
          perArtistLists.push(artistList);
        }
      }

      const interleavedOnboarding = interleaveBySeed(perArtistLists);
      if (interleavedOnboarding.length > 0) {
        const baseCandidateCount = perSeedRaw.reduce((sum, list) => sum + list.length, 0);
        const onboardingTarget =
          baseCandidateCount > 0
            ? Math.max(1, Math.round((baseCandidateCount * 0.3) / 0.7))
            : Math.min(interleavedOnboarding.length, limit);
        const mixedOnboarding = interleavedOnboarding.slice(0, onboardingTarget);
        if (mixedOnboarding.length > 0) {
          perSeedRaw.push(mixedOnboarding);
        }
      }
    }

    const novelPerSeed: TaggedCandidate[][] = [];
    const familiarPerSeed: TaggedCandidate[][] = [];
    for (const seedList of perSeedRaw) {
      const novelList: TaggedCandidate[] = [];
      const familiarList: TaggedCandidate[] = [];
      for (const item of seedList) {
        const sKey = songKey(item.candidate.title, item.candidate.artist);
        const isHeard = tasteSignals.heardSongKeys.has(sKey);
        const inCooldown = tasteSignals.recentCooldownSongKeys.has(sKey);

        if (!isHeard && !inCooldown) {
          novelList.push(item);
        } else if (effectiveMode === "familiar") {
          familiarList.push(item);
        } else if (!inCooldown) {
          familiarList.push(item);
        }
      }
      if (novelList.length > 0) {
        novelPerSeed.push(novelList);
      }
      if (familiarList.length > 0) {
        familiarPerSeed.push(familiarList);
      }
    }

    const rankedNovel = rankRecommendationCandidates(
      novelPerSeed,
      tasteSignals,
      effectiveMode === "discover"
        ? MAX_TRACKS_PER_NEW_ARTIST_IN_DISCOVER
        : MAX_TRACKS_PER_NEW_ARTIST_IN_DISCOVER,
      {
        novelScoring: true,
        metaBySourceId: mergedMetaBySourceId,
        seedLanguages,
        tasteArtistKeys: resolvedTasteArtistKeys,
      }
    );
    const rankedFamiliar = rankRecommendationCandidates(
      familiarPerSeed,
      tasteSignals,
      MAX_TRACKS_PER_ARTIST_IN_BATCH,
      {
        novelScoring: false,
        metaBySourceId: mergedMetaBySourceId,
        seedLanguages,
        tasteArtistKeys: resolvedTasteArtistKeys,
      }
    );

    const allUniqueCandidates = new Map<string, SearchCandidate>();
    for (const item of [...rankedNovel, ...rankedFamiliar]) {
      const sid = item.candidate.sourceId.trim();
      if (sid && !allUniqueCandidates.has(sid)) {
        allUniqueCandidates.set(sid, item.candidate);
      }
    }

    if (allUniqueCandidates.size > 0) {
      const upsertedRows = await upsertYouTubeTracks(
        database,
        Array.from(allUniqueCandidates.values())
      );
      const rowsBySourceId = new Map<string, TrackRow>();
      for (const row of upsertedRows) {
        if (row.sourceId) {
          rowsBySourceId.set(row.sourceId.trim(), row);
        }
      }

      interface ResolvedEntry {
        row: TrackRow;
        sourceId: string;
        reasonSeedId: string;
        channel: CandidateChannel;
        viaArtistName?: string;
        adjustedScore: number;
        isFamiliarPool: boolean;
        index: number;
      }

      const finalNovel: ResolvedEntry[] = [];
      const finalFamiliar: ResolvedEntry[] = [];
      const assignedTrackIds = new Set<string>();
      const assignedSongKeys = new Set<string>(seenSongKeys);

      const processPool = (
        items: typeof rankedNovel,
        initialFamiliar: boolean
      ) => {
        const mapped: ResolvedEntry[] = [];
        for (let i = 0; i < items.length; i += 1) {
          const item = items[i]!;
          const sid = item.candidate.sourceId.trim();
          const row = rowsBySourceId.get(sid);
          if (!row || excludeIds.has(row.id) || isJunkCandidate(row)) {
            continue;
          }
          const trackScore = tasteSignals.trackScoreByTrackId.get(row.id) ?? 0;
          const recent3DayPenalty =
            initialFamiliar && tasteSignals.recent3DayTrackIds.has(row.id) ? -1.0 : 0;
          mapped.push({
            row,
            sourceId: sid,
            reasonSeedId: item.reasonSeedId,
            channel: item.channel,
            viaArtistName: item.viaArtistName,
            adjustedScore: item.score + trackScore * 0.35 + recent3DayPenalty,
            isFamiliarPool: initialFamiliar,
            index: i,
          });
        }
        mapped.sort((a, b) => {
          if (b.adjustedScore !== a.adjustedScore) {
            return b.adjustedScore - a.adjustedScore;
          }
          return a.index - b.index;
        });

        for (const entry of mapped) {
          if (assignedTrackIds.has(entry.row.id)) {
            continue;
          }
          const key = songKey(entry.row.title, entry.row.artist);
          if (assignedSongKeys.has(key)) {
            continue;
          }
          const isHeardById = tasteSignals.heardTrackIds.has(entry.row.id);
          const inCooldownById = tasteSignals.recentCooldownTrackIds.has(entry.row.id);

          if (!entry.isFamiliarPool && (isHeardById || inCooldownById)) {
            // Reclassify heard track discovered via DB row ID
            if (effectiveMode === "familiar" || !inCooldownById) {
              assignedTrackIds.add(entry.row.id);
              assignedSongKeys.add(key);
              finalFamiliar.push({ ...entry, isFamiliarPool: true });
            }
            continue;
          }

          assignedTrackIds.add(entry.row.id);
          assignedSongKeys.add(key);
          if (entry.isFamiliarPool) {
            finalFamiliar.push(entry);
          } else {
            finalNovel.push(entry);
          }
        }
      };

      processPool(rankedNovel, false);
      processPool(rankedFamiliar, true);

      const cappedNovel = applyArtistDiversityCap(
        finalNovel,
        (entry) => entry.row.artist,
        MAX_TRACKS_PER_NEW_ARTIST_IN_DISCOVER
      );
      const cappedFamiliar = applyArtistDiversityCap(
        finalFamiliar,
        (entry) => entry.row.artist,
        MAX_TRACKS_PER_ARTIST_IN_BATCH
      );

      const targetNovel = getTargetNovelCount(limit, effectiveMode);
      const selectedNovelSlice = cappedNovel.slice(0, Math.min(cappedNovel.length, Math.max(targetNovel, limit - cappedFamiliar.length)));
      const selectedFamiliarSlice = cappedFamiliar.slice(0, Math.max(0, limit - Math.min(targetNovel, cappedNovel.length)));

      const mixed = interleaveNovelAndFamiliar(
        selectedNovelSlice,
        selectedFamiliarSlice,
        effectiveMode,
        limit
      );

      const finalMixed =
        effectiveMode === "balanced"
          ? applyArtistDiversityCap(mixed, (entry) => entry.row.artist, MAX_TRACKS_PER_ARTIST_IN_BATCH)
          : mixed;

      for (const entry of finalMixed) {
        if (selectedTracks.length >= limit) {
          break;
        }
        if (excludeIds.has(entry.row.id)) {
          continue;
        }
        excludeIds.add(entry.row.id);
        seenSongKeys.add(songKey(entry.row.title, entry.row.artist));
        selectedTracks.push(entry.row);
        reasonSeedByTrackId[entry.row.id] = entry.reasonSeedId;

        const seedTitle = seedTitleById.get(entry.reasonSeedId) ?? primarySeed.title;
        const reasonKind: RecommendationReason["kind"] = radio
          ? "radio"
          : entry.isFamiliarPool
            ? "familiar"
            : entry.channel === "taste_artist"
              ? "taste_artist"
              : entry.channel === "similar_artist"
                ? "similar_artist"
                : "similar_track";
        const reasonLabel =
          !radio && !entry.isFamiliarPool && entry.channel === "taste_artist"
            ? entry.viaArtistName
              ? `Từ nghệ sĩ bạn chọn · ${entry.viaArtistName}`
              : "Từ nghệ sĩ bạn chọn"
            : !radio && !entry.isFamiliarPool && entry.channel === "same_artist"
              ? `Cùng nghệ sĩ · ${entry.row.artist}`
              : buildReasonLabel(reasonKind, seedTitle, entry.viaArtistName);
        reasonByTrackId[entry.row.id] = {
          kind: reasonKind,
          label: reasonLabel,
          ...(reasonKind === "taste_artist" ? {} : { seedTrackId: entry.reasonSeedId }),
        };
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
      seenSongKeys,
      tasteSignals
    );
    if (fallbackRows.length > 0) {
      for (const row of fallbackRows) {
        selectedTracks.push(row);
        reasonSeedByTrackId[row.id] = primarySeed.id;
        const isHeard = tasteSignals.heardTrackIds.has(row.id);
        const reasonKind: RecommendationReason["kind"] = radio
          ? "radio"
          : isHeard
            ? "familiar"
            : "similar_track";
        reasonByTrackId[row.id] = {
          kind: reasonKind,
          label: buildReasonLabel(reasonKind, primarySeed.title),
          seedTrackId: primarySeed.id,
        };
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
    mode: effectiveMode,
    tracks: selectedTracks,
    reasonSeedByTrackId,
    reasonByTrackId,
  };
}
