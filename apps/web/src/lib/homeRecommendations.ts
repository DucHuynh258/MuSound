import type { DiscoveryMode, RelatedTracksResponse, Track } from "@musound/shared";
import { fetchRecommendations } from "./api";
import { type PlayableTrack, isLocalTrack } from "./localLibrary";

export const HOME_RECOMMENDATIONS_LIMIT = 20;
export const MAX_HOME_SEED_TRACKS = 3;

export type RecommendationsFetcher = (
  seedIds: string[],
  options?: { limit?: number; mode?: DiscoveryMode }
) => Promise<RelatedTracksResponse>;

const recommendationsCache = new Map<string, Track[]>();
const inFlightRequests = new Map<string, Promise<Track[]>>();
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

export function clearHomeRecommendationsCache(): void {
  cacheGeneration += 1;
  recommendationsCache.clear();
  inFlightRequests.clear();
}
