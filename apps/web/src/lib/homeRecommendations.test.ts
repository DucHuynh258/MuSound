import type { HomeFeedResponse, RelatedTracksResponse, Track } from "@musound/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PlayableTrack } from "./localLibrary";
import {
  HOME_RECOMMENDATIONS_LIMIT,
  buildHomeFeedCacheKey,
  clearHomeRecommendationsCache,
  getAllCachedHomeRecommendationIds,
  getCachedHomeFeed,
  getCachedHomeRecommendations,
  loadHomeFeed,
  loadHomeRecommendations,
  pickRecommendationSeedTrack,
  pickRecommendationSeedTracks,
  removeTrackFromHomeCaches,
} from "./homeRecommendations";

function makeTrack(id: string, title: string, overrides: Partial<Track> = {}): Track {
  return {
    id,
    sourceType: "youtube",
    sourceId: `yt-${id.slice(0, 6)}`,
    title,
    artist: "Ca sĩ Demo",
    durationSec: 210,
    thumbnailUrl: null,
    cacheStatus: "none",
    isCached: false,
    mimeType: null,
    fileSizeBytes: null,
    createdAt: "2026-12-18T00:00:00.000Z",
    ...overrides,
  };
}

function makeLocalTrack(id: string, title: string): PlayableTrack {
  return {
    ...makeTrack(id, title),
    sourceType: "local",
    sourceId: null,
    localPath: "C:\\Music\\song.mp3",
    folderPath: "C:\\Music",
    coverPath: null,
  };
}

describe("homeRecommendations", () => {
  const trackA = makeTrack("11111111-1111-4111-8111-111111111111", "Bài A");
  const trackB = makeTrack("22222222-2222-4222-8222-222222222222", "Bài B");
  const trackC = makeTrack("33333333-3333-4333-8333-333333333333", "Bài C");
  const localTrack = makeLocalTrack("44444444-4444-4444-8444-444444444444", "Nhạc máy");

  afterEach(() => {
    clearHomeRecommendationsCache();
    vi.restoreAllMocks();
  });

  it("picks up to 3 distinct non-local seed tracks from history then likes", () => {
    expect(pickRecommendationSeedTrack([localTrack, trackA], [trackB])).toEqual(trackA);
    expect(pickRecommendationSeedTrack([localTrack], [localTrack, trackB])).toEqual(trackB);
    expect(pickRecommendationSeedTrack([localTrack], [localTrack])).toBeNull();
    expect(pickRecommendationSeedTracks([localTrack, trackA, trackA, trackB], [trackC])).toEqual([
      trackA,
      trackB,
      trackC,
    ]);
    expect(pickRecommendationSeedTracks([], [])).toEqual([]);
  });

  it("caches recommendations per seed set across calls and caches empty results", async () => {
    const fetcher = vi.fn(
      async (_seedIds: string[], _options?: { limit?: number }): Promise<RelatedTracksResponse> => ({
        seedTrackId: trackA.id,
        source: "youtube_radio",
        tracks: [trackB, trackC],
      })
    );

    const first = await loadHomeRecommendations([trackA.id, trackB.id], fetcher);
    const second = await loadHomeRecommendations([trackA.id, trackB.id], fetcher);

    expect(first).toEqual([trackB, trackC]);
    expect(second).toEqual([trackB, trackC]);
    expect(getCachedHomeRecommendations([trackA.id, trackB.id])).toEqual([trackB, trackC]);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledWith([trackA.id, trackB.id], {
      limit: HOME_RECOMMENDATIONS_LIMIT,
      mode: "discover",
    });
    expect(HOME_RECOMMENDATIONS_LIMIT).toBe(20);

    const emptyFetcher = vi.fn(
      async (): Promise<RelatedTracksResponse> => ({
        seedTrackId: trackB.id,
        source: "youtube_radio",
        tracks: [],
      })
    );
    expect(await loadHomeRecommendations(trackB.id, emptyFetcher)).toEqual([]);
    expect(await loadHomeRecommendations(trackB.id, emptyFetcher)).toEqual([]);
    expect(emptyFetcher).toHaveBeenCalledTimes(1);
  });

  it("deduplicates concurrent in-flight requests for the same seeds", async () => {
    let resolvePending!: (value: RelatedTracksResponse) => void;
    const fetcher = vi.fn(
      () =>
        new Promise<RelatedTracksResponse>((resolve) => {
          resolvePending = resolve;
        })
    );

    const p1 = loadHomeRecommendations([trackA.id], fetcher);
    const p2 = loadHomeRecommendations([trackA.id], fetcher);
    expect(fetcher).toHaveBeenCalledTimes(1);

    resolvePending({ seedTrackId: trackA.id, source: "youtube_radio", tracks: [trackB] });
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toEqual([trackB]);
    expect(r2).toEqual([trackB]);
  });

  it("does not cache rejected requests so a later visit can retry", async () => {
    const fetcher = vi
      .fn<(seedIds: string[], options?: { limit?: number }) => Promise<RelatedTracksResponse>>()
      .mockRejectedValueOnce(new Error("Network error"))
      .mockResolvedValueOnce({ seedTrackId: trackA.id, source: "youtube_radio", tracks: [trackC] });

    await expect(loadHomeRecommendations(trackA.id, fetcher)).rejects.toThrow("Network error");
    expect(getCachedHomeRecommendations(trackA.id)).toBeUndefined();

    const retried = await loadHomeRecommendations(trackA.id, fetcher);
    expect(retried).toEqual([trackC]);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("clears cached results when clearHomeRecommendationsCache is called", async () => {
    const fetcher = vi.fn(
      async (): Promise<RelatedTracksResponse> => ({
        seedTrackId: trackA.id,
        source: "youtube_radio",
        tracks: [trackB],
      })
    );

    await loadHomeRecommendations(trackA.id, fetcher);
    clearHomeRecommendationsCache();
    expect(getCachedHomeRecommendations(trackA.id)).toBeUndefined();

    await loadHomeRecommendations(trackA.id, fetcher);
    expect(fetcher).toHaveBeenCalledTimes(2);

    await loadHomeRecommendations(trackA.id, fetcher, { forceRefresh: true });
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it("collects unique cached track IDs across seed entries and clears them on cache reset", async () => {
    expect(getAllCachedHomeRecommendationIds()).toEqual([]);

    const fetcherA = vi.fn(
      async (): Promise<RelatedTracksResponse> => ({
        seedTrackId: trackA.id,
        source: "youtube_radio",
        tracks: [trackB, trackC],
      })
    );
    const fetcherB = vi.fn(
      async (): Promise<RelatedTracksResponse> => ({
        seedTrackId: trackB.id,
        source: "youtube_radio",
        tracks: [trackC, trackA],
      })
    );

    await loadHomeRecommendations(trackA.id, fetcherA);
    await loadHomeRecommendations(trackB.id, fetcherB);
    expect(getAllCachedHomeRecommendationIds()).toEqual([trackB.id, trackC.id, trackA.id]);

    clearHomeRecommendationsCache();
    expect(getAllCachedHomeRecommendationIds()).toEqual([]);
  });

  it("caches home feed by key, deduplicates in-flight calls, avoids caching errors, and clears with cache reset", async () => {
    const sampleFeed: HomeFeedResponse = {
      stage: "cold",
      activityScore: 0,
      onboardingStatus: "pending",
      primaryShelf: { title: "", tracks: [] },
      genreShelves: [],
      communityShelf: {
        title: "Đang thịnh hành trên MuSound",
        subtitle: "Được nghe và yêu thích nhiều trong 30 ngày qua",
        tracks: [trackA],
      },
      regionalShelf: null,
      moods: [],
    };

    const keyA = buildHomeFeedCacheKey({
      onboardingStatus: "completed",
      exploreRegion: "VN",
      tasteArtistIds: ["UC2", "UC1"],
      tasteGenreParams: ["gB", "gA"],
      seedIds: [trackA.id],
    });
    const keyASameOrderInsensitive = buildHomeFeedCacheKey({
      onboardingStatus: "completed",
      exploreRegion: "VN",
      tasteArtistIds: ["UC1", "UC2"],
      tasteGenreParams: ["gA", "gB"],
      seedIds: [trackA.id],
    });
    const keyB = buildHomeFeedCacheKey({
      onboardingStatus: "skipped",
      exploreRegion: "US",
    });
    expect(keyA).toBe(keyASameOrderInsensitive);
    expect(keyA).not.toBe(keyB);

    let resolvePending!: (value: HomeFeedResponse) => void;
    const dedupeFetcher = vi.fn(
      () =>
        new Promise<HomeFeedResponse>((resolve) => {
          resolvePending = resolve;
        })
    );
    const p1 = loadHomeFeed(dedupeFetcher, { cacheKey: keyA });
    const p2 = loadHomeFeed(dedupeFetcher, { cacheKey: keyA });
    expect(dedupeFetcher).toHaveBeenCalledTimes(1);

    resolvePending(sampleFeed);
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toEqual(sampleFeed);
    expect(r2).toEqual(sampleFeed);
    expect(getCachedHomeFeed(keyA)).toEqual(sampleFeed);

    // Subsequent call hits cache without invoking fetcher again.
    expect(await loadHomeFeed(dedupeFetcher, { cacheKey: keyA })).toEqual(sampleFeed);
    expect(dedupeFetcher).toHaveBeenCalledTimes(1);

    // Rejected request is not cached.
    const flakyFetcher = vi
      .fn<() => Promise<HomeFeedResponse>>()
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce(sampleFeed);
    await expect(loadHomeFeed(flakyFetcher, { cacheKey: keyB })).rejects.toThrow("boom");
    expect(getCachedHomeFeed(keyB)).toBeUndefined();
    expect(await loadHomeFeed(flakyFetcher, { cacheKey: keyB })).toEqual(sampleFeed);
    expect(flakyFetcher).toHaveBeenCalledTimes(2);

    // Force refresh bypasses cache.
    const refreshFetcher = vi.fn(async (): Promise<HomeFeedResponse> => ({
      ...sampleFeed,
      activityScore: 1,
    }));
    const refreshed = await loadHomeFeed(refreshFetcher, { cacheKey: keyA, forceRefresh: true });
    expect(refreshed.activityScore).toBe(1);
    expect(refreshFetcher).toHaveBeenCalledTimes(1);

    // Clearing home recommendations cache clears home feed cache too.
    clearHomeRecommendationsCache();
    expect(getCachedHomeFeed(keyA)).toBeUndefined();
    expect(getCachedHomeFeed(keyB)).toBeUndefined();
  });

  it("forwards limit and refresh flags to loadHomeFeed fetcher and differentiates taste changes in cache key", async () => {
    const sampleFeed: HomeFeedResponse = {
      stage: "cold",
      activityScore: 0,
      onboardingStatus: "completed",
      primaryShelf: {
        title: "Dành cho gu nhạc của bạn",
        subtitle: "Dựa trên nghệ sĩ bạn đã chọn",
        tracks: [trackA],
      },
      genreShelves: [],
      communityShelf: null,
      regionalShelf: null,
      moods: [],
    };

    const keyBeforeEdit = buildHomeFeedCacheKey({
      onboardingStatus: "completed",
      exploreRegion: "VN",
      tasteArtistIds: ["UC_a"],
      tasteGenreParams: ["g1"],
    });
    const keyAfterEdit = buildHomeFeedCacheKey({
      onboardingStatus: "completed",
      exploreRegion: "VN",
      tasteArtistIds: ["UC_a", "UC_b"],
      tasteGenreParams: ["g1"],
    });
    const keyAfterRegion = buildHomeFeedCacheKey({
      onboardingStatus: "completed",
      exploreRegion: "KR",
      tasteArtistIds: ["UC_a", "UC_b"],
      tasteGenreParams: ["g1"],
    });
    expect(keyBeforeEdit).not.toBe(keyAfterEdit);
    expect(keyAfterEdit).not.toBe(keyAfterRegion);

    const fetcher = vi.fn(
      async (_options?: { limit?: number; refresh?: boolean }): Promise<HomeFeedResponse> =>
        sampleFeed
    );

    await loadHomeFeed(fetcher, { cacheKey: keyBeforeEdit, limit: HOME_RECOMMENDATIONS_LIMIT });
    expect(fetcher).toHaveBeenCalledWith({ limit: 20, refresh: undefined });

    await loadHomeFeed(fetcher, {
      cacheKey: keyBeforeEdit,
      forceRefresh: true,
      limit: HOME_RECOMMENDATIONS_LIMIT,
      refresh: true,
    });
    expect(fetcher).toHaveBeenLastCalledWith({ limit: 20, refresh: true });

    await loadHomeFeed(fetcher, { cacheKey: keyAfterEdit, limit: HOME_RECOMMENDATIONS_LIMIT });
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it("differentiates seed order and onboardingStatus in cache key and drops in-flight loadHomeFeed writes after logout clear", async () => {
    const keyPending = buildHomeFeedCacheKey({
      onboardingStatus: "pending",
      exploreRegion: "VN",
      seedIds: [trackA.id, trackB.id],
    });
    const keyCompleted = buildHomeFeedCacheKey({
      onboardingStatus: "completed",
      exploreRegion: "VN",
      seedIds: [trackA.id, trackB.id],
    });
    const keySkipped = buildHomeFeedCacheKey({
      onboardingStatus: "skipped",
      exploreRegion: "VN",
      seedIds: [trackA.id, trackB.id],
    });
    const keyReorderedSeeds = buildHomeFeedCacheKey({
      onboardingStatus: "completed",
      exploreRegion: "VN",
      seedIds: [trackB.id, trackA.id],
    });
    expect(keyPending).not.toBe(keyCompleted);
    expect(keyCompleted).not.toBe(keySkipped);
    expect(keyCompleted).not.toBe(keyReorderedSeeds);

    let resolveStale!: (value: HomeFeedResponse) => void;
    const staleFetcher = vi.fn(
      () =>
        new Promise<HomeFeedResponse>((resolve) => {
          resolveStale = resolve;
        })
    );

    const pending = loadHomeFeed(staleFetcher, { cacheKey: keyCompleted });
    clearHomeRecommendationsCache(); // simulated logout while request is in flight

    resolveStale({
      stage: "warming",
      activityScore: 2,
      onboardingStatus: "completed",
      primaryShelf: { title: "Dành cho bạn", tracks: [trackA] },
      genreShelves: [],
      communityShelf: null,
      regionalShelf: null,
      moods: [],
    });
    await pending;

    expect(getCachedHomeFeed(keyCompleted)).toBeUndefined();
  });

  it("evicts a suppressed track from homeFeedCache and recommendationsCache and nulls empty communityShelf", async () => {
    const keyWithTwoCommunity = buildHomeFeedCacheKey({
      onboardingStatus: "completed",
      exploreRegion: "VN",
      tasteArtistIds: ["UC_1"],
    });
    const keyWithOneCommunity = buildHomeFeedCacheKey({
      onboardingStatus: "skipped",
      exploreRegion: "VN",
    });

    await loadHomeRecommendations([trackC.id], async () => ({
      seedTrackId: trackC.id,
      source: "youtube_radio",
      tracks: [trackA, trackB],
    }));
    await loadHomeFeed(
      async () => ({
        stage: "cold",
        activityScore: 0,
        onboardingStatus: "completed",
        primaryShelf: {
          title: "Dành cho gu nhạc của bạn",
          tracks: [trackA, trackB],
          reasonByTrackId: {
            [trackA.id]: { kind: "taste_artist", label: "Từ nghệ sĩ bạn chọn" },
            [trackB.id]: { kind: "taste_genre", label: "Thể loại Pop" },
          },
        },
        genreShelves: [],
        communityShelf: {
          title: "Đang thịnh hành trên MuSound",
          tracks: [trackA, trackC],
        },
        regionalShelf: null,
        moods: [],
      }),
      { cacheKey: keyWithTwoCommunity }
    );
    await loadHomeFeed(
      async () => ({
        stage: "cold",
        activityScore: 0,
        onboardingStatus: "skipped",
        primaryShelf: {
          title: "Gợi ý nổi bật hôm nay",
          tracks: [trackA],
          reasonByTrackId: {
            [trackA.id]: { kind: "community_trending", label: "Đang thịnh hành trên MuSound" },
          },
        },
        genreShelves: [],
        communityShelf: {
          title: "Đang thịnh hành trên MuSound",
          tracks: [trackA],
        },
        regionalShelf: null,
        moods: [],
      }),
      { cacheKey: keyWithOneCommunity }
    );

    removeTrackFromHomeCaches(trackA.id);

    expect(getCachedHomeRecommendations([trackC.id])).toEqual([trackB]);

    const feedTwo = getCachedHomeFeed(keyWithTwoCommunity);
    expect(feedTwo?.primaryShelf.tracks.map((t) => t.id)).toEqual([trackB.id]);
    expect(feedTwo?.primaryShelf.reasonByTrackId).toEqual({
      [trackB.id]: { kind: "taste_genre", label: "Thể loại Pop" },
    });
    expect(feedTwo?.communityShelf?.tracks.map((t) => t.id)).toEqual([trackC.id]);

    const feedOne = getCachedHomeFeed(keyWithOneCommunity);
    expect(feedOne?.primaryShelf.tracks).toEqual([]);
    expect(feedOne?.primaryShelf.reasonByTrackId).toEqual({});
    expect(feedOne?.communityShelf).toBeNull();
  });
});
