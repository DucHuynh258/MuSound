import {
  type ExploreOverviewResponse,
  type ExploreRegion,
  type ExploreShelf,
  type ExploreShelfItem,
  type HomeFeedResponse,
  type MoodGenreItem,
  type RecommendationReason,
  type SearchCandidate,
  type TasteArtist,
  type TasteGenre,
  type UserPreferences,
} from "@musound/shared";
import { and, desc, eq, inArray, or } from "drizzle-orm";
import { LRUCache } from "lru-cache";
import { db } from "../db/index.js";
import { type TrackRow, likes, playHistory, tracks } from "../db/schema.js";
import { toPublicTrack, upsertYouTubeTracks } from "../lib/tracks.js";
import {
  type CommunityTrendingEntry,
  getCommunityTrending,
} from "./communityTrending.js";
import {
  type UserTasteSignals,
  classifyRecommendationStage,
  getUserTasteSignals,
  normalizeArtistKey,
  songKey,
} from "./feedback.js";
import type { MusicProvider } from "./music.js";
import { getUserPreferences } from "./preferences.js";
import {
  MAX_RECOMMENDATION_LIMIT,
  MAX_RECOMMENDATION_SEEDS,
  MAX_TRACKS_PER_ARTIST_IN_BATCH,
  type TrackLanguageScript,
  computeTasteWeight,
  detectTrackLanguage,
  getRecommendations,
  isJunkCandidate,
} from "./recommendations.js";

export { classifyRecommendationStage };

export const DEFAULT_HOME_FEED_LIMIT = 20;
export const MAX_TASTE_ARTISTS_PER_FETCH = 4;
export const MAX_TASTE_GENRES_PER_FETCH = 2;
export const MAX_GENRE_SHELF_ITEMS = 20;
const MIN_PRIMARY_TRACKS_FOR_SKIP_FALLBACK = 4;
const COMMUNITY_FALLBACK_SHARE = 0.25;

const REGION_DISPLAY_NAMES: Record<ExploreRegion, string> = {
  VN: "Việt Nam",
  US: "US-UK",
  KR: "Hàn Quốc",
  JP: "Nhật Bản",
  GB: "Anh Quốc",
};

const CHART_SHELF_TITLE_PATTERN =
  /chart|bảng xếp hạng|top|thịnh hành|trending|nổi bật|phổ biến/i;

const ROTATION_CACHE_TTL_MS = 60 * 60 * 1000;
const rotationOffsetByUser = new LRUCache<string, number>({
  max: 500,
  ttl: ROTATION_CACHE_TTL_MS,
});

export function clearHomeFeedRotationCache(): void {
  rotationOffsetByUser.clear();
}

export async function getActivitySnapshot(
  _userId: string,
  tasteSignals: UserTasteSignals
): Promise<{ activityScore: number; stage: UserTasteSignals["stage"] }> {
  return {
    activityScore: tasteSignals.activityScore,
    stage: tasteSignals.stage,
  };
}

/**
 * Infers distinctive non-latin Unicode scripts from candidate/profile text.
 * Excludes "latin" so generic ASCII titles do not leak unrelated tracks into
 * an onboarded user's primary shelf.
 */
export function inferredScript(
  items: readonly { title: string; artist: string }[]
): Set<TrackLanguageScript> {
  const scripts = new Set<TrackLanguageScript>();
  for (const item of items) {
    const lang = detectTrackLanguage(item.title, item.artist);
    if (lang !== "latin") {
      scripts.add(lang);
    }
  }
  return scripts;
}

function rotateSlice<T>(items: readonly T[], offset: number, maxCount: number): T[] {
  if (items.length === 0) {
    return [];
  }
  const start = ((offset % items.length) + items.length) % items.length;
  const result: T[] = [];
  const limit = Math.min(maxCount, items.length);
  for (let i = 0; i < limit; i += 1) {
    result.push(items[(start + i) % items.length]!);
  }
  return result;
}

function nextRotationOffset(userId: string, artistCount: number, refresh: boolean): number {
  const current = rotationOffsetByUser.get(userId) ?? 0;
  if (!refresh || artistCount <= 1) {
    return current;
  }
  const step = artistCount > MAX_TASTE_ARTISTS_PER_FETCH ? MAX_TASTE_ARTISTS_PER_FETCH : 1;
  const next = (current + step) % artistCount;
  rotationOffsetByUser.set(userId, next);
  return next;
}

export interface TasteCandidateItem {
  candidate: SearchCandidate;
  baseScore: number;
  rank: number;
  reason: RecommendationReason;
}

function candidateFromTrackRow(row: TrackRow): SearchCandidate | null {
  if (row.sourceType !== "youtube" || !row.sourceId) {
    return null;
  }
  return {
    sourceId: row.sourceId,
    title: row.title,
    artist: row.artist,
    durationSec: row.durationSec,
    thumbnailUrl: row.thumbnailUrl,
    webpageUrl: `https://www.youtube.com/watch?v=${encodeURIComponent(row.sourceId)}`,
  };
}

function buildGenreShelf(
  genre: TasteGenre,
  rawShelves: readonly ExploreShelf[],
  fallbackTracks: readonly SearchCandidate[]
): ExploreShelf | null {
  const items: ExploreShelfItem[] = [];
  const seenKeys = new Set<string>();

  for (const shelf of rawShelves) {
    for (const item of shelf.items) {
      if (items.length >= MAX_GENRE_SHELF_ITEMS) {
        break;
      }
      if (item.kind === "track") {
        if (isJunkCandidate(item.track)) {
          continue;
        }
        const key = `t:${item.track.sourceId}`;
        if (seenKeys.has(key)) {
          continue;
        }
        seenKeys.add(key);
        items.push(item);
      } else {
        const key = `c:${item.collection.kind}:${item.collection.id}`;
        if (seenKeys.has(key)) {
          continue;
        }
        seenKeys.add(key);
        items.push(item);
      }
    }
    if (items.length >= MAX_GENRE_SHELF_ITEMS) {
      break;
    }
  }

  if (items.length === 0 && fallbackTracks.length > 0) {
    for (const track of fallbackTracks) {
      if (items.length >= MAX_GENRE_SHELF_ITEMS) {
        break;
      }
      if (isJunkCandidate(track)) {
        continue;
      }
      const key = `t:${track.sourceId}`;
      if (seenKeys.has(key)) {
        continue;
      }
      seenKeys.add(key);
      items.push({ kind: "track", track });
    }
  }

  if (items.length === 0) {
    return null;
  }

  return {
    id: `home-genre-${genre.id}`,
    title: `Tuyển chọn · ${genre.title}`,
    subtitle: "Theo thể loại bạn thích",
    items,
  };
}

async function fetchArtistTopTracks(
  musicProvider: MusicProvider,
  artist: TasteArtist,
  region: ExploreRegion
): Promise<SearchCandidate[]> {
  if (typeof musicProvider.getArtistProfile === "function") {
    try {
      const profile = await musicProvider.getArtistProfile(artist.id, {
        artistName: artist.name,
        region,
      });
      if (profile.topTracks.length > 0) {
        return profile.topTracks;
      }
    } catch {
      // Fall through to catalog search
    }
  }

  if (typeof musicProvider.searchCatalog === "function") {
    try {
      const result = await musicProvider.searchCatalog(artist.name, {
        source: "ytmusic",
        type: "song",
      });
      if (result.candidates.length > 0) {
        return result.candidates;
      }
    } catch {
      // Fall through to search
    }
  }

  try {
    return await musicProvider.search(artist.name);
  } catch {
    return [];
  }
}

async function fetchGenreData(
  musicProvider: MusicProvider,
  genre: TasteGenre,
  region: ExploreRegion
): Promise<{ shelves: ExploreShelf[]; tracks: SearchCandidate[] }> {
  let shelves: ExploreShelf[] = [];
  if (typeof musicProvider.getMoodCategory === "function") {
    try {
      const response = await musicProvider.getMoodCategory(genre.params, region);
      shelves = response.shelves ?? [];
    } catch {
      shelves = [];
    }
  }

  const tracksFromShelves: SearchCandidate[] = [];
  for (const shelf of shelves) {
    for (const item of shelf.items) {
      if (item.kind === "track") {
        tracksFromShelves.push(item.track);
      }
    }
  }

  if (tracksFromShelves.length > 0) {
    return { shelves, tracks: tracksFromShelves };
  }

  if (typeof musicProvider.searchCatalog === "function") {
    try {
      const result = await musicProvider.searchCatalog(genre.title, {
        source: "ytmusic",
        type: "song",
      });
      if (result.candidates.length > 0) {
        return { shelves, tracks: result.candidates };
      }
    } catch {
      // Fall through to search
    }
  }

  try {
    const fallback = await musicProvider.search(genre.title);
    return { shelves, tracks: fallback };
  } catch {
    return { shelves, tracks: [] };
  }
}

export async function buildTasteCandidates(input: {
  musicProvider: MusicProvider;
  prefs: Pick<UserPreferences, "exploreRegion" | "tasteArtists" | "tasteGenres">;
  userId: string;
  communityEntries: readonly CommunityTrendingEntry[];
  refresh?: boolean;
}): Promise<{
  candidates: TasteCandidateItem[];
  genreShelves: ExploreShelf[];
}> {
  const { musicProvider, prefs, userId, communityEntries, refresh = false } = input;
  const offset = nextRotationOffset(userId, prefs.tasteArtists.length, refresh);
  const selectedArtists = rotateSlice(prefs.tasteArtists, offset, MAX_TASTE_ARTISTS_PER_FETCH);
  const selectedGenres = rotateSlice(prefs.tasteGenres, refresh ? offset : 0, MAX_TASTE_GENRES_PER_FETCH);

  const [artistOutcomes, genreOutcomes] = await Promise.all([
    Promise.allSettled(
      selectedArtists.map((artist) => fetchArtistTopTracks(musicProvider, artist, prefs.exploreRegion))
    ),
    Promise.allSettled(
      selectedGenres.map((genre) => fetchGenreData(musicProvider, genre, prefs.exploreRegion))
    ),
  ]);

  const bySourceId = new Map<string, TasteCandidateItem>();
  let rankCursor = 0;

  const pushCandidate = (
    candidate: SearchCandidate,
    baseScore: number,
    reason: RecommendationReason
  ) => {
    const sid = candidate.sourceId.trim();
    if (!sid || isJunkCandidate(candidate)) {
      return;
    }
    const existing = bySourceId.get(sid);
    if (!existing) {
      bySourceId.set(sid, {
        candidate,
        baseScore,
        rank: rankCursor++,
        reason,
      });
    } else if (baseScore > existing.baseScore) {
      existing.baseScore = baseScore;
      existing.reason = reason;
    }
  };

  const representativeSeeds: Array<{ sourceId: string; artistName: string }> = [];
  for (let i = 0; i < selectedArtists.length; i += 1) {
    const artist = selectedArtists[i]!;
    const outcome = artistOutcomes[i];
    if (!outcome || outcome.status !== "fulfilled") {
      continue;
    }
    const artistTracks = outcome.value;
    let pickedSeed = false;
    for (let j = 0; j < artistTracks.length; j += 1) {
      const candidate = artistTracks[j]!;
      const posScore = 1 / (1 + j * 0.15);
      pushCandidate(candidate, 1.0 + posScore, {
        kind: "taste_artist",
        label: `Từ nghệ sĩ bạn chọn · ${artist.name}`,
      });
      if (!pickedSeed && !isJunkCandidate(candidate) && candidate.sourceId.trim()) {
        pickedSeed = true;
        if (representativeSeeds.length < 2) {
          representativeSeeds.push({
            sourceId: candidate.sourceId.trim(),
            artistName: artist.name,
          });
        }
      }
    }
  }

  if (representativeSeeds.length > 0 && typeof musicProvider.getDiscoveryPool === "function") {
    const poolOutcomes = await Promise.allSettled(
      representativeSeeds.map((seed) => musicProvider.getDiscoveryPool!(seed.sourceId))
    );
    for (let i = 0; i < poolOutcomes.length; i += 1) {
      const outcome = poolOutcomes[i];
      if (!outcome || outcome.status !== "fulfilled") {
        continue;
      }
      const fallbackArtistName = representativeSeeds[i]!.artistName;
      const similar = outcome.value.similarArtistTracks ?? [];
      for (let j = 0; j < similar.length; j += 1) {
        const entry = similar[j]!;
        const viaName = entry.viaArtistName?.trim() || fallbackArtistName;
        const posScore = 1 / (1 + j * 0.15);
        pushCandidate(entry.candidate, 0.75 + posScore * 0.85, {
          kind: "similar_artist",
          label: `Tương tự ${viaName}`,
        });
      }
    }
  }

  const genreShelves: ExploreShelf[] = [];
  for (let i = 0; i < selectedGenres.length; i += 1) {
    const genre = selectedGenres[i]!;
    const outcome = genreOutcomes[i];
    if (!outcome || outcome.status !== "fulfilled") {
      continue;
    }
    const { shelves, tracks: genreTracks } = outcome.value;
    for (let j = 0; j < genreTracks.length; j += 1) {
      const candidate = genreTracks[j]!;
      const posScore = 1 / (1 + j * 0.15);
      pushCandidate(candidate, 0.65 + posScore * 0.75, {
        kind: "taste_genre",
        label: `Thể loại ${genre.title}`,
      });
    }
    const builtShelf = buildGenreShelf(genre, shelves, genreTracks);
    if (builtShelf) {
      genreShelves.push(builtShelf);
    }
  }

  const scriptSeedItems =
    bySourceId.size > 0
      ? Array.from(bySourceId.values()).map((item) => ({
          title: item.candidate.title,
          artist: item.candidate.artist,
        }))
      : prefs.tasteArtists.map((artist) => ({ title: "", artist: artist.name }));
  const inferredScripts = inferredScript(scriptSeedItems);

  const selectedArtistKeys = new Set(
    prefs.tasteArtists.map((artist) => normalizeArtistKey(artist.name)).filter(Boolean)
  );

  for (const entry of communityEntries) {
    const candidate = candidateFromTrackRow(entry.track);
    if (!candidate || isJunkCandidate(candidate)) {
      continue;
    }
    const artistKey = normalizeArtistKey(candidate.artist);
    const matchesArtist = Boolean(artistKey && selectedArtistKeys.has(artistKey));
    const matchesScript = inferredScripts.has(
      detectTrackLanguage(candidate.title, candidate.artist)
    );

    if (!matchesArtist && !matchesScript) {
      continue;
    }

    const logBonus = Math.min(0.4, Math.log1p(Math.max(0, entry.score)) * 0.1);
    const boost = matchesArtist ? 0.95 + logBonus : 0.35 + logBonus * 0.75;
    const sid = candidate.sourceId.trim();
    const existing = bySourceId.get(sid);
    if (existing) {
      existing.baseScore += boost;
      if (matchesArtist) {
        existing.reason = {
          kind: "community_trending",
          label: "Đang thịnh hành trên MuSound",
        };
      }
    } else {
      bySourceId.set(sid, {
        candidate,
        baseScore: matchesArtist ? 1.0 + boost : 0.55 + boost,
        rank: rankCursor++,
        reason: {
          kind: "community_trending",
          label: "Đang thịnh hành trên MuSound",
        },
      });
    }
  }

  return {
    candidates: Array.from(bySourceId.values()),
    genreShelves: genreShelves.slice(0, MAX_TASTE_GENRES_PER_FETCH),
  };
}

export async function applyFeedQualityGuards(input: {
  candidates: readonly TasteCandidateItem[];
  tasteSignals: UserTasteSignals;
  limit: number;
}): Promise<{
  tracks: TrackRow[];
  reasonByTrackId: Record<string, RecommendationReason>;
}> {
  if (!db || input.candidates.length === 0) {
    return { tracks: [], reasonByTrackId: {} };
  }

  const nonJunk = input.candidates.filter((item) => !isJunkCandidate(item.candidate));
  if (nonJunk.length === 0) {
    return { tracks: [], reasonByTrackId: {} };
  }

  const upsertedRows = await upsertYouTubeTracks(
    db,
    nonJunk.map((item) => item.candidate)
  );
  const rowBySourceId = new Map<string, TrackRow>();
  for (const row of upsertedRows) {
    if (row.sourceId) {
      rowBySourceId.set(row.sourceId.trim(), row);
    }
  }

  const suppressedSongKeys = new Set<string>();
  if (input.tasteSignals.suppressedTrackIds.size > 0) {
    const suppressedRows = await db
      .select({ title: tracks.title, artist: tracks.artist })
      .from(tracks)
      .where(inArray(tracks.id, Array.from(input.tasteSignals.suppressedTrackIds)));
    for (const row of suppressedRows) {
      const sKey = songKey(row.title, row.artist);
      if (sKey !== "|") {
        suppressedSongKeys.add(sKey);
      }
    }
  }

  const scored: Array<{
    row: TrackRow;
    score: number;
    rank: number;
    reason: RecommendationReason;
  }> = [];

  for (const item of nonJunk) {
    const row = rowBySourceId.get(item.candidate.sourceId.trim());
    if (!row) {
      continue;
    }
    if (input.tasteSignals.suppressedTrackIds.has(row.id)) {
      continue;
    }
    const sKey = songKey(row.title, row.artist);
    if (sKey !== "|" && suppressedSongKeys.has(sKey)) {
      continue;
    }

    const trackScore = input.tasteSignals.trackScoreByTrackId.get(row.id) ?? 0;
    const trackAdj = Math.max(-1.8, Math.min(1.0, trackScore * 0.35));
    const artistKey = normalizeArtistKey(row.artist);
    const artistScore = artistKey
      ? (input.tasteSignals.artistFeedbackScore.get(artistKey) ?? 0)
      : 0;
    const artistAdj = Math.max(-1.8, Math.min(1.0, artistScore * 0.35));

    scored.push({
      row,
      score: item.baseScore + trackAdj + artistAdj,
      rank: item.rank,
      reason: item.reason,
    });
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    return a.rank - b.rank;
  });

  const seenTrackIds = new Set<string>();
  const seenSongKeys = new Set<string>();
  const artistCounts = new Map<string, number>();
  const selectedRows: TrackRow[] = [];
  const reasonByTrackId: Record<string, RecommendationReason> = {};

  for (const entry of scored) {
    if (selectedRows.length >= input.limit) {
      break;
    }
    if (seenTrackIds.has(entry.row.id)) {
      continue;
    }
    const sKey = songKey(entry.row.title, entry.row.artist);
    if (sKey !== "|" && seenSongKeys.has(sKey)) {
      continue;
    }
    const artistKey = normalizeArtistKey(entry.row.artist);
    if (artistKey) {
      const count = artistCounts.get(artistKey) ?? 0;
      if (count >= MAX_TRACKS_PER_ARTIST_IN_BATCH) {
        continue;
      }
      artistCounts.set(artistKey, count + 1);
    }
    seenTrackIds.add(entry.row.id);
    if (sKey !== "|") {
      seenSongKeys.add(sKey);
    }
    selectedRows.push(entry.row);
    reasonByTrackId[entry.row.id] = entry.reason;
  }

  return { tracks: selectedRows, reasonByTrackId };
}

function buildColdPrimarySubtitle(prefs: Pick<UserPreferences, "tasteArtists" | "tasteGenres">): string {
  const hasArtists = prefs.tasteArtists.length > 0;
  const hasGenres = prefs.tasteGenres.length > 0;
  if (hasArtists && hasGenres) {
    return "Dựa trên nghệ sĩ và thể loại bạn đã chọn";
  }
  if (hasArtists) {
    return "Dựa trên nghệ sĩ bạn đã chọn";
  }
  return "Dựa trên thể loại bạn đã chọn";
}

interface BlendItem {
  track: TrackRow;
  reason?: RecommendationReason;
}

async function getBehavioralSeedTracks(
  userId: string,
  tasteSignals: UserTasteSignals,
  maxSeeds = MAX_RECOMMENDATION_SEEDS
): Promise<TrackRow[]> {
  if (!db) {
    return [];
  }

  const visibleToUser = or(eq(tracks.sourceType, "youtube"), eq(tracks.uploadedBy, userId));
  const [historyRows, likedRows] = await Promise.all([
    db
      .select({ track: tracks })
      .from(playHistory)
      .innerJoin(tracks, eq(playHistory.trackId, tracks.id))
      .where(and(eq(playHistory.userId, userId), visibleToUser))
      .orderBy(desc(playHistory.playedAt))
      .limit(20),
    db
      .select({ track: tracks })
      .from(likes)
      .innerJoin(tracks, eq(likes.trackId, tracks.id))
      .where(and(eq(likes.userId, userId), visibleToUser))
      .orderBy(desc(likes.createdAt))
      .limit(10),
  ]);

  const picked: TrackRow[] = [];
  const seenIds = new Set<string>();

  for (const list of [historyRows, likedRows]) {
    for (const entry of list) {
      if (picked.length >= maxSeeds) {
        return picked;
      }
      const row = entry.track;
      if (seenIds.has(row.id) || tasteSignals.suppressedTrackIds.has(row.id)) {
        continue;
      }
      seenIds.add(row.id);
      picked.push(row);
    }
  }

  return picked;
}

function interleaveByWeight(
  tasteItems: readonly BlendItem[],
  behavioralItems: readonly BlendItem[],
  tasteWeight: number,
  limit: number
): { tracks: TrackRow[]; reasonByTrackId: Record<string, RecommendationReason> } {
  const selected: TrackRow[] = [];
  const reasonByTrackId: Record<string, RecommendationReason> = {};
  const seenTrackIds = new Set<string>();
  const seenSongKeys = new Set<string>();
  const artistCounts = new Map<string, number>();

  let tasteIdx = 0;
  let behIdx = 0;
  let tastePicked = 0;

  const takeNext = (
    list: readonly BlendItem[],
    startIdx: number
  ): { item: BlendItem; nextIdx: number } | null => {
    for (let i = startIdx; i < list.length; i += 1) {
      const item = list[i]!;
      if (seenTrackIds.has(item.track.id)) {
        continue;
      }
      const sKey = songKey(item.track.title, item.track.artist);
      if (sKey !== "|" && seenSongKeys.has(sKey)) {
        continue;
      }
      const aKey = normalizeArtistKey(item.track.artist);
      if (aKey && (artistCounts.get(aKey) ?? 0) >= MAX_TRACKS_PER_ARTIST_IN_BATCH) {
        continue;
      }
      return { item, nextIdx: i + 1 };
    }
    return null;
  };

  const commit = (item: BlendItem, isTaste: boolean) => {
    seenTrackIds.add(item.track.id);
    const sKey = songKey(item.track.title, item.track.artist);
    if (sKey !== "|") {
      seenSongKeys.add(sKey);
    }
    const aKey = normalizeArtistKey(item.track.artist);
    if (aKey) {
      artistCounts.set(aKey, (artistCounts.get(aKey) ?? 0) + 1);
    }
    selected.push(item.track);
    if (item.reason) {
      reasonByTrackId[item.track.id] = item.reason;
    }
    if (isTaste) {
      tastePicked += 1;
    }
  };

  while (selected.length < limit) {
    const nextTaste = takeNext(tasteItems, tasteIdx);
    const nextBeh = takeNext(behavioralItems, behIdx);
    if (!nextTaste && !nextBeh) {
      break;
    }
    if (!nextTaste) {
      commit(nextBeh!.item, false);
      behIdx = nextBeh!.nextIdx;
      continue;
    }
    if (!nextBeh) {
      commit(nextTaste.item, true);
      tasteIdx = nextTaste.nextIdx;
      continue;
    }
    const nextTotal = selected.length + 1;
    const desiredTaste = nextTotal * tasteWeight;
    const pickTaste =
      Math.abs(tastePicked + 1 - desiredTaste) <= Math.abs(tastePicked - desiredTaste);
    if (pickTaste) {
      commit(nextTaste.item, true);
      tasteIdx = nextTaste.nextIdx;
    } else {
      commit(nextBeh.item, false);
      behIdx = nextBeh.nextIdx;
    }
  }

  return { tracks: selected, reasonByTrackId };
}

function orderOverviewShelves(shelves: readonly ExploreShelf[]): ExploreShelf[] {
  const preferred: ExploreShelf[] = [];
  const rest: ExploreShelf[] = [];
  for (const shelf of shelves) {
    if (CHART_SHELF_TITLE_PATTERN.test(shelf.title)) {
      preferred.push(shelf);
    } else {
      rest.push(shelf);
    }
  }
  return [...preferred, ...rest];
}

async function fetchExploreOverviewSafe(
  musicProvider: MusicProvider,
  region: ExploreRegion
): Promise<ExploreOverviewResponse | null> {
  if (typeof musicProvider.getExploreOverview !== "function") {
    return null;
  }
  try {
    return await musicProvider.getExploreOverview(region);
  } catch {
    return null;
  }
}

function buildRegionalShelf(
  region: ExploreRegion,
  overview: ExploreOverviewResponse | null
): ExploreShelf | null {
  if (!overview || overview.shelves.length === 0) {
    return null;
  }

  const ordered = orderOverviewShelves(overview.shelves);
  const items: ExploreShelfItem[] = [];
  const seenKeys = new Set<string>();

  for (const shelf of ordered) {
    for (const item of shelf.items) {
      if (items.length >= MAX_GENRE_SHELF_ITEMS) {
        break;
      }
      if (item.kind === "track") {
        if (isJunkCandidate(item.track)) {
          continue;
        }
        const key = `t:${item.track.sourceId}`;
        if (seenKeys.has(key)) {
          continue;
        }
        seenKeys.add(key);
        items.push(item);
      } else {
        const key = `c:${item.collection.kind}:${item.collection.id}`;
        if (seenKeys.has(key)) {
          continue;
        }
        seenKeys.add(key);
        items.push(item);
      }
    }
    if (items.length >= MAX_GENRE_SHELF_ITEMS) {
      break;
    }
  }

  if (items.length === 0) {
    return null;
  }

  return {
    id: `home-regional-${region.toLowerCase()}`,
    title: `Nổi bật tại ${REGION_DISPLAY_NAMES[region]}`,
    subtitle: "Bảng xếp hạng và nội dung thịnh hành",
    items,
  };
}

function buildRegionalFallbackCandidates(
  region: ExploreRegion,
  overview: ExploreOverviewResponse | null
): TasteCandidateItem[] {
  if (!overview || overview.shelves.length === 0) {
    return [];
  }

  const regionName = REGION_DISPLAY_NAMES[region];
  const ordered = orderOverviewShelves(overview.shelves);
  const seenSourceIds = new Set<string>();
  const candidates: TasteCandidateItem[] = [];
  let rank = 0;

  for (const shelf of ordered) {
    for (const item of shelf.items) {
      if (item.kind !== "track") {
        continue;
      }
      const sid = item.track.sourceId.trim();
      if (!sid || seenSourceIds.has(sid) || isJunkCandidate(item.track)) {
        continue;
      }
      seenSourceIds.add(sid);
      candidates.push({
        candidate: item.track,
        baseScore: 1 / (1 + rank * 0.05),
        rank,
        reason: {
          kind: "regional_chart",
          label: `Nổi bật tại ${regionName}`,
        },
      });
      rank += 1;
    }
  }

  return candidates;
}

function buildCommunityFallbackCandidates(
  entries: readonly CommunityTrendingEntry[],
  tasteSignals: UserTasteSignals
): TasteCandidateItem[] {
  const candidates: TasteCandidateItem[] = [];
  let rank = 0;

  for (const entry of entries) {
    if (
      tasteSignals.suppressedTrackIds.has(entry.track.id) ||
      tasteSignals.heardTrackIds.has(entry.track.id)
    ) {
      continue;
    }
    const sKey = songKey(entry.track.title, entry.track.artist);
    if (sKey !== "|" && tasteSignals.heardSongKeys.has(sKey)) {
      continue;
    }
    const candidate = candidateFromTrackRow(entry.track);
    if (!candidate || isJunkCandidate(candidate)) {
      continue;
    }
    candidates.push({
      candidate,
      baseScore: 1 / (1 + rank * 0.05),
      rank,
      reason: {
        kind: "community_trending",
        label: "Đang thịnh hành trên MuSound",
      },
    });
    rank += 1;
  }

  return candidates;
}

function blendRegionalAndCommunity(input: {
  regionalTracks: readonly TrackRow[];
  regionalReasons: Record<string, RecommendationReason>;
  communityTracks: readonly TrackRow[];
  communityReasons: Record<string, RecommendationReason>;
  limit: number;
}): {
  tracks: TrackRow[];
  reasonByTrackId: Record<string, RecommendationReason>;
  regionalCount: number;
  communityCount: number;
} {
  const { regionalTracks, regionalReasons, communityTracks, communityReasons, limit } = input;
  const maxCommunity =
    regionalTracks.length === 0 ? limit : Math.floor(limit * COMMUNITY_FALLBACK_SHARE);

  const selected: TrackRow[] = [];
  const reasonByTrackId: Record<string, RecommendationReason> = {};
  const seenTrackIds = new Set<string>();
  const seenSongKeys = new Set<string>();
  const artistCounts = new Map<string, number>();

  let regIdx = 0;
  let commIdx = 0;
  let regionalCount = 0;
  let communityCount = 0;

  const tryPush = (row: TrackRow, reason: RecommendationReason): boolean => {
    if (seenTrackIds.has(row.id)) {
      return false;
    }
    const sKey = songKey(row.title, row.artist);
    if (sKey !== "|" && seenSongKeys.has(sKey)) {
      return false;
    }
    const artistKey = normalizeArtistKey(row.artist);
    if (artistKey) {
      const count = artistCounts.get(artistKey) ?? 0;
      if (count >= MAX_TRACKS_PER_ARTIST_IN_BATCH) {
        return false;
      }
      artistCounts.set(artistKey, count + 1);
    }
    seenTrackIds.add(row.id);
    if (sKey !== "|") {
      seenSongKeys.add(sKey);
    }
    selected.push(row);
    reasonByTrackId[row.id] = reason;
    return true;
  };

  const pullNextRegional = (): boolean => {
    while (regIdx < regionalTracks.length) {
      const row = regionalTracks[regIdx++]!;
      const reason = regionalReasons[row.id] ?? {
        kind: "regional_chart",
        label: "Nổi bật theo khu vực",
      };
      if (tryPush(row, reason)) {
        regionalCount += 1;
        return true;
      }
    }
    return false;
  };

  const pullNextCommunity = (): boolean => {
    if (communityCount >= maxCommunity) {
      return false;
    }
    while (commIdx < communityTracks.length) {
      const row = communityTracks[commIdx++]!;
      const reason = communityReasons[row.id] ?? {
        kind: "community_trending",
        label: "Đang thịnh hành trên MuSound",
      };
      if (tryPush(row, reason)) {
        communityCount += 1;
        return true;
      }
    }
    return false;
  };

  // Interleave ~3 regional tracks per 1 community track so both appear early.
  while (selected.length < limit) {
    let addedInRound = false;
    for (let r = 0; r < 3 && selected.length < limit; r += 1) {
      if (pullNextRegional()) {
        addedInRound = true;
      }
    }
    if (selected.length < limit && pullNextCommunity()) {
      addedInRound = true;
    }
    if (!addedInRound) {
      break;
    }
  }

  // Top up remaining slots from regional if community cap stopped early.
  while (selected.length < limit && pullNextRegional()) {
    // Keep filling
  }

  return { tracks: selected, reasonByTrackId, regionalCount, communityCount };
}

export async function getHomeRecommendationsFeed(input: {
  musicProvider: MusicProvider;
  userId: string;
  limit?: number;
  refresh?: boolean;
}): Promise<HomeFeedResponse> {
  const safeLimit =
    typeof input.limit === "number" && Number.isFinite(input.limit) && input.limit > 0
      ? Math.min(MAX_RECOMMENDATION_LIMIT, Math.max(1, Math.floor(input.limit)))
      : DEFAULT_HOME_FEED_LIMIT;

  const [prefs, tasteSignals, community] = await Promise.all([
    getUserPreferences(input.userId),
    getUserTasteSignals(input.userId),
    getCommunityTrending({ userId: input.userId, limit: safeLimit }),
  ]);

  const { activityScore, stage } = await getActivitySnapshot(input.userId, tasteSignals);

  const communityShelf =
    community.entries.length > 0
      ? {
          title: "Đang thịnh hành trên MuSound",
          subtitle:
            community.window === "30d"
              ? "Được nghe và yêu thích nhiều trong 30 ngày qua"
              : "Những bài hát được cộng đồng MuSound yêu thích",
          tracks: community.entries.map((entry) => toPublicTrack(entry.track)),
        }
      : null;

  const hasTasteProfile = prefs.tasteArtists.length > 0 || prefs.tasteGenres.length > 0;
  if (stage === "cold" && hasTasteProfile) {
    const { candidates, genreShelves } = await buildTasteCandidates({
      musicProvider: input.musicProvider,
      prefs,
      userId: input.userId,
      communityEntries: community.entries,
      refresh: input.refresh,
    });

    const guarded = await applyFeedQualityGuards({
      candidates,
      tasteSignals,
      limit: safeLimit,
    });

    let regionalShelf: ExploreShelf | null = null;
    let moods: MoodGenreItem[] = [];
    if (guarded.tracks.length < MIN_PRIMARY_TRACKS_FOR_SKIP_FALLBACK) {
      const overview = await fetchExploreOverviewSafe(input.musicProvider, prefs.exploreRegion);
      regionalShelf = buildRegionalShelf(prefs.exploreRegion, overview);
      moods = overview?.moods ?? [];
    }

    return {
      stage,
      activityScore,
      onboardingStatus: prefs.onboardingStatus,
      primaryShelf: {
        title: "Dành cho gu nhạc của bạn",
        subtitle: buildColdPrimarySubtitle(prefs),
        tracks: guarded.tracks.map(toPublicTrack),
        reasonByTrackId: guarded.reasonByTrackId,
      },
      genreShelves,
      communityShelf,
      regionalShelf,
      moods,
    };
  }

  if (stage === "cold" && !hasTasteProfile) {
    const overview = await fetchExploreOverviewSafe(input.musicProvider, prefs.exploreRegion);
    const regionalShelf = buildRegionalShelf(prefs.exploreRegion, overview);
    const moods = overview?.moods ?? [];
    const regionalCandidates = buildRegionalFallbackCandidates(prefs.exploreRegion, overview);
    const communityCandidates = buildCommunityFallbackCandidates(community.entries, tasteSignals);

    const [guardedRegional, guardedCommunity] = await Promise.all([
      applyFeedQualityGuards({
        candidates: regionalCandidates,
        tasteSignals,
        limit: Math.max(safeLimit, regionalCandidates.length),
      }),
      applyFeedQualityGuards({
        candidates: communityCandidates,
        tasteSignals,
        limit: Math.max(safeLimit, communityCandidates.length),
      }),
    ]);

    const blended = blendRegionalAndCommunity({
      regionalTracks: guardedRegional.tracks,
      regionalReasons: guardedRegional.reasonByTrackId,
      communityTracks: guardedCommunity.tracks,
      communityReasons: guardedCommunity.reasonByTrackId,
      limit: safeLimit,
    });

    const subtitle =
      blended.regionalCount > 0 && blended.communityCount > 0
        ? "Kết hợp bảng xếp hạng khu vực và cộng đồng MuSound"
        : blended.regionalCount > 0
          ? `Bảng xếp hạng tại ${REGION_DISPLAY_NAMES[prefs.exploreRegion]}`
          : blended.communityCount > 0
            ? "Đang được cộng đồng MuSound nghe nhiều"
            : undefined;

    return {
      stage,
      activityScore,
      onboardingStatus: prefs.onboardingStatus,
      primaryShelf: {
        title: blended.tracks.length > 0 ? "Gợi ý nổi bật hôm nay" : "",
        subtitle,
        tracks: blended.tracks.map(toPublicTrack),
        reasonByTrackId: blended.reasonByTrackId,
      },
      genreShelves: [],
      communityShelf,
      regionalShelf,
      moods,
    };
  }

  if (stage === "warming" && db) {
    const behavioralSeeds = await getBehavioralSeedTracks(input.userId, tasteSignals);
    const tasteArtistNames = prefs.tasteArtists.map((artist) => artist.name);
    const tasteWeight = computeTasteWeight(activityScore);

    if (hasTasteProfile && behavioralSeeds.length > 0) {
      const [tasteResult, behavioralResult] = await Promise.all([
        buildTasteCandidates({
          musicProvider: input.musicProvider,
          prefs,
          userId: input.userId,
          communityEntries: community.entries,
          refresh: input.refresh,
        }),
        getRecommendations({
          database: db,
          musicProvider: input.musicProvider,
          userId: input.userId,
          seedTracks: behavioralSeeds,
          excludeIds: [],
          limit: safeLimit,
          mode: "discover",
          radio: false,
          tasteSignals,
          tasteArtists: [],
          tasteArtistKeys: tasteArtistNames,
          exploreRegion: prefs.exploreRegion,
        }),
      ]);

      const tasteGuarded = await applyFeedQualityGuards({
        candidates: tasteResult.candidates,
        tasteSignals,
        limit: safeLimit,
      });

      const blended = interleaveByWeight(
        tasteGuarded.tracks.map((track) => ({
          track,
          reason: tasteGuarded.reasonByTrackId[track.id],
        })),
        behavioralResult.tracks.map((track) => ({
          track,
          reason: behavioralResult.reasonByTrackId[track.id],
        })),
        tasteWeight,
        safeLimit
      );

      return {
        stage,
        activityScore,
        onboardingStatus: prefs.onboardingStatus,
        primaryShelf: {
          title: "Dành cho bạn",
          subtitle: "Kết hợp gu bạn chọn và bài bạn vừa nghe",
          seedTrackId: behavioralSeeds[0]?.id ?? null,
          tracks: blended.tracks.map(toPublicTrack),
          reasonByTrackId: blended.reasonByTrackId,
        },
        genreShelves: tasteResult.genreShelves.slice(0, MAX_TASTE_GENRES_PER_FETCH),
        communityShelf,
        regionalShelf: null,
        moods: [],
      };
    }

    if (hasTasteProfile) {
      const { candidates, genreShelves } = await buildTasteCandidates({
        musicProvider: input.musicProvider,
        prefs,
        userId: input.userId,
        communityEntries: community.entries,
        refresh: input.refresh,
      });
      const guarded = await applyFeedQualityGuards({
        candidates,
        tasteSignals,
        limit: safeLimit,
      });

      return {
        stage,
        activityScore,
        onboardingStatus: prefs.onboardingStatus,
        primaryShelf: {
          title: "Dành cho gu nhạc của bạn",
          subtitle: buildColdPrimarySubtitle(prefs),
          tracks: guarded.tracks.map(toPublicTrack),
          reasonByTrackId: guarded.reasonByTrackId,
        },
        genreShelves,
        communityShelf,
        regionalShelf: null,
        moods: [],
      };
    }

    if (behavioralSeeds.length > 0) {
      const behavioralResult = await getRecommendations({
        database: db,
        musicProvider: input.musicProvider,
        userId: input.userId,
        seedTracks: behavioralSeeds,
        excludeIds: [],
        limit: safeLimit,
        mode: "discover",
        radio: false,
        tasteSignals,
        tasteArtists: [],
        tasteArtistKeys: tasteArtistNames,
        exploreRegion: prefs.exploreRegion,
      });

      return {
        stage,
        activityScore,
        onboardingStatus: prefs.onboardingStatus,
        primaryShelf: {
          title: "Khám phá mới cho bạn",
          subtitle: `Bài chưa nghe hợp gu với "${behavioralSeeds[0]!.title}"`,
          seedTrackId: behavioralSeeds[0]!.id,
          tracks: behavioralResult.tracks.map(toPublicTrack),
          reasonByTrackId: behavioralResult.reasonByTrackId,
        },
        genreShelves: [],
        communityShelf,
        regionalShelf: null,
        moods: [],
      };
    }
  }

  if (stage === "warm" && db) {
    const behavioralSeeds = await getBehavioralSeedTracks(input.userId, tasteSignals);
    const tasteArtistNames = prefs.tasteArtists.map((artist) => artist.name);

    if (behavioralSeeds.length > 0) {
      const behavioralResult = await getRecommendations({
        database: db,
        musicProvider: input.musicProvider,
        userId: input.userId,
        seedTracks: behavioralSeeds,
        excludeIds: [],
        limit: safeLimit,
        mode: "discover",
        radio: false,
        tasteSignals,
        tasteArtists: [],
        tasteArtistKeys: tasteArtistNames,
        exploreRegion: prefs.exploreRegion,
      });

      if (behavioralResult.tracks.length > 0) {
        return {
          stage,
          activityScore,
          onboardingStatus: prefs.onboardingStatus,
          primaryShelf: {
            title: "Khám phá mới cho bạn",
            subtitle: `Bài chưa nghe hợp gu với "${behavioralSeeds[0]!.title}"`,
            seedTrackId: behavioralSeeds[0]!.id,
            tracks: behavioralResult.tracks.map(toPublicTrack),
            reasonByTrackId: behavioralResult.reasonByTrackId,
          },
          genreShelves: [],
          communityShelf,
          regionalShelf: null,
          moods: [],
        };
      }
    }

    if (hasTasteProfile) {
      const { candidates } = await buildTasteCandidates({
        musicProvider: input.musicProvider,
        prefs,
        userId: input.userId,
        communityEntries: community.entries,
        refresh: input.refresh,
      });
      const guarded = await applyFeedQualityGuards({
        candidates,
        tasteSignals,
        limit: safeLimit,
      });

      return {
        stage,
        activityScore,
        onboardingStatus: prefs.onboardingStatus,
        primaryShelf: {
          title: "Dành cho gu nhạc của bạn",
          subtitle: "Dựa trên gu âm nhạc bạn đã chọn",
          tracks: guarded.tracks.map(toPublicTrack),
          reasonByTrackId: guarded.reasonByTrackId,
        },
        genreShelves: [],
        communityShelf,
        regionalShelf: null,
        moods: [],
      };
    }
  }

  return {
    stage,
    activityScore,
    onboardingStatus: prefs.onboardingStatus,
    primaryShelf: {
      title: "",
      tracks: [],
    },
    genreShelves: [],
    communityShelf,
    regionalShelf: null,
    moods: [],
  };
}
