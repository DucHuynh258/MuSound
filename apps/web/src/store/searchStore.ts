"use client";

import type { SearchCandidate, SearchResponse, Track } from "@musound/shared";
import { create } from "zustand";
import { ApiError, resolveYouTubeUrl, searchYouTube } from "../lib/api";

export type SearchFetcher = (query: string) => Promise<SearchResponse>;
export type YouTubeResolver = (url: string) => Promise<Track>;

interface SearchState {
  query: string;
  candidates: SearchCandidate[];
  cached: boolean;
  hasSearched: boolean;
  searching: boolean;
  resolvingUrl: boolean;
  resolvingSourceId: string | null;
  error: string | null;
  setQuery: (query: string) => void;
  search: (query: string, fetcher?: SearchFetcher) => Promise<void>;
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

const initialState = {
  query: "",
  candidates: [] as SearchCandidate[],
  cached: false,
  hasSearched: false,
  searching: false,
  resolvingUrl: false,
  resolvingSourceId: null as string | null,
  error: null as string | null,
};

export const useSearchStore = create<SearchState>((set) => ({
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

  resolveUrl: async (url, sourceId = null, resolver = resolveYouTubeUrl) => {
    set({
      resolvingUrl: sourceId === null,
      resolvingSourceId: sourceId,
      error: null,
    });
    try {
      const track = await resolver(url.trim());
      set({
        resolvingUrl: false,
        resolvingSourceId: null,
        error: null,
      });
      return track;
    } catch (error) {
      set({
        resolvingUrl: false,
        resolvingSourceId: null,
        error: toErrorMessage(error, "Không thể mở đường dẫn YouTube này"),
      });
      throw error;
    }
  },

  clearError: () => set({ error: null }),

  reset: () => set({ ...initialState }),
}));
