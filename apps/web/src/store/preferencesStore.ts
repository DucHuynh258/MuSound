"use client";

import {
  type DiscoveryMode,
  type ExploreRegion,
  MAX_RECENT_SEARCHES,
  type UpdateUserPreferencesInput,
  type UserPreferences,
} from "@musound/shared";
import { create } from "zustand";
import { fetchUserPreferences, updateUserPreferences } from "../lib/api";

export const DEFAULT_DISCOVERY_MODE: DiscoveryMode = "balanced";
export const DEFAULT_EXPLORE_REGION: ExploreRegion = "VN";

export interface PreferencesClient {
  fetchUserPreferences: () => Promise<UserPreferences>;
  updateUserPreferences: (input: UpdateUserPreferencesInput) => Promise<UserPreferences>;
}

let customClient: PreferencesClient | null = null;

export function setPreferencesClient(client: PreferencesClient | null): void {
  customClient = client;
}

function getClient(): PreferencesClient {
  return (
    customClient ?? {
      fetchUserPreferences,
      updateUserPreferences,
    }
  );
}

export function normalizeClientRecentSearches(items: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const trimmed = raw.trim();
    if (!trimmed) {
      continue;
    }
    const key = trimmed.toLowerCase();
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    out.push(trimmed);
    if (out.length >= MAX_RECENT_SEARCHES) {
      break;
    }
  }
  return out;
}

interface PreferencesState {
  discoveryMode: DiscoveryMode;
  exploreRegion: ExploreRegion;
  recentSearches: string[];
  hydrated: boolean;
  loading: boolean;
  loadPreferences: () => Promise<void>;
  setDiscoveryMode: (mode: DiscoveryMode) => void;
  setExploreRegion: (region: ExploreRegion) => void;
  addRecentSearch: (query: string) => void;
  removeRecentSearch: (query: string) => void;
  clearRecentSearches: () => void;
  reset: () => void;
}

let sessionGeneration = 0;
let discoverySeq = 0;
let regionSeq = 0;
let recentSeq = 0;

const initialState = {
  discoveryMode: DEFAULT_DISCOVERY_MODE,
  exploreRegion: DEFAULT_EXPLORE_REGION,
  recentSearches: [] as string[],
  hydrated: false,
  loading: false,
};

export const usePreferencesStore = create<PreferencesState>((set, get) => ({
  ...initialState,

  loadPreferences: async () => {
    const gen = sessionGeneration;
    const dSeq = discoverySeq;
    const rSeq = regionSeq;
    const sSeq = recentSeq;
    set({ loading: true });
    try {
      const prefs = await getClient().fetchUserPreferences();
      if (gen !== sessionGeneration) {
        return;
      }
      set((state) => ({
        discoveryMode: discoverySeq === dSeq ? prefs.discoveryMode : state.discoveryMode,
        exploreRegion: regionSeq === rSeq ? prefs.exploreRegion : state.exploreRegion,
        recentSearches:
          recentSeq === sSeq
            ? normalizeClientRecentSearches(prefs.recentSearches)
            : state.recentSearches,
        hydrated: true,
        loading: false,
      }));
    } catch {
      if (gen !== sessionGeneration) {
        return;
      }
      set({ loading: false, hydrated: true });
    }
  },

  setDiscoveryMode: (mode) => {
    if (get().discoveryMode === mode) {
      return;
    }
    const gen = sessionGeneration;
    const seq = ++discoverySeq;
    set({ discoveryMode: mode });
    void getClient()
      .updateUserPreferences({ discoveryMode: mode })
      .then((prefs) => {
        if (gen !== sessionGeneration || seq !== discoverySeq) {
          return;
        }
        set({ discoveryMode: prefs.discoveryMode });
      })
      .catch(() => {
        // Keep optimistic UI state on transient errors
      });
  },

  setExploreRegion: (region) => {
    if (get().exploreRegion === region) {
      return;
    }
    const gen = sessionGeneration;
    const seq = ++regionSeq;
    set({ exploreRegion: region });
    void getClient()
      .updateUserPreferences({ exploreRegion: region })
      .then((prefs) => {
        if (gen !== sessionGeneration || seq !== regionSeq) {
          return;
        }
        set({ exploreRegion: prefs.exploreRegion });
      })
      .catch(() => {
        // Keep optimistic UI state on transient errors
      });
  },

  addRecentSearch: (query) => {
    const trimmed = query.trim();
    if (!trimmed) {
      return;
    }
    const next = normalizeClientRecentSearches([trimmed, ...get().recentSearches]);
    const gen = sessionGeneration;
    const seq = ++recentSeq;
    set({ recentSearches: next });
    void getClient()
      .updateUserPreferences({ recentSearches: next })
      .then((prefs) => {
        if (gen !== sessionGeneration || seq !== recentSeq) {
          return;
        }
        set({ recentSearches: normalizeClientRecentSearches(prefs.recentSearches) });
      })
      .catch(() => {
        // Keep optimistic UI state on transient errors
      });
  },

  removeRecentSearch: (query) => {
    const targetKey = query.trim().toLowerCase();
    const next = get().recentSearches.filter((item) => item.trim().toLowerCase() !== targetKey);
    const gen = sessionGeneration;
    const seq = ++recentSeq;
    set({ recentSearches: next });
    void getClient()
      .updateUserPreferences({ recentSearches: next })
      .then((prefs) => {
        if (gen !== sessionGeneration || seq !== recentSeq) {
          return;
        }
        set({ recentSearches: normalizeClientRecentSearches(prefs.recentSearches) });
      })
      .catch(() => {
        // Keep optimistic UI state on transient errors
      });
  },

  clearRecentSearches: () => {
    if (get().recentSearches.length === 0) {
      return;
    }
    const gen = sessionGeneration;
    const seq = ++recentSeq;
    set({ recentSearches: [] });
    void getClient()
      .updateUserPreferences({ recentSearches: [] })
      .then((prefs) => {
        if (gen !== sessionGeneration || seq !== recentSeq) {
          return;
        }
        set({ recentSearches: normalizeClientRecentSearches(prefs.recentSearches) });
      })
      .catch(() => {
        // Keep optimistic UI state on transient errors
      });
  },

  reset: () => {
    sessionGeneration += 1;
    discoverySeq = 0;
    regionSeq = 0;
    recentSeq = 0;
    set({ ...initialState, recentSearches: [] });
  },
}));
