import type { UpdateUserPreferencesInput, UserPreferences } from "@musound/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
});
