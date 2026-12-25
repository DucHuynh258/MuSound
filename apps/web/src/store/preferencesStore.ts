"use client";

import {
  type CompleteOnboardingInput,
  type DiscoveryMode,
  type ExploreRegion,
  MAX_RECENT_SEARCHES,
  type OnboardingStatus,
  type TasteArtist,
  type TasteGenre,
  type UpdateUserPreferencesInput,
  type UserPreferences,
} from "@musound/shared";
import { create } from "zustand";
import {
  completeOnboardingApi,
  fetchUserPreferences,
  skipOnboardingApi,
  updateUserPreferences,
} from "../lib/api";
import { clearHomeRecommendationsCache } from "../lib/homeRecommendations";

export const DEFAULT_DISCOVERY_MODE: DiscoveryMode = "balanced";
export const DEFAULT_EXPLORE_REGION: ExploreRegion = "VN";
export const DEFAULT_ONBOARDING_STATUS: OnboardingStatus = "pending";

export interface PreferencesClient {
  fetchUserPreferences: () => Promise<UserPreferences>;
  updateUserPreferences: (input: UpdateUserPreferencesInput) => Promise<UserPreferences>;
  completeOnboarding?: (input: CompleteOnboardingInput) => Promise<UserPreferences>;
  skipOnboarding?: () => Promise<UserPreferences>;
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
      completeOnboarding: completeOnboardingApi,
      skipOnboarding: skipOnboardingApi,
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
  onboardingStatus: OnboardingStatus;
  onboardingCompletedAt: string | null;
  tasteArtists: TasteArtist[];
  tasteGenres: TasteGenre[];
  hydrated: boolean;
  loading: boolean;
  loadPreferences: () => Promise<void>;
  setDiscoveryMode: (mode: DiscoveryMode) => void;
  setExploreRegion: (region: ExploreRegion) => void;
  addRecentSearch: (query: string) => void;
  removeRecentSearch: (query: string) => void;
  clearRecentSearches: () => void;
  saveOnboardingTaste: (input: CompleteOnboardingInput) => Promise<UserPreferences>;
  skipOnboardingFlow: () => Promise<UserPreferences>;
  reset: () => void;
}

let sessionGeneration = 0;
let discoverySeq = 0;
let regionSeq = 0;
let recentSeq = 0;
let onboardingSeq = 0;

const initialState = {
  discoveryMode: DEFAULT_DISCOVERY_MODE,
  exploreRegion: DEFAULT_EXPLORE_REGION,
  recentSearches: [] as string[],
  onboardingStatus: DEFAULT_ONBOARDING_STATUS,
  onboardingCompletedAt: null as string | null,
  tasteArtists: [] as TasteArtist[],
  tasteGenres: [] as TasteGenre[],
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
    const oSeq = onboardingSeq;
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
        onboardingStatus:
          onboardingSeq === oSeq
            ? (prefs.onboardingStatus ?? DEFAULT_ONBOARDING_STATUS)
            : state.onboardingStatus,
        onboardingCompletedAt:
          onboardingSeq === oSeq
            ? (prefs.onboardingCompletedAt ?? null)
            : state.onboardingCompletedAt,
        tasteArtists:
          onboardingSeq === oSeq ? (prefs.tasteArtists ?? []) : state.tasteArtists,
        tasteGenres:
          onboardingSeq === oSeq ? (prefs.tasteGenres ?? []) : state.tasteGenres,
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

  saveOnboardingTaste: async (input) => {
    const gen = sessionGeneration;
    const oSeq = ++onboardingSeq;
    const rSeq = ++regionSeq;
    const client = getClient();
    const completeFn = client.completeOnboarding ?? completeOnboardingApi;
    const prefs = await completeFn(input);
    if (gen === sessionGeneration && oSeq === onboardingSeq) {
      set((state) => ({
        exploreRegion: regionSeq === rSeq ? prefs.exploreRegion : state.exploreRegion,
        onboardingStatus: prefs.onboardingStatus ?? "completed",
        onboardingCompletedAt: prefs.onboardingCompletedAt ?? null,
        tasteArtists: prefs.tasteArtists ?? [],
        tasteGenres: prefs.tasteGenres ?? [],
        hydrated: true,
      }));
      clearHomeRecommendationsCache();
    }
    return prefs;
  },

  skipOnboardingFlow: async () => {
    const gen = sessionGeneration;
    const oSeq = ++onboardingSeq;
    const client = getClient();
    const skipFn = client.skipOnboarding ?? skipOnboardingApi;
    const prefs = await skipFn();
    if (gen === sessionGeneration && oSeq === onboardingSeq) {
      set({
        onboardingStatus: prefs.onboardingStatus ?? "skipped",
        hydrated: true,
      });
      clearHomeRecommendationsCache();
    }
    return prefs;
  },

  reset: () => {
    sessionGeneration += 1;
    discoverySeq = 0;
    regionSeq = 0;
    recentSeq = 0;
    onboardingSeq = 0;
    set({
      ...initialState,
      recentSearches: [],
      tasteArtists: [],
      tasteGenres: [],
    });
  },
}));
