"use client";

import type { SearchCandidate, SearchResponse, Track } from "@musound/shared";
import { create } from "zustand";
import { ApiError, resolveYouTubeUrl, searchYouTube } from "../lib/api";
import type { PlayableTrack } from "../lib/localLibrary";
import { useLibraryStore } from "./libraryStore";
import { usePlayerStore } from "./playerStore";
import { useTracksStore } from "./tracksStore";

export type SearchFetcher = (query: string) => Promise<SearchResponse>;
export type YouTubeResolver = (url: string) => Promise<Track>;

export interface YouTubeTrackLookupSources {
  resolvedTracksBySourceId?: Record<string, Track>;
  tracks?: readonly PlayableTrack[];
  likedTracks?: readonly PlayableTrack[];
  historyTracks?: readonly PlayableTrack[];
  currentTrack?: PlayableTrack | null;
  queue?: readonly PlayableTrack[];
}

function isMatchingYouTubeTrack(
  item: PlayableTrack | null | undefined,
  sourceId: string
): item is Track {
  return Boolean(item && item.sourceType === "youtube" && item.sourceId === sourceId);
}

export function findYouTubeTrackBySourceId(
  sourceId: string,
  sources: YouTubeTrackLookupSources
): Track | null {
  const cached = sources.resolvedTracksBySourceId?.[sourceId];
  if (cached) {
    return cached;
  }

  const lists = [sources.tracks, sources.likedTracks, sources.historyTracks, sources.queue];
  for (const list of lists) {
    if (!Array.isArray(list)) {
      continue;
    }
    const found = list.find((item) => isMatchingYouTubeTrack(item, sourceId));
    if (found) {
      return found;
    }
  }

  if (isMatchingYouTubeTrack(sources.currentTrack, sourceId)) {
    return sources.currentTrack;
  }

  return null;
}

function findExistingCandidateTrack(
  sourceId: string,
  resolvedTracksBySourceId: Record<string, Track>
): Track | null {
  const tracksState = useTracksStore.getState?.();
  const libraryState = useLibraryStore.getState?.();
  const playerState = usePlayerStore.getState?.();

  return findYouTubeTrackBySourceId(sourceId, {
    resolvedTracksBySourceId,
    tracks: tracksState?.tracks,
    likedTracks: libraryState?.likedTracks,
    historyTracks: libraryState?.historyTracks,
    currentTrack: playerState?.currentTrack,
    queue: playerState?.queue,
  });
}

interface SearchState {
  query: string;
  candidates: SearchCandidate[];
  cached: boolean;
  hasSearched: boolean;
  searching: boolean;
  resolvingUrl: boolean;
  resolvingSourceId: string | null;
  resolvingSourceIds: string[];
  resolvedTracksBySourceId: Record<string, Track>;
  error: string | null;
  setQuery: (query: string) => void;
  search: (query: string, fetcher?: SearchFetcher) => Promise<void>;
  resolveCandidate: (
    candidate: SearchCandidate,
    resolver?: YouTubeResolver
  ) => Promise<Track>;
  resolveUrl: (
    url: string,
    sourceId?: string | null,
    resolver?: YouTubeResolver
  ) => Promise<Track>;
  clearError: () => void;
  reset: () => void;
}

function toErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    return error.message;
  }
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return fallback;
}

const inFlightResolutions = new Map<string, Promise<Track>>();
let resolutionGeneration = 0;

function removeResolvingSourceId(ids: string[], sourceId: string): string[] {
  return ids.filter((id) => id !== sourceId);
}

const initialState = {
  query: "",
  candidates: [] as SearchCandidate[],
  cached: false,
  hasSearched: false,
  searching: false,
  resolvingUrl: false,
  resolvingSourceId: null as string | null,
  resolvingSourceIds: [] as string[],
  resolvedTracksBySourceId: {} as Record<string, Track>,
  error: null as string | null,
};

export const useSearchStore = create<SearchState>((set, get) => ({
  ...initialState,

  setQuery: (query) => set({ query }),

  search: async (rawQuery, fetcher = searchYouTube) => {
    const trimmed = rawQuery.trim();
    if (!trimmed) {
      set({ error: "Vui lòng nhập từ khóa hoặc dán đường dẫn YouTube" });
      return;
    }

    set({ query: rawQuery, searching: true, error: null });
    try {
      const result = await fetcher(trimmed);
      set({
        candidates: result.candidates,
        cached: Boolean(result.cached),
        hasSearched: true,
        searching: false,
        error: null,
      });
    } catch (error) {
      set({
        searching: false,
        hasSearched: true,
        error: toErrorMessage(error, "Không thể tìm kiếm bài hát trên YouTube lúc này"),
      });
    }
  },

  resolveCandidate: (candidate, resolver = resolveYouTubeUrl) => {
    const sourceId = candidate.sourceId;
    const existing = findExistingCandidateTrack(sourceId, get().resolvedTracksBySourceId);
    if (existing) {
      return Promise.resolve(existing);
    }

    const inFlight = inFlightResolutions.get(sourceId);
    if (inFlight) {
      return inFlight;
    }

    const gen = resolutionGeneration;
    set((state) => {
      const nextIds = state.resolvingSourceIds.includes(sourceId)
        ? state.resolvingSourceIds
        : [...state.resolvingSourceIds, sourceId];
      return {
        resolvingSourceIds: nextIds,
        resolvingSourceId: sourceId,
        error: null,
      };
    });

    let promise: Promise<Track> | null = null;
    promise = (async () => {
      try {
        const track = await resolver(candidate.webpageUrl.trim());
        if (gen === resolutionGeneration) {
          set((state) => {
            const nextIds = removeResolvingSourceId(state.resolvingSourceIds, sourceId);
            return {
              resolvedTracksBySourceId: {
                ...state.resolvedTracksBySourceId,
                [sourceId]: track,
              },
              resolvingSourceIds: nextIds,
              resolvingSourceId: nextIds[nextIds.length - 1] ?? null,
              error: null,
            };
          });
        }
        return track;
      } catch (error) {
        if (gen === resolutionGeneration) {
          set((state) => {
            const nextIds = removeResolvingSourceId(state.resolvingSourceIds, sourceId);
            return {
              resolvingSourceIds: nextIds,
              resolvingSourceId: nextIds[nextIds.length - 1] ?? null,
              error: toErrorMessage(error, "Không thể mở bài hát YouTube này"),
            };
          });
        }
        throw error;
      } finally {
        if (promise && inFlightResolutions.get(sourceId) === promise) {
          inFlightResolutions.delete(sourceId);
        }
      }
    })();

    inFlightResolutions.set(sourceId, promise);
    return promise;
  },

  resolveUrl: async (url, sourceId = null, resolver = resolveYouTubeUrl) => {
    const gen = resolutionGeneration;
    const trimmed = url.trim();

    if (sourceId !== null) {
      const inFlight = inFlightResolutions.get(sourceId);
      if (inFlight) {
        return inFlight;
      }
    }

    set((state) => {
      if (sourceId === null) {
        return {
          resolvingUrl: true,
          resolvingSourceId: null,
          error: null,
        };
      }
      const nextIds = state.resolvingSourceIds.includes(sourceId)
        ? state.resolvingSourceIds
        : [...state.resolvingSourceIds, sourceId];
      return {
        resolvingUrl: false,
        resolvingSourceIds: nextIds,
        resolvingSourceId: sourceId,
        error: null,
      };
    });

    let promise: Promise<Track> | null = null;
    promise = (async () => {
      try {
        const track = await resolver(trimmed);
        if (gen === resolutionGeneration) {
          const cacheKey =
            sourceId ?? (track.sourceType === "youtube" && track.sourceId ? track.sourceId : null);
          set((state) => {
            const nextIds =
              sourceId === null
                ? state.resolvingSourceIds
                : removeResolvingSourceId(state.resolvingSourceIds, sourceId);
            return {
              resolvingUrl: sourceId === null ? false : state.resolvingUrl,
              resolvingSourceIds: nextIds,
              resolvingSourceId:
                sourceId === null ? null : (nextIds[nextIds.length - 1] ?? null),
              resolvedTracksBySourceId: cacheKey
                ? { ...state.resolvedTracksBySourceId, [cacheKey]: track }
                : state.resolvedTracksBySourceId,
              error: null,
            };
          });
        }
        return track;
      } catch (error) {
        if (gen === resolutionGeneration) {
          set((state) => {
            const nextIds =
              sourceId === null
                ? state.resolvingSourceIds
                : removeResolvingSourceId(state.resolvingSourceIds, sourceId);
            return {
              resolvingUrl: sourceId === null ? false : state.resolvingUrl,
              resolvingSourceIds: nextIds,
              resolvingSourceId:
                sourceId === null ? null : (nextIds[nextIds.length - 1] ?? null),
              error: toErrorMessage(error, "Không thể mở đường dẫn YouTube này"),
            };
          });
        }
        throw error;
      } finally {
        if (sourceId !== null && promise && inFlightResolutions.get(sourceId) === promise) {
          inFlightResolutions.delete(sourceId);
        }
      }
    })();

    if (sourceId !== null) {
      inFlightResolutions.set(sourceId, promise);
    }

    return promise;
  },

  clearError: () => set({ error: null }),

  reset: () => {
    resolutionGeneration += 1;
    inFlightResolutions.clear();
    set({
      ...initialState,
      resolvingSourceIds: [],
      resolvedTracksBySourceId: {},
    });
  },
}));
