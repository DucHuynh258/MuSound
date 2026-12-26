import type {
  DiscoveryMode,
  ExploreRegion,
  HomeFeedResponse,
  OnboardingStatus,
  RelatedTracksResponse,
  Track,
} from "@musound/shared";
import { fetchHomeFeed, fetchRecommendations } from "./api";
import { type PlayableTrack, isLocalTrack } from "./localLibrary";

export const HOME_RECOMMENDATIONS_LIMIT = 20;
export const MAX_HOME_SEED_TRACKS = 3;

export type RecommendationsFetcher = (
  seedIds: string[],
  options?: { limit?: number; mode?: DiscoveryMode }
) => Promise<RelatedTracksResponse>;

export type HomeFeedFetcher = (options?: {
  limit?: number;
  refresh?: boolean;
}) => Promise<HomeFeedResponse>;

const recommendationsCache = new Map<string, Track[]>();
const inFlightRequests = new Map<string, Promise<Track[]>>();
const homeFeedCache = new Map<string, HomeFeedResponse>();
const inFlightHomeFeedRequests = new Map<string, Promise<HomeFeedResponse>>();
let cacheGeneration = 0;

export function pickRecommendationSeedTracks(
  historyTracks: readonly PlayableTrack[],
  likedTracks: readonly PlayableTrack[],
  maxSeeds = MAX_HOME_SEED_TRACKS
): Track[] {
  const picked: Track[] = [];
  const seen = new Set<string>();

  for (const track of historyTracks) {
    if (picked.length >= maxSeeds) {
      return picked;
    }
    if (!isLocalTrack(track) && !seen.has(track.id)) {
      seen.add(track.id);
      picked.push(track);
    }
  }
  for (const track of likedTracks) {
    if (picked.length >= maxSeeds) {
      return picked;
    }
    if (!isLocalTrack(track) && !seen.has(track.id)) {
      seen.add(track.id);
      picked.push(track);
    }
  }
  return picked;
}

export function pickRecommendationSeedTrack(
  historyTracks: readonly PlayableTrack[],
  likedTracks: readonly PlayableTrack[]
): Track | null {
  return pickRecommendationSeedTracks(historyTracks, likedTracks, 1)[0] ?? null;
}

function normalizeSeedKey(seedInput: string | readonly string[]): {
  seedIds: string[];
  cacheKey: string;
} {
  const raw = Array.isArray(seedInput) ? seedInput : [seedInput];
  const seedIds = Array.from(new Set(raw.filter(Boolean))).slice(0, MAX_HOME_SEED_TRACKS);
  return { seedIds, cacheKey: seedIds.join(",") };
}

export function getCachedHomeRecommendations(
  seedInput: string | readonly string[]
): Track[] | undefined {
  const { cacheKey } = normalizeSeedKey(seedInput);
  if (!cacheKey) {
    return undefined;
  }
  return recommendationsCache.get(cacheKey);
}

export function getAllCachedHomeRecommendationIds(): string[] {
  const ids = new Set<string>();
  for (const tracks of recommendationsCache.values()) {
    for (const track of tracks) {
      if (track?.id) {
        ids.add(track.id);
      }
    }
  }
  return Array.from(ids);
}

export function loadHomeRecommendations(
  seedInput: string | readonly string[],
  fetcher: RecommendationsFetcher = fetchRecommendations,
  options?: { forceRefresh?: boolean }
): Promise<Track[]> {
  const { seedIds, cacheKey } = normalizeSeedKey(seedInput);
  if (!cacheKey) {
    return Promise.resolve([]);
  }
  if (options?.forceRefresh) {
    recommendationsCache.delete(cacheKey);
    inFlightRequests.delete(cacheKey);
  }
  if (recommendationsCache.has(cacheKey)) {
    return Promise.resolve(recommendationsCache.get(cacheKey) ?? []);
  }

  const existing = inFlightRequests.get(cacheKey);
  if (existing) {
    return existing;
  }

  const generation = cacheGeneration;
  const promise = fetcher(seedIds, { limit: HOME_RECOMMENDATIONS_LIMIT, mode: "discover" })
    .then((response) => {
      const tracks = response?.tracks ?? [];
      if (generation === cacheGeneration) {
        recommendationsCache.set(cacheKey, tracks);
      }
      return tracks;
    })
    .finally(() => {
      if (generation === cacheGeneration) {
        inFlightRequests.delete(cacheKey);
      }
    });

  inFlightRequests.set(cacheKey, promise);
  return promise;
}

export function buildHomeFeedCacheKey(input: {
  onboardingStatus?: OnboardingStatus;
  exploreRegion?: ExploreRegion;
  tasteArtistIds?: readonly string[];
  tasteGenreParams?: readonly string[];
  seedIds?: readonly string[];
}): string {
  const status = input.onboardingStatus ?? "pending";
  const region = input.exploreRegion ?? "VN";
  const artists = Array.from(new Set((input.tasteArtistIds ?? []).filter(Boolean))).sort();
  const genres = Array.from(new Set((input.tasteGenreParams ?? []).filter(Boolean))).sort();
  const seeds = Array.from(new Set((input.seedIds ?? []).filter(Boolean))).slice(
    0,
    MAX_HOME_SEED_TRACKS
  );
  return `${status}|${region}|a:${artists.join(",")}|g:${genres.join(",")}|s:${seeds.join(",")}`;
}

export function getCachedHomeFeed(cacheKey = "default"): HomeFeedResponse | undefined {
  return homeFeedCache.get(cacheKey);
}

export function loadHomeFeed(
  fetcher: HomeFeedFetcher = fetchHomeFeed,
  options?: { cacheKey?: string; forceRefresh?: boolean; limit?: number; refresh?: boolean }
): Promise<HomeFeedResponse> {
  const cacheKey = options?.cacheKey ?? "default";
  if (options?.forceRefresh) {
    homeFeedCache.delete(cacheKey);
    inFlightHomeFeedRequests.delete(cacheKey);
  }
  if (homeFeedCache.has(cacheKey)) {
    return Promise.resolve(homeFeedCache.get(cacheKey)!);
  }

  const existing = inFlightHomeFeedRequests.get(cacheKey);
  if (existing) {
    return existing;
  }

  const generation = cacheGeneration;
  const fetchOptions =
    options?.limit !== undefined || options?.refresh !== undefined
      ? { limit: options.limit, refresh: options.refresh }
      : undefined;
  const promise = fetcher(fetchOptions)
    .then((response) => {
      if (generation === cacheGeneration) {
        homeFeedCache.set(cacheKey, response);
      }
      return response;
    })
    .finally(() => {
      if (generation === cacheGeneration) {
        inFlightHomeFeedRequests.delete(cacheKey);
      }
    });

  inFlightHomeFeedRequests.set(cacheKey, promise);
  return promise;
}

export function removeTrackFromHomeCaches(trackId: string): void {
  if (!trackId) {
    return;
  }
  for (const [key, tracks] of recommendationsCache.entries()) {
    const filtered = tracks.filter((track) => track.id !== trackId);
    if (filtered.length !== tracks.length) {
      recommendationsCache.set(key, filtered);
    }
  }
  for (const [key, feed] of homeFeedCache.entries()) {
    const nextPrimaryTracks = feed.primaryShelf.tracks.filter((track) => track.id !== trackId);
    const hasReason =
      feed.primaryShelf.reasonByTrackId !== undefined &&
      Object.prototype.hasOwnProperty.call(feed.primaryShelf.reasonByTrackId, trackId);
    const primaryChanged =
      nextPrimaryTracks.length !== feed.primaryShelf.tracks.length || hasReason;

    const currentCommunity = feed.communityShelf;
    const nextCommunityTracks = currentCommunity
      ? currentCommunity.tracks.filter((track) => track.id !== trackId)
      : null;
    const communityChanged =
      currentCommunity !== null &&
      nextCommunityTracks !== null &&
      nextCommunityTracks.length !== currentCommunity.tracks.length;

    if (!primaryChanged && !communityChanged) {
      continue;
    }

    let nextReasonByTrackId = feed.primaryShelf.reasonByTrackId;
    if (hasReason && nextReasonByTrackId) {
      const rest = { ...nextReasonByTrackId };
      delete rest[trackId];
      nextReasonByTrackId = rest;
    }

    homeFeedCache.set(key, {
      ...feed,
      primaryShelf: primaryChanged
        ? {
            ...feed.primaryShelf,
            tracks: nextPrimaryTracks,
            reasonByTrackId: nextReasonByTrackId,
          }
        : feed.primaryShelf,
      communityShelf: communityChanged
        ? nextCommunityTracks && nextCommunityTracks.length > 0
          ? {
              ...currentCommunity,
              tracks: nextCommunityTracks,
            }
          : null
        : currentCommunity,
    });
  }
}

export function clearHomeRecommendationsCache(): void {
  cacheGeneration += 1;
  recommendationsCache.clear();
  inFlightRequests.clear();
  homeFeedCache.clear();
  inFlightHomeFeedRequests.clear();
}
