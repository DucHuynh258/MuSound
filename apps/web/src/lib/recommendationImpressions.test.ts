import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearRecommendationImpression,
  recordRecommendationImpressions,
} from "./recommendationImpressions";

function createFakeLocalStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, String(value));
    },
    removeItem: (key: string) => {
      data.delete(key);
    },
    clear: () => {
      data.clear();
    },
    key: (index: number) => Array.from(data.keys())[index] ?? null,
    get length() {
      return data.size;
    },
  } as Storage;
}

describe("recommendationImpressions", () => {
  beforeEach(() => {
    vi.stubGlobal("window", { localStorage: createFakeLocalStorage() });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("counts at most once per day and triggers ignored on the 3rd distinct day", () => {
    const id = "11111111-1111-4111-8111-111111111111";
    expect(recordRecommendationImpressions([id], new Date("2026-12-01T10:00:00"))).toEqual([]);
    // Same day again: must not increment
    expect(recordRecommendationImpressions([id], new Date("2026-12-01T18:00:00"))).toEqual([]);
    expect(recordRecommendationImpressions([id], new Date("2026-12-02T10:00:00"))).toEqual([]);
    expect(recordRecommendationImpressions([id], new Date("2026-12-03T10:00:00"))).toEqual([id]);
    // Resets after triggering
    expect(recordRecommendationImpressions([id], new Date("2026-12-04T10:00:00"))).toEqual([]);
  });

  it("clears impression count when a track is played", () => {
    const id = "22222222-2222-4222-8222-222222222222";
    expect(recordRecommendationImpressions([id], new Date("2026-12-01T10:00:00"))).toEqual([]);
    expect(recordRecommendationImpressions([id], new Date("2026-12-02T10:00:00"))).toEqual([]);
    clearRecommendationImpression(id);
    expect(recordRecommendationImpressions([id], new Date("2026-12-03T10:00:00"))).toEqual([]);
  });
});
