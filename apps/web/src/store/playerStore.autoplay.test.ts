import type { RelatedTracksResponse, Track } from "@musound/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AUTOPLAY_STORAGE_KEY,
  setPlayerAutoplayClient,
  usePlayerStore,
} from "./playerStore";

function makeTrack(id: string, title: string, overrides: Partial<Track> = {}): Track {
  return {
    id,
    sourceType: "youtube",
    sourceId: `yt-${id.slice(0, 8)}`,
    title,
    artist: "Nghệ sĩ Demo",
    durationSec: 210,
    thumbnailUrl: `https://i.ytimg.com/vi/${id.slice(0, 8)}/hqdefault.jpg`,
    cacheStatus: "none",
    isCached: false,
    mimeType: null,
    fileSizeBytes: null,
    createdAt: "2026-12-19T00:00:00.000Z",
    ...overrides,
  };
}

class Deferred<T> {
  readonly promise: Promise<T>;
  resolve!: (value: T) => void;
  reject!: (reason?: unknown) => void;

  constructor() {
    this.promise = new Promise<T>((res, rej) => {
      this.resolve = res;
      this.reject = rej;
    });
  }
}

function createFakeLocalStorage() {
  const data = new Map<string, string>();
  return {
    data,
    storage: {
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
    } as Storage,
  };
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

const trackA = makeTrack("11111111-1111-4111-8111-111111111111", "Bài A");
const trackB = makeTrack("22222222-2222-4222-8222-222222222222", "Bài B");
const trackC = makeTrack("33333333-3333-4333-8333-333333333333", "Gợi ý C");
const trackD = makeTrack("44444444-4444-4444-8444-444444444444", "Gợi ý D");

describe("playerStore Autoplay / Up Next seam", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    setPlayerAutoplayClient(null);
    usePlayerStore.getState().reset();
  });

  afterEach(() => {
    setPlayerAutoplayClient(null);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("defaults autoplayEnabled to true and persists toggle changes in localStorage", () => {
    const fake = createFakeLocalStorage();
    vi.stubGlobal("window", { localStorage: fake.storage });

    usePlayerStore.getState().reset();
    expect(usePlayerStore.getState().autoplayEnabled).toBe(true);
    expect(usePlayerStore.getState().isFetchingAutoplay).toBe(false);

    usePlayerStore.getState().toggleAutoplay();
    expect(usePlayerStore.getState().autoplayEnabled).toBe(false);
    expect(fake.data.get(AUTOPLAY_STORAGE_KEY)).toBe("false");

    // Re-hydrating via reset honors persisted localStorage value
    usePlayerStore.getState().reset();
    expect(usePlayerStore.getState().autoplayEnabled).toBe(false);

    usePlayerStore.getState().setAutoplayEnabled(true);
    expect(usePlayerStore.getState().autoplayEnabled).toBe(true);
    expect(fake.data.get(AUTOPLAY_STORAGE_KEY)).toBe("true");
  });

  it("fetches related tracks at the end of queue with repeatMode='off', excludes queue + historyStack + recent, moves finished track to historyStack, and populates queue", async () => {
    const deferred = new Deferred<RelatedTracksResponse>();
    const fetchRelatedTracks = vi.fn(() => deferred.promise);
    setPlayerAutoplayClient({ fetchRelatedTracks });

    usePlayerStore.getState().playNow(trackA, [trackA, trackB]);
    usePlayerStore.getState().nextTrack();
    expect(usePlayerStore.getState().queue.map((t) => t.id)).toEqual([trackB.id]);
    expect(usePlayerStore.getState().historyStack.map((t) => t.id)).toEqual([trackA.id]);

    usePlayerStore.getState().handleTrackEnded();

    expect(fetchRelatedTracks).toHaveBeenCalledTimes(1);
    expect(fetchRelatedTracks).toHaveBeenCalledWith(trackB.id, {
      exclude: [trackB.id, trackA.id],
      limit: 10,
    });
    expect(usePlayerStore.getState().isFetchingAutoplay).toBe(true);
    expect(usePlayerStore.getState().isPlaying).toBe(false);

    // Duplicate trackA from historyStack must be ignored defensively
    deferred.resolve({
      seedTrackId: trackB.id,
      source: "youtube_radio",
      tracks: [trackA, trackC, trackD],
    });
    await flushMicrotasks();

    const state = usePlayerStore.getState();
    expect(state.isFetchingAutoplay).toBe(false);
    expect(state.queue.map((t) => t.id)).toEqual([trackC.id, trackD.id]);
    expect(state.queueIndex).toBe(0);
    expect(state.historyStack.map((t) => t.id)).toEqual([trackA.id, trackB.id]);
    expect(state.currentTrack?.id).toBe(trackC.id);
    expect(state.isPlaying).toBe(true);
  });

  it("does not trigger Autoplay when disabled, repeating, not on the last track, or manually advancing", () => {
    const fetchRelatedTracks = vi.fn(
      async (): Promise<RelatedTracksResponse> => ({
        seedTrackId: trackB.id,
        source: "youtube_radio",
        tracks: [trackC],
      })
    );
    setPlayerAutoplayClient({ fetchRelatedTracks });

    // Not on last track
    usePlayerStore.getState().playNow(trackA, [trackA, trackB]);
    usePlayerStore.getState().handleTrackEnded();
    expect(fetchRelatedTracks).not.toHaveBeenCalled();
    expect(usePlayerStore.getState().currentTrack?.id).toBe(trackB.id);

    // Manual nextTrack() on last track does not trigger Autoplay
    usePlayerStore.getState().nextTrack();
    expect(fetchRelatedTracks).not.toHaveBeenCalled();
    expect(usePlayerStore.getState().isPlaying).toBe(false);

    // Repeat All on single track replays without calling Autoplay
    usePlayerStore.getState().cycleRepeatMode();
    expect(usePlayerStore.getState().repeatMode).toBe("all");
    usePlayerStore.getState().handleTrackEnded();
    expect(fetchRelatedTracks).not.toHaveBeenCalled();
    expect(usePlayerStore.getState().currentTrack?.id).toBe(trackB.id);
    expect(usePlayerStore.getState().queue.map((t) => t.id)).toEqual([trackB.id]);

    // Repeat One
    usePlayerStore.getState().cycleRepeatMode();
    expect(usePlayerStore.getState().repeatMode).toBe("one");
    usePlayerStore.getState().handleTrackEnded();
    expect(fetchRelatedTracks).not.toHaveBeenCalled();
    expect(usePlayerStore.getState().currentTrack?.id).toBe(trackB.id);

    // Back to Repeat Off, but Autoplay disabled
    usePlayerStore.getState().cycleRepeatMode();
    expect(usePlayerStore.getState().repeatMode).toBe("off");
    usePlayerStore.getState().setAutoplayEnabled(false);
    usePlayerStore.getState().handleTrackEnded();
    expect(fetchRelatedTracks).not.toHaveBeenCalled();
    expect(usePlayerStore.getState().isPlaying).toBe(false);
  });

  it("stops cleanly on fetch failure or empty suggestion list", async () => {
    const fetchRelatedTracks = vi
      .fn<() => Promise<RelatedTracksResponse>>()
      .mockRejectedValueOnce(new Error("Network error"))
      .mockResolvedValueOnce({
        seedTrackId: trackA.id,
        source: "library_fallback",
        tracks: [trackA],
      });
    setPlayerAutoplayClient({ fetchRelatedTracks });

    usePlayerStore.getState().playNow(trackA, [trackA]);
    usePlayerStore.getState().handleTrackEnded();
    await flushMicrotasks();

    expect(usePlayerStore.getState().isFetchingAutoplay).toBe(false);
    expect(usePlayerStore.getState().isPlaying).toBe(false);
    expect(usePlayerStore.getState().queue).toEqual([trackA]);

    usePlayerStore.getState().handleTrackEnded();
    await flushMicrotasks();

    expect(usePlayerStore.getState().isFetchingAutoplay).toBe(false);
    expect(usePlayerStore.getState().isPlaying).toBe(false);
    expect(usePlayerStore.getState().queue).toEqual([trackA]);
  });

  it("ignores stale in-flight Autoplay responses after user changes track or disables Autoplay", async () => {
    const deferred = new Deferred<RelatedTracksResponse>();
    const fetchRelatedTracks = vi.fn(() => deferred.promise);
    setPlayerAutoplayClient({ fetchRelatedTracks });

    usePlayerStore.getState().playNow(trackA, [trackA]);
    usePlayerStore.getState().handleTrackEnded();
    expect(usePlayerStore.getState().isFetchingAutoplay).toBe(true);

    // User manually picks trackB before response arrives
    usePlayerStore.getState().playTrack(trackB);
    expect(usePlayerStore.getState().isFetchingAutoplay).toBe(false);

    deferred.resolve({
      seedTrackId: trackA.id,
      source: "youtube_radio",
      tracks: [trackC],
    });
    await flushMicrotasks();

    expect(usePlayerStore.getState().currentTrack?.id).toBe(trackB.id);
    expect(usePlayerStore.getState().queue.map((t) => t.id)).toEqual([trackB.id]);

    // Also cancels cleanly when toggled off mid-flight
    const deferred2 = new Deferred<RelatedTracksResponse>();
    fetchRelatedTracks.mockReturnValueOnce(deferred2.promise);
    usePlayerStore.getState().handleTrackEnded();
    expect(usePlayerStore.getState().isFetchingAutoplay).toBe(true);
    usePlayerStore.getState().setAutoplayEnabled(false);
    expect(usePlayerStore.getState().isFetchingAutoplay).toBe(false);
    deferred2.resolve({
      seedTrackId: trackB.id,
      source: "youtube_radio",
      tracks: [trackD],
    });
    await flushMicrotasks();

    expect(usePlayerStore.getState().currentTrack?.id).toBe(trackB.id);
    expect(usePlayerStore.getState().queue.map((t) => t.id)).toEqual([trackB.id]);
  });

  it("excludes recently played non-local tracks (bounded to last 50) from Autoplay requests and clears them on reset", async () => {
    const fetchRelatedTracks = vi.fn(
      async (
        seedId: string,
        _options?: { exclude?: string[]; limit?: number }
      ): Promise<RelatedTracksResponse> => ({
        seedTrackId: seedId,
        source: "youtube_radio",
        tracks: [],
      })
    );
    setPlayerAutoplayClient({ fetchRelatedTracks });

    const tracks52 = Array.from({ length: 52 }, (_, idx) =>
      makeTrack(
        `00000000-0000-4000-8000-${String(idx + 1).padStart(12, "0")}`,
        `Track ${idx + 1}`
      )
    );
    const localTrack = {
      ...makeTrack("local-abc123", "Local Song"),
      sourceType: "local" as const,
      sourceId: null,
      localPath: "C:\\Music\\song.mp3",
      folderPath: "C:\\Music",
      coverPath: null,
    };

    for (const track of tracks52) {
      usePlayerStore.getState().playTrack(track);
    }
    // Local track must never be included in exclude
    usePlayerStore.getState().playTrack(localTrack);
    // Replace queue with only the last track (tracks52[51])
    usePlayerStore.getState().playNow(tracks52[51]!, [tracks52[51]!]);
    usePlayerStore.getState().handleTrackEnded();

    expect(fetchRelatedTracks).toHaveBeenCalledTimes(1);
    const calledExclude = fetchRelatedTracks.mock.calls[0]?.[1]?.exclude ?? [];
    expect(calledExclude).toHaveLength(50);
    expect(calledExclude).not.toContain(localTrack.id);
    expect(calledExclude).not.toContain(tracks52[0]!.id);
    expect(calledExclude).not.toContain(tracks52[1]!.id);
    expect(calledExclude).toContain(tracks52[2]!.id);
    expect(calledExclude).toContain(tracks52[51]!.id);

    // reset() clears recently played history
    fetchRelatedTracks.mockClear();
    usePlayerStore.getState().reset();
    usePlayerStore.getState().playNow(trackA, [trackA]);
    usePlayerStore.getState().handleTrackEnded();
    expect(fetchRelatedTracks).toHaveBeenCalledWith(trackA.id, {
      exclude: [trackA.id],
      limit: 10,
    });
  });

  it("filters out recentlyPlayedTrackIds from Autoplay response even after clearQueue empties historyStack", async () => {
    const deferred = new Deferred<RelatedTracksResponse>();
    const fetchRelatedTracks = vi.fn(() => deferred.promise);
    setPlayerAutoplayClient({ fetchRelatedTracks });

    // Listen to trackA, then clearQueue empties queue + historyStack while preserving recentlyPlayedTrackIds
    usePlayerStore.getState().playTrack(trackA);
    usePlayerStore.getState().clearQueue();
    expect(usePlayerStore.getState().historyStack).toEqual([]);
    expect(usePlayerStore.getState().recentlyPlayedTrackIds).toContain(trackA.id);

    usePlayerStore.getState().playNow(trackB, [trackB]);
    usePlayerStore.getState().handleTrackEnded();

    expect(fetchRelatedTracks).toHaveBeenCalledWith(trackB.id, {
      exclude: [trackB.id, trackA.id],
      limit: 10,
    });

    // Server still returns trackA even though historyStack is empty
    deferred.resolve({
      seedTrackId: trackB.id,
      source: "youtube_radio",
      tracks: [trackA, trackC],
    });
    await flushMicrotasks();

    const state = usePlayerStore.getState();
    expect(state.isFetchingAutoplay).toBe(false);
    expect(state.queue.map((t) => t.id)).toEqual([trackC.id]);
    expect(state.currentTrack?.id).toBe(trackC.id);
    expect(state.isPlaying).toBe(true);
  });
});
