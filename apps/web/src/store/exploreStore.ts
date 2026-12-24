"use client";

import type {
  ExploreMoodResponse,
  ExploreOverviewResponse,
  ExploreRegion,
  ExternalCollectionDetail,
  ExternalCollectionKind,
  SearchCollectionCandidate,
} from "@musound/shared";
import { create } from "zustand";
import {
  ApiError,
  fetchExploreMood,
  fetchExploreOverview,
  fetchExternalCollectionDetail,
  fetchHomeAlbums,
} from "../lib/api";

export interface ExploreClient {
  fetchExploreOverview: (region?: ExploreRegion) => Promise<ExploreOverviewResponse>;
  fetchExploreMood: (params: string, region?: ExploreRegion) => Promise<ExploreMoodResponse>;
  fetchHomeAlbums: () => Promise<SearchCollectionCandidate[]>;
  fetchExternalCollectionDetail: (
    kind: ExternalCollectionKind,
    id: string
  ) => Promise<ExternalCollectionDetail>;
}

let customClient: ExploreClient | null = null;

export function setExploreClient(client: ExploreClient | null): void {
  customClient = client;
}

function getClient(): ExploreClient {
  return (
    customClient ?? {
      fetchExploreOverview,
      fetchExploreMood,
      fetchHomeAlbums,
      fetchExternalCollectionDetail,
    }
  );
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

interface ExploreState {
  overviewByRegion: Partial<Record<ExploreRegion, ExploreOverviewResponse>>;
  loadingOverview: boolean;
  overviewError: string | null;

  moodByKey: Record<string, ExploreMoodResponse>;
  selectedMoodParams: string | null;
  loadingMood: boolean;
  moodError: string | null;

  homeAlbums: SearchCollectionCandidate[];
  homeAlbumsLoaded: boolean;
  loadingHomeAlbums: boolean;

  collectionDetailsByKey: Record<string, ExternalCollectionDetail>;
  loadingCollectionKey: string | null;
  collectionError: string | null;

  loadOverview: (region: ExploreRegion, options?: { force?: boolean }) => Promise<void>;
  loadMood: (params: string, region: ExploreRegion, options?: { force?: boolean }) => Promise<void>;
  setSelectedMoodParams: (params: string | null) => void;
  loadHomeAlbums: (options?: { force?: boolean }) => Promise<void>;
  loadCollectionDetail: (
    kind: ExternalCollectionKind,
    id: string,
    options?: { force?: boolean }
  ) => Promise<ExternalCollectionDetail | null>;
  reset: () => void;
}

let sessionGeneration = 0;

const initialState = {
  overviewByRegion: {} as Partial<Record<ExploreRegion, ExploreOverviewResponse>>,
  loadingOverview: false,
  overviewError: null as string | null,
  moodByKey: {} as Record<string, ExploreMoodResponse>,
  selectedMoodParams: null as string | null,
  loadingMood: false,
  moodError: null as string | null,
  homeAlbums: [] as SearchCollectionCandidate[],
  homeAlbumsLoaded: false,
  loadingHomeAlbums: false,
  collectionDetailsByKey: {} as Record<string, ExternalCollectionDetail>,
  loadingCollectionKey: null as string | null,
  collectionError: null as string | null,
};

export const useExploreStore = create<ExploreState>((set, get) => ({
  ...initialState,

  loadOverview: async (region, options) => {
    if (!options?.force && get().overviewByRegion[region]) {
      set({ overviewError: null });
      return;
    }
    const gen = sessionGeneration;
    set({ loadingOverview: true, overviewError: null });
    try {
      const overview = await getClient().fetchExploreOverview(region);
      if (gen !== sessionGeneration) {
        return;
      }
      set((state) => ({
        overviewByRegion: {
          ...state.overviewByRegion,
          [region]: overview,
        },
        loadingOverview: false,
        overviewError: null,
      }));
    } catch (error) {
      if (gen !== sessionGeneration) {
        return;
      }
      set({
        loadingOverview: false,
        overviewError: toErrorMessage(error, "Không thể tải nội dung Khám phá lúc này"),
      });
    }
  },

  loadMood: async (params, region, options) => {
    const trimmed = params.trim();
    if (!trimmed) {
      return;
    }
    const key = `${region}:${trimmed}`;
    if (!options?.force && get().moodByKey[key]) {
      set({ moodError: null });
      return;
    }
    const gen = sessionGeneration;
    set({ loadingMood: true, moodError: null });
    try {
      const data = await getClient().fetchExploreMood(trimmed, region);
      if (gen !== sessionGeneration) {
        return;
      }
      set((state) => ({
        moodByKey: {
          ...state.moodByKey,
          [key]: data,
        },
        loadingMood: false,
        moodError: null,
      }));
    } catch (error) {
      if (gen !== sessionGeneration) {
        return;
      }
      set({
        loadingMood: false,
        moodError: toErrorMessage(error, "Không thể tải danh mục này lúc này"),
      });
    }
  },

  setSelectedMoodParams: (params) => set({ selectedMoodParams: params, moodError: null }),

  loadHomeAlbums: async (options) => {
    if (!options?.force && get().homeAlbumsLoaded) {
      return;
    }
    const gen = sessionGeneration;
    set({ loadingHomeAlbums: true });
    try {
      const albums = await getClient().fetchHomeAlbums();
      if (gen !== sessionGeneration) {
        return;
      }
      set({
        homeAlbums: albums,
        homeAlbumsLoaded: true,
        loadingHomeAlbums: false,
      });
    } catch {
      if (gen !== sessionGeneration) {
        return;
      }
      set({ loadingHomeAlbums: false });
    }
  },

  loadCollectionDetail: async (kind, id, options) => {
    const key = `${kind}:${id}`;
    const existing = get().collectionDetailsByKey[key];
    if (!options?.force && existing) {
      set({ collectionError: null });
      return existing;
    }
    const gen = sessionGeneration;
    set({ loadingCollectionKey: key, collectionError: null });
    try {
      const detail = await getClient().fetchExternalCollectionDetail(kind, id);
      if (gen !== sessionGeneration) {
        return null;
      }
      set((state) => ({
        collectionDetailsByKey: {
          ...state.collectionDetailsByKey,
          [key]: detail,
        },
        loadingCollectionKey: state.loadingCollectionKey === key ? null : state.loadingCollectionKey,
        collectionError: null,
      }));
      return detail;
    } catch (error) {
      if (gen !== sessionGeneration) {
        return null;
      }
      set((state) => ({
        loadingCollectionKey: state.loadingCollectionKey === key ? null : state.loadingCollectionKey,
        collectionError: toErrorMessage(error, "Không thể tải chi tiết bộ sưu tập này"),
      }));
      return null;
    }
  },

  reset: () => {
    sessionGeneration += 1;
    set({
      ...initialState,
      overviewByRegion: {},
      moodByKey: {},
      homeAlbums: [],
      collectionDetailsByKey: {},
    });
  },
}));
