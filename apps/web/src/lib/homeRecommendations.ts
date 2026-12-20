import type { RelatedTracksResponse, Track } from "@musound/shared";
import { fetchRelatedTracks } from "./api";
import { type PlayableTrack, isLocalTrack } from "./localLibrary";

export const HOME_RECOMMENDATIONS_LIMIT = 12;

export type RelatedTracksFetcher = (
  seedTrackId: string,
  options?: { limit?: number }
) => Promise<RelatedTracksResponse>;

const recommendationsCache = new Map<string, Track[]>();
const inFlightRequests = new Map<string, Promise<Track[]>>();
let cacheGeneration = 0;

export function pickRecommendationSeedTrack(
  historyTracks: readonly PlayableTrack[],
  likedTracks: readonly PlayableTrack[]
): Track | null {
  for (const track of historyTracks) {
    if (!isLocalTrack(track)) {
      return track;
    }
  }
  for (const track of likedTracks) {
    if (!isLocalTrack(track)) {
      return track;
    }
  }
  return null;
}

export function getCachedHomeRecommendations(seedTrackId: string): Track[] | undefined {
  return recommendationsCache.get(seedTrackId);
}

export function loadHomeRecommendations(
  seedTrackId: string,
  fetcher: RelatedTracksFetcher = fetchRelatedTracks
): Promise<Track[]> {
  if (recommendationsCache.has(seedTrackId)) {
    return Promise.resolve(recommendationsCache.get(seedTrackId) ?? []);
  }

  const existing = inFlightRequests.get(seedTrackId);
  if (existing) {
    return existing;
  }

  const generation = cacheGeneration;
  const promise = fetcher(seedTrackId, { limit: HOME_RECOMMENDATIONS_LIMIT })
    .then((response) => {
      const tracks = response?.tracks ?? [];
      if (generation === cacheGeneration) {
        recommendationsCache.set(seedTrackId, tracks);
      }
      return tracks;
    })
    .finally(() => {
      if (generation === cacheGeneration) {
        inFlightRequests.delete(seedTrackId);
      }
    });

  inFlightRequests.set(seedTrackId, promise);
  return promise;
}

export function clearHomeRecommendationsCache(): void {
  cacheGeneration += 1;
  recommendationsCache.clear();
  inFlightRequests.clear();
}
