import type {
  CompleteOnboardingInput,
  UpdateUserPreferencesInput,
  UserPreferences,
} from "@musound/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getCachedHomeRecommendations,
  loadHomeRecommendations,
} from "../lib/homeRecommendations";
import { setPreferencesClient, usePreferencesStore } from "./preferencesStore";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makePrefs(partial: Partial<UserPreferences> = {}): UserPreferences {
  return {
    discoveryMode: partial.discoveryMode ?? "balanced",
    exploreRegion: partial.exploreRegion ?? "VN",
    recentSearches: partial.recentSearches ?? [],
    onboardingStatus: partial.onboardingStatus ?? "pending",
    onboardingCompletedAt: partial.onboardingCompletedAt ?? null,
    tasteArtists: partial.tasteArtists ?? [],
    tasteGenres: partial.tasteGenres ?? [],
    updatedAt: partial.updatedAt ?? new Date().toISOString(),
  };
}

describe("preferencesStore", () => {
  beforeEach(() => {
    usePreferencesStore.getState().reset();
  });

  afterEach(() => {
    setPreferencesClient(null);
  });

  it("loads server preferences on login and resets on logout", async () => {
    setPreferencesClient({
      fetchUserPreferences: vi.fn().mockResolvedValue(
        makePrefs({
          discoveryMode: "familiar",
          exploreRegion: "JP",
          recentSearches: ["Aimer", "YOASOBI"],
        })
      ),
      updateUserPreferences: vi.fn(),
    });

    await usePreferencesStore.getState().loadPreferences();
    expect(usePreferencesStore.getState().discoveryMode).toBe("familiar");
    expect(usePreferencesStore.getState().exploreRegion).toBe("JP");
    expect(usePreferencesStore.getState().recentSearches).toEqual(["Aimer", "YOASOBI"]);
    expect(usePreferencesStore.getState().hydrated).toBe(true);

    usePreferencesStore.getState().reset();
    expect(usePreferencesStore.getState().discoveryMode).toBe("balanced");
    expect(usePreferencesStore.getState().exploreRegion).toBe("VN");
    expect(usePreferencesStore.getState().recentSearches).toEqual([]);
    expect(usePreferencesStore.getState().hydrated).toBe(false);
  });

  it("ignores stale PATCH responses during rapid optimistic updates", async () => {
    const first = deferred<UserPreferences>();
    const second = deferred<UserPreferences>();
    const updateUserPreferences = vi
      .fn<(input: UpdateUserPreferencesInput) => Promise<UserPreferences>>()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);

    setPreferencesClient({
      fetchUserPreferences: vi.fn(),
      updateUserPreferences,
    });

    usePreferencesStore.getState().setDiscoveryMode("discover");
    expect(usePreferencesStore.getState().discoveryMode).toBe("discover");

    usePreferencesStore.getState().setDiscoveryMode("familiar");
    expect(usePreferencesStore.getState().discoveryMode).toBe("familiar");

    second.resolve(makePrefs({ discoveryMode: "familiar" }));
    await Promise.resolve();
    first.resolve(makePrefs({ discoveryMode: "discover" }));
    await Promise.resolve();

    expect(usePreferencesStore.getState().discoveryMode).toBe("familiar");
  });

  it("adds, dedupes, caps, removes, and clears recentSearches optimistically", () => {
    const updateUserPreferences = vi
      .fn<(input: UpdateUserPreferencesInput) => Promise<UserPreferences>>()
      .mockImplementation(async (input) => makePrefs({ recentSearches: input.recentSearches ?? [] }));

    setPreferencesClient({
      fetchUserPreferences: vi.fn(),
      updateUserPreferences,
    });

    for (let i = 1; i <= 12; i += 1) {
      usePreferencesStore.getState().addRecentSearch(`Query ${i}`);
    }
    expect(usePreferencesStore.getState().recentSearches).toHaveLength(10);
    expect(usePreferencesStore.getState().recentSearches[0]).toBe("Query 12");

    usePreferencesStore.getState().addRecentSearch("query 10");
    expect(usePreferencesStore.getState().recentSearches[0]).toBe("query 10");
    expect(usePreferencesStore.getState().recentSearches).toHaveLength(10);

    usePreferencesStore.getState().removeRecentSearch("QUERY 10");
    expect(usePreferencesStore.getState().recentSearches).not.toContain("query 10");

    usePreferencesStore.getState().clearRecentSearches();
    expect(usePreferencesStore.getState().recentSearches).toEqual([]);
  });

  it("loads taste profile fields, saves onboarding taste, skips onboarding, invalidates home cache, and resets on logout", async () => {
    const completedAt = "2026-12-25T10:00:00.000Z";
    const completeOnboarding = vi
      .fn<(input: CompleteOnboardingInput) => Promise<UserPreferences>>()
      .mockResolvedValue(
        makePrefs({
          exploreRegion: "KR",
          onboardingStatus: "completed",
          onboardingCompletedAt: completedAt,
          tasteArtists: [{ id: "UC1", name: "IU", thumbnailUrl: "https://img/iu.jpg" }],
          tasteGenres: [{ id: "g1", title: "K-Pop", params: "p-kpop" }],
        })
      );
    const skipOnboarding = vi
      .fn<() => Promise<UserPreferences>>()
      .mockResolvedValue(makePrefs({ onboardingStatus: "skipped" }));

    setPreferencesClient({
      fetchUserPreferences: vi.fn().mockResolvedValue(
        makePrefs({
          onboardingStatus: "pending",
          tasteArtists: [],
          tasteGenres: [],
        })
      ),
      updateUserPreferences: vi.fn(),
      completeOnboarding,
      skipOnboarding,
    });

    await loadHomeRecommendations("seed-1", async () => ({
      seedTrackId: "00000000-0000-4000-8000-000000000001",
      source: "youtube_radio",
      tracks: [],
    }));
    expect(getCachedHomeRecommendations("seed-1")).toBeDefined();

    await usePreferencesStore.getState().saveOnboardingTaste({
      exploreRegion: "KR",
      tasteArtists: [{ id: "UC1", name: "IU", thumbnailUrl: "https://img/iu.jpg" }],
      tasteGenres: [{ id: "g1", title: "K-Pop", params: "p-kpop" }],
    });

    expect(usePreferencesStore.getState().exploreRegion).toBe("KR");
    expect(usePreferencesStore.getState().onboardingStatus).toBe("completed");
    expect(usePreferencesStore.getState().onboardingCompletedAt).toBe(completedAt);
    expect(usePreferencesStore.getState().tasteArtists).toEqual([
      { id: "UC1", name: "IU", thumbnailUrl: "https://img/iu.jpg" },
    ]);
    expect(usePreferencesStore.getState().tasteGenres).toEqual([
      { id: "g1", title: "K-Pop", params: "p-kpop" },
    ]);
    expect(getCachedHomeRecommendations("seed-1")).toBeUndefined();

    await loadHomeRecommendations("seed-2", async () => ({
      seedTrackId: "00000000-0000-4000-8000-000000000002",
      source: "youtube_radio",
      tracks: [],
    }));
    await usePreferencesStore.getState().skipOnboardingFlow();
    expect(usePreferencesStore.getState().onboardingStatus).toBe("skipped");
    expect(getCachedHomeRecommendations("seed-2")).toBeUndefined();

    usePreferencesStore.getState().reset();
    expect(usePreferencesStore.getState().onboardingStatus).toBe("pending");
    expect(usePreferencesStore.getState().onboardingCompletedAt).toBeNull();
    expect(usePreferencesStore.getState().tasteArtists).toEqual([]);
    expect(usePreferencesStore.getState().tasteGenres).toEqual([]);
  });
});
