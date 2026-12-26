import type {
  ExploreMoodResponse,
  ExploreOverviewResponse,
  ExternalCollectionDetail,
  SearchCollectionCandidate,
} from "@musound/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setExploreClient, useExploreStore } from "./exploreStore";

const overviewVN: ExploreOverviewResponse = {
  region: "VN",
  moods: [{ id: "m1", title: "Thư giãn", params: "p1", section: "mood" }],
  shelves: [{ id: "s1", title: "Thịnh hành", items: [] }],
};

const overviewKR: ExploreOverviewResponse = {
  region: "KR",
  moods: [{ id: "m2", title: "K-Pop", params: "p2", section: "genre" }],
  shelves: [{ id: "s2", title: "Trending KR", items: [] }],
};

const moodData: ExploreMoodResponse = {
  region: "VN",
  params: "p1",
  title: "Thư giãn",
  shelves: [{ id: "ms1", title: "Chill", items: [] }],
};

const albumDetail: ExternalCollectionDetail = {
  kind: "album",
  id: "MPREb_123",
  title: "Demo Album",
  subtitle: "Demo Artist",
  description: null,
  thumbnailUrl: null,
  year: "2026",
  trackCount: 0,
  tracks: [],
};

const homeAlbums: SearchCollectionCandidate[] = [
  { kind: "album", id: "MPREb_h1", title: "Home Album", subtitle: "Artist", thumbnailUrl: null },
];

describe("exploreStore", () => {
  beforeEach(() => {
    useExploreStore.getState().reset();
  });

  afterEach(() => {
    setExploreClient(null);
  });

  it("caches overview per region, mood per region:params, collection details, and homeAlbums", async () => {
    const fetchExploreOverview = vi
      .fn()
      .mockResolvedValueOnce(overviewVN)
      .mockResolvedValueOnce(overviewKR);
    const fetchExploreMood = vi.fn().mockResolvedValue(moodData);
    const fetchHomeAlbums = vi.fn().mockResolvedValue(homeAlbums);
    const fetchExternalCollectionDetail = vi.fn().mockResolvedValue(albumDetail);

    setExploreClient({
      fetchExploreOverview,
      fetchExploreMood,
      fetchHomeAlbums,
      fetchExternalCollectionDetail,
    });

    await useExploreStore.getState().loadOverview("VN");
    await useExploreStore.getState().loadOverview("VN");
    expect(fetchExploreOverview).toHaveBeenCalledTimes(1);
    expect(useExploreStore.getState().overviewByRegion.VN).toEqual(overviewVN);

    await useExploreStore.getState().loadOverview("KR");
    expect(fetchExploreOverview).toHaveBeenCalledTimes(2);
    expect(useExploreStore.getState().overviewByRegion.KR).toEqual(overviewKR);

    useExploreStore.getState().setSelectedMoodParams("p1");
    await useExploreStore.getState().loadMood("p1", "VN");
    await useExploreStore.getState().loadMood("p1", "VN");
    expect(fetchExploreMood).toHaveBeenCalledTimes(1);
    expect(useExploreStore.getState().moodByKey["VN:p1"]).toEqual(moodData);

    await useExploreStore.getState().loadHomeAlbums();
    await useExploreStore.getState().loadHomeAlbums();
    expect(fetchHomeAlbums).toHaveBeenCalledTimes(1);
    expect(useExploreStore.getState().homeAlbums).toEqual(homeAlbums);

    await useExploreStore.getState().loadCollectionDetail("album", "MPREb_123");
    await useExploreStore.getState().loadCollectionDetail("album", "MPREb_123");
    expect(fetchExternalCollectionDetail).toHaveBeenCalledTimes(1);
    expect(useExploreStore.getState().collectionDetailsByKey["album:MPREb_123"]).toEqual(
      albumDetail
    );

    useExploreStore.getState().reset();
    expect(useExploreStore.getState().overviewByRegion).toEqual({});
    expect(useExploreStore.getState().selectedMoodParams).toBeNull();
    expect(useExploreStore.getState().homeAlbums).toEqual([]);
  });
});
