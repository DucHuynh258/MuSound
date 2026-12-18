import type { SearchResponse, Track } from "@musound/shared";
import { beforeEach, describe, expect, it } from "vitest";
import { useSearchStore } from "./searchStore";

const sampleSearchResponse: SearchResponse = {
  query: "nơi này có anh",
  cached: true,
  candidates: [
    {
      sourceId: "dQw4w9WgXcQ",
      title: "Nơi Này Có Anh",
      artist: "Sơn Tùng M-TP",
      durationSec: 278,
      thumbnailUrl: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
      webpageUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    },
  ],
};

const resolvedTrack: Track = {
  id: "55555555-5555-4555-8555-555555555555",
  sourceType: "youtube",
  sourceId: "dQw4w9WgXcQ",
  title: "Nơi Này Có Anh",
  artist: "Sơn Tùng M-TP",
  durationSec: 278,
  thumbnailUrl: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
  cacheStatus: "none",
  isCached: false,
  mimeType: null,
  fileSizeBytes: null,
  createdAt: "2026-12-18T00:00:00.000Z",
};

describe("searchStore", () => {
  beforeEach(() => {
    useSearchStore.getState().reset();
  });

  it("validates empty query and stores candidates from searchYouTube", async () => {
    await useSearchStore.getState().search("   ");
    expect(useSearchStore.getState().error).toBe("Vui lòng nhập từ khóa hoặc dán đường dẫn YouTube");

    await useSearchStore.getState().search("nơi này có anh", async () => sampleSearchResponse);
    const state = useSearchStore.getState();
    expect(state.error).toBeNull();
    expect(state.hasSearched).toBe(true);
    expect(state.cached).toBe(true);
    expect(state.candidates).toEqual(sampleSearchResponse.candidates);
  });

  it("resolves a YouTube URL or candidate into a Track and tracks resolving state", async () => {
    const track = await useSearchStore
      .getState()
      .resolveUrl("https://youtu.be/dQw4w9WgXcQ", "dQw4w9WgXcQ", async () => resolvedTrack);

    expect(track).toEqual(resolvedTrack);
    expect(useSearchStore.getState().resolvingSourceId).toBeNull();
    expect(useSearchStore.getState().resolvingUrl).toBe(false);
    expect(useSearchStore.getState().error).toBeNull();
  });
});
