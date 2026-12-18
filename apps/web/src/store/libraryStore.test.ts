import type { Track } from "@musound/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLibraryApiClient, useLibraryStore } from "./libraryStore";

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

describe("libraryStore", () => {
  const trackA = makeTrack("11111111-1111-4111-8111-111111111111", "Bài hát A");
  const trackB = makeTrack("22222222-2222-4222-8222-222222222222", "Bài hát B");

  beforeEach(() => {
    useLibraryStore.getState().reset();
    setLibraryApiClient(null);
  });

  afterEach(() => {
    useLibraryStore.getState().reset();
    setLibraryApiClient(null);
    vi.restoreAllMocks();
  });

  it("loads liked tracks and history tracks from the API client", async () => {
    setLibraryApiClient({
      fetchLikes: async () => ({ tracks: [trackA], likedTrackIds: [trackA.id] }),
      fetchHistory: async () => ({
        tracks: [trackB, trackA],
        entries: [
          { track: trackB, playedAt: "2026-12-18T02:00:00.000Z" },
          { track: trackA, playedAt: "2026-12-18T01:00:00.000Z" },
        ],
      }),
    });

    await Promise.all([
      useLibraryStore.getState().loadLikes(),
      useLibraryStore.getState().loadHistory(),
    ]);

    const state = useLibraryStore.getState();
    expect(state.likedIds.has(trackA.id)).toBe(true);
    expect(state.likedIds.has(trackB.id)).toBe(false);
    expect(state.likedTracks).toEqual([trackA]);
    expect(state.historyTracks).toEqual([trackB, trackA]);
  });

  it("optimistically toggles likes and reverts when API fails", async () => {
    const likeTrack = vi.fn(async () => ({
      liked: true,
      trackId: trackA.id,
      track: { ...trackA, cacheStatus: "caching" as const },
      cacheTriggered: true,
    }));
    const unlikeTrack = vi.fn(async () => {
      throw new Error("Không thể cập nhật yêu thích");
    });

    setLibraryApiClient({ likeTrack, unlikeTrack });

    // Like trackA
    await useLibraryStore.getState().toggleLike(trackA);
    expect(likeTrack).toHaveBeenCalledWith(trackA.id);
    expect(useLibraryStore.getState().likedIds.has(trackA.id)).toBe(true);
    expect(useLibraryStore.getState().likedTracks[0]?.cacheStatus).toBe("caching");

    // Attempt unlike by ID -> fails -> reverts back to liked
    await useLibraryStore.getState().toggleLike(trackA.id);
    expect(unlikeTrack).toHaveBeenCalledWith(trackA.id);
    expect(useLibraryStore.getState().likedIds.has(trackA.id)).toBe(true);
    expect(useLibraryStore.getState().likedTracks).toHaveLength(1);
    expect(useLibraryStore.getState().likesError).toBe("Không thể cập nhật yêu thích");
  });

  it("records play history deduplicated with most recent first and syncs server when requested", async () => {
    const recordTrackHistory = vi.fn(async () => ({
      recorded: true,
      trackId: trackB.id,
      playedAt: "2026-12-18T03:00:00.000Z",
    }));
    setLibraryApiClient({ recordTrackHistory });

    await useLibraryStore.getState().recordPlay(trackA, { syncServer: false });
    await useLibraryStore.getState().recordPlay(trackB, { syncServer: true });
    await useLibraryStore.getState().recordPlay(trackA, { syncServer: false });

    expect(recordTrackHistory).toHaveBeenCalledTimes(1);
    expect(recordTrackHistory).toHaveBeenCalledWith(trackB.id);
    expect(useLibraryStore.getState().historyTracks.map((t) => t.id)).toEqual([
      trackA.id,
      trackB.id,
    ]);
  });
});
