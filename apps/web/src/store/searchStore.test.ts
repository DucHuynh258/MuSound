import type { SearchCandidate, SearchResponse, Track } from "@musound/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useLibraryStore } from "./libraryStore";
import { usePlayerStore } from "./playerStore";
import { useSearchStore } from "./searchStore";
import { useTracksStore } from "./tracksStore";

const candidateA: SearchCandidate = {
  sourceId: "dQw4w9WgXcQ",
  title: "Nơi Này Có Anh",
  artist: "Sơn Tùng M-TP",
  durationSec: 278,
  thumbnailUrl: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
  webpageUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
};

const candidateB: SearchCandidate = {
  sourceId: "abc123XYZ89",
  title: "Chúng Ta Của Hiện Tại",
  artist: "Sơn Tùng M-TP",
  durationSec: 301,
  thumbnailUrl: "https://i.ytimg.com/vi/abc123XYZ89/hqdefault.jpg",
  webpageUrl: "https://www.youtube.com/watch?v=abc123XYZ89",
};

const sampleSearchResponse: SearchResponse = {
  query: "nơi này có anh",
  cached: true,
  candidates: [candidateA],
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

const resolvedTrackB: Track = {
  ...resolvedTrack,
  id: "66666666-6666-4666-8666-666666666666",
  sourceId: "abc123XYZ89",
  title: "Chúng Ta Của Hiện Tại",
  durationSec: 301,
  thumbnailUrl: "https://i.ytimg.com/vi/abc123XYZ89/hqdefault.jpg",
};

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("searchStore", () => {
  beforeEach(() => {
    useSearchStore.getState().reset();
    useTracksStore.getState().reset();
    useLibraryStore.getState().reset();
    usePlayerStore.getState().reset();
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

  it("caches resolved candidates in resolvedTracksBySourceId and avoids duplicate resolver calls", async () => {
    const resolver = vi.fn(async () => resolvedTrack);

    const first = await useSearchStore.getState().resolveCandidate(candidateA, resolver);
    const second = await useSearchStore.getState().resolveCandidate(candidateA, resolver);

    expect(first).toEqual(resolvedTrack);
    expect(second).toEqual(resolvedTrack);
    expect(resolver).toHaveBeenCalledTimes(1);
    expect(resolver).toHaveBeenCalledWith(candidateA.webpageUrl);
    expect(useSearchStore.getState().resolvedTracksBySourceId[candidateA.sourceId]).toEqual(
      resolvedTrack
    );
    expect(useSearchStore.getState().resolvingSourceIds).toEqual([]);
  });

  it("returns existing YouTube tracks from tracksStore, libraryStore, and playerStore without calling resolver", async () => {
    const resolver = vi.fn(async () => resolvedTrack);

    useTracksStore.setState({ tracks: [resolvedTrack] });
    expect(await useSearchStore.getState().resolveCandidate(candidateA, resolver)).toEqual(
      resolvedTrack
    );
    expect(resolver).not.toHaveBeenCalled();

    useTracksStore.getState().reset();
    useSearchStore.getState().reset();
    useLibraryStore.setState({ likedTracks: [resolvedTrack] });
    expect(await useSearchStore.getState().resolveCandidate(candidateA, resolver)).toEqual(
      resolvedTrack
    );
    expect(resolver).not.toHaveBeenCalled();

    useLibraryStore.getState().reset();
    useSearchStore.getState().reset();
    useLibraryStore.setState({ historyTracks: [resolvedTrack] });
    expect(await useSearchStore.getState().resolveCandidate(candidateA, resolver)).toEqual(
      resolvedTrack
    );
    expect(resolver).not.toHaveBeenCalled();

    useLibraryStore.getState().reset();
    useSearchStore.getState().reset();
    usePlayerStore.setState({ currentTrack: resolvedTrack, queue: [] });
    expect(await useSearchStore.getState().resolveCandidate(candidateA, resolver)).toEqual(
      resolvedTrack
    );
    expect(resolver).not.toHaveBeenCalled();

    usePlayerStore.setState({ currentTrack: null, queue: [resolvedTrack] });
    expect(await useSearchStore.getState().resolveCandidate(candidateA, resolver)).toEqual(
      resolvedTrack
    );
    expect(resolver).not.toHaveBeenCalled();
  });

  it("coalesces concurrent in-flight resolveCandidate calls for the same sourceId", async () => {
    const deferred = createDeferred<Track>();
    const resolver = vi.fn(() => deferred.promise);

    const p1 = useSearchStore.getState().resolveCandidate(candidateA, resolver);
    const p2 = useSearchStore.getState().resolveCandidate(candidateA, resolver);
    const p3 = useSearchStore.getState().resolveCandidate(candidateA, resolver);

    expect(resolver).toHaveBeenCalledTimes(1);
    expect(useSearchStore.getState().resolvingSourceIds).toEqual([candidateA.sourceId]);

    deferred.resolve(resolvedTrack);
    const [r1, r2, r3] = await Promise.all([p1, p2, p3]);

    expect(r1).toEqual(resolvedTrack);
    expect(r2).toEqual(resolvedTrack);
    expect(r3).toEqual(resolvedTrack);
    expect(useSearchStore.getState().resolvingSourceIds).toEqual([]);
    expect(useSearchStore.getState().resolvingSourceId).toBeNull();
  });

  it("tracks different sourceIds independently during concurrent resolution", async () => {
    const deferredA = createDeferred<Track>();
    const deferredB = createDeferred<Track>();
    const resolverA = vi.fn(() => deferredA.promise);
    const resolverB = vi.fn(() => deferredB.promise);

    const pA = useSearchStore.getState().resolveCandidate(candidateA, resolverA);
    const pB = useSearchStore.getState().resolveCandidate(candidateB, resolverB);

    expect(useSearchStore.getState().resolvingSourceIds).toEqual([
      candidateA.sourceId,
      candidateB.sourceId,
    ]);

    deferredA.resolve(resolvedTrack);
    await pA;

    expect(useSearchStore.getState().resolvingSourceIds).toEqual([candidateB.sourceId]);
    expect(useSearchStore.getState().resolvedTracksBySourceId[candidateA.sourceId]).toEqual(
      resolvedTrack
    );

    deferredB.resolve(resolvedTrackB);
    await pB;

    expect(useSearchStore.getState().resolvingSourceIds).toEqual([]);
    expect(useSearchStore.getState().resolvedTracksBySourceId[candidateB.sourceId]).toEqual(
      resolvedTrackB
    );
  });

  it("clears in-flight and resolving state on error so subsequent retries succeed", async () => {
    const failingResolver = vi.fn(async () => {
      throw new Error("Tạm thời không phân giải được");
    });

    await expect(
      useSearchStore.getState().resolveCandidate(candidateA, failingResolver)
    ).rejects.toThrow("Tạm thời không phân giải được");

    expect(useSearchStore.getState().resolvingSourceIds).toEqual([]);
    expect(useSearchStore.getState().resolvingSourceId).toBeNull();
    expect(useSearchStore.getState().error).toBe("Tạm thời không phân giải được");
    expect(useSearchStore.getState().resolvedTracksBySourceId[candidateA.sourceId]).toBeUndefined();

    const okResolver = vi.fn(async () => resolvedTrack);
    const retried = await useSearchStore.getState().resolveCandidate(candidateA, okResolver);
    expect(retried).toEqual(resolvedTrack);
    expect(okResolver).toHaveBeenCalledTimes(1);
    expect(useSearchStore.getState().error).toBeNull();
  });

  it("clears cache and ignores stale in-flight resolution when reset() is called", async () => {
    const deferred = createDeferred<Track>();
    const staleResolver = vi.fn(() => deferred.promise);

    const pending = useSearchStore.getState().resolveCandidate(candidateA, staleResolver);
    expect(useSearchStore.getState().resolvingSourceIds).toEqual([candidateA.sourceId]);

    useSearchStore.getState().reset();
    expect(useSearchStore.getState().resolvingSourceIds).toEqual([]);
    expect(useSearchStore.getState().resolvedTracksBySourceId).toEqual({});

    deferred.resolve(resolvedTrack);
    await pending;

    expect(useSearchStore.getState().resolvedTracksBySourceId).toEqual({});

    const freshResolver = vi.fn(async () => resolvedTrack);
    await useSearchStore.getState().resolveCandidate(candidateA, freshResolver);
    expect(freshResolver).toHaveBeenCalledTimes(1);
  });

  it("supports source/filterType switching with auto re-search, collections, and suggestions", async () => {
    const fetcher = vi.fn(async (q: string, options?: { source?: string; type?: string }) => ({
      query: q,
      source: (options?.source ?? "ytmusic") as "ytmusic" | "youtube",
      type: (options?.type ?? "song") as "song" | "video" | "album" | "playlist",
      candidates: options?.type === "album" ? [] : [candidateA],
      collections:
        options?.type === "album"
          ? [{ kind: "album" as const, id: "MPREb_1", title: "Album 1", subtitle: "Artist", thumbnailUrl: null }]
          : [],
    }));

    await useSearchStore.getState().search("Sơn Tùng", fetcher);
    expect(fetcher).toHaveBeenCalledWith("Sơn Tùng", { source: "ytmusic", type: "song" });
    expect(useSearchStore.getState().candidates).toHaveLength(1);

    useSearchStore.getState().setFilterType("album", fetcher);
    await Promise.resolve();
    expect(fetcher).toHaveBeenLastCalledWith("Sơn Tùng", { source: "ytmusic", type: "album" });
    expect(useSearchStore.getState().collections).toHaveLength(1);

    useSearchStore.getState().setSource("youtube", fetcher);
    await Promise.resolve();
    expect(useSearchStore.getState().filterType).toBe("video");
    expect(fetcher).toHaveBeenLastCalledWith("Sơn Tùng", { source: "youtube", type: "video" });

    const suggestFetcher = vi.fn(async () => [
      "s1", "s2", "s3", "s4", "s5", "s6", "s7", "s8", "s9",
    ]);
    await useSearchStore.getState().loadSuggestions("Sơ", suggestFetcher);
    expect(useSearchStore.getState().suggestions).toHaveLength(8);
    expect(suggestFetcher).toHaveBeenCalledWith("Sơ", "youtube");

    await useSearchStore.getState().loadSuggestions("   ", suggestFetcher);
    expect(useSearchStore.getState().suggestions).toEqual([]);
  });
});
