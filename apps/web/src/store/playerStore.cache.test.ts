import { type CacheTriggerResponse, type Track } from "@musound/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setPlayerCacheClient, usePlayerStore } from "./playerStore";

function makeYouTubeTrack(overrides: Partial<Track> = {}): Track {
  return {
    id: "55555555-5555-4555-8555-555555555555",
    sourceType: "youtube",
    sourceId: "yt-cache-01",
    title: "Bài hát YouTube dài",
    artist: "Ca sĩ Demo",
    durationSec: 240,
    thumbnailUrl: "https://i.ytimg.com/vi/yt-cache-01/hqdefault.jpg",
    cacheStatus: "none",
    isCached: false,
    mimeType: null,
    fileSizeBytes: null,
    createdAt: "2026-12-18T00:00:00.000Z",
    ...overrides,
  };
}

function advancePlayback(fromSec: number, toSec: number, stepSec = 1): void {
  for (let t = fromSec + stepSec; t <= toSec; t += stepSec) {
    usePlayerStore.getState().syncProgress(t);
  }
}

describe("playerStore CacheThreshold tracking seam", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    usePlayerStore.getState().reset();
    setPlayerCacheClient(null);
  });

  afterEach(() => {
    usePlayerStore.getState().reset();
    setPlayerCacheClient(null);
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("triggers background cache at 60s of active playback for tracks >= 90s", async () => {
    const track = makeYouTubeTrack({ durationSec: 240 });
    const triggerCache = vi.fn(async (trackId: string): Promise<CacheTriggerResponse> => ({
      accepted: true,
      track: { ...track, id: trackId, cacheStatus: "caching" },
    }));
    setPlayerCacheClient({ triggerTrackCache: triggerCache });

    usePlayerStore.getState().playTrack(track);

    advancePlayback(0, 59, 1);
    expect(triggerCache).not.toHaveBeenCalled();
    expect(usePlayerStore.getState().activeListenedSeconds).toBe(59);

    usePlayerStore.getState().syncProgress(60);
    expect(triggerCache).toHaveBeenCalledTimes(1);
    expect(triggerCache).toHaveBeenCalledWith(track.id);

    await Promise.resolve();
    expect(usePlayerStore.getState().currentTrack?.cacheStatus).toBe("caching");
  });

  it("triggers background cache at 50% duration for short tracks < 90s", async () => {
    const shortTrack = makeYouTubeTrack({
      id: "66666666-6666-4666-8666-666666666666",
      sourceId: "yt-short-89",
      durationSec: 89, // Math.floor(89 * 0.5) = 44
    });
    const triggerCache = vi.fn(async (): Promise<CacheTriggerResponse> => ({
      accepted: true,
      track: { ...shortTrack, cacheStatus: "caching" },
    }));
    setPlayerCacheClient({ triggerTrackCache: triggerCache });

    usePlayerStore.getState().playTrack(shortTrack);

    advancePlayback(0, 43, 1);
    expect(triggerCache).not.toHaveBeenCalled();

    usePlayerStore.getState().syncProgress(44);
    expect(triggerCache).toHaveBeenCalledTimes(1);
    expect(triggerCache).toHaveBeenCalledWith(shortTrack.id);
  });

  it("ignores paused progress ticks and seek jumps when counting active listening seconds", () => {
    const track = makeYouTubeTrack({ durationSec: 200 });
    const triggerCache = vi.fn(async (): Promise<CacheTriggerResponse> => ({
      accepted: true,
      track: { ...track, cacheStatus: "caching" },
    }));
    setPlayerCacheClient({ triggerTrackCache: triggerCache });

    usePlayerStore.getState().playTrack(track);
    advancePlayback(0, 10, 1);
    expect(usePlayerStore.getState().activeListenedSeconds).toBe(10);

    // Pausing prevents counting stray progress updates
    usePlayerStore.getState().pause();
    usePlayerStore.getState().syncProgress(15);
    expect(usePlayerStore.getState().activeListenedSeconds).toBe(10);

    // Seeking far ahead does not count the jump
    usePlayerStore.getState().resume();
    usePlayerStore.getState().seekTo(150);
    usePlayerStore.getState().syncProgress(150);
    expect(usePlayerStore.getState().activeListenedSeconds).toBe(10);
    expect(triggerCache).not.toHaveBeenCalled();

    // Unannounced large jump (>5s) is also treated as a seek jump
    usePlayerStore.getState().syncProgress(180);
    expect(usePlayerStore.getState().activeListenedSeconds).toBe(10);
    expect(triggerCache).not.toHaveBeenCalled();

    // Continuing real playback for 50 more seconds reaches 60s total
    advancePlayback(180, 230, 1);
    expect(usePlayerStore.getState().activeListenedSeconds).toBe(60);
    expect(triggerCache).toHaveBeenCalledTimes(1);
  });

  it("fires POST /api/tracks/:id/cache at most once per track across seeks and replays", () => {
    const trackA = makeYouTubeTrack({
      id: "77777777-7777-4777-8777-777777777777",
      sourceId: "yt-single-a",
      durationSec: 60, // threshold = 30s
    });
    const trackB = makeYouTubeTrack({
      id: "88888888-8888-4888-8888-888888888888",
      sourceId: "yt-single-b",
      durationSec: 120, // threshold = 60s
    });

    const triggerCache = vi.fn(async (trackId: string): Promise<CacheTriggerResponse> => ({
      accepted: true,
      track: { ...(trackId === trackA.id ? trackA : trackB), cacheStatus: "caching" },
    }));
    setPlayerCacheClient({ triggerTrackCache: triggerCache });

    usePlayerStore.getState().playNow(trackA, [trackA, trackB]);
    advancePlayback(0, 35, 1);
    expect(triggerCache).toHaveBeenCalledTimes(1);
    expect(triggerCache).toHaveBeenLastCalledWith(trackA.id);

    // Seeking back and replaying past threshold does not fire again for trackA
    usePlayerStore.getState().seekTo(0);
    advancePlayback(0, 40, 1);
    expect(triggerCache).toHaveBeenCalledTimes(1);

    // Switching to trackB and back to trackA still never re-triggers trackA
    usePlayerStore.getState().nextTrack();
    advancePlayback(0, 10, 1);
    usePlayerStore.getState().playTrack(trackA);
    advancePlayback(0, 40, 1);
    expect(triggerCache).toHaveBeenCalledTimes(1);
  });

  it("skips uploaded tracks, already cached YouTube tracks, and 0-duration tracks", () => {
    const uploadedTrack = makeYouTubeTrack({
      id: "99999999-9999-4999-8999-999999999991",
      sourceType: "upload",
      sourceId: null,
      cacheStatus: "cached",
      isCached: true,
      durationSec: 180,
    });
    const cachedYouTubeTrack = makeYouTubeTrack({
      id: "99999999-9999-4999-8999-999999999992",
      sourceType: "youtube",
      sourceId: "yt-already-cached",
      cacheStatus: "cached",
      isCached: true,
      durationSec: 180,
    });
    const unknownDurationTrack = makeYouTubeTrack({
      id: "99999999-9999-4999-8999-999999999993",
      sourceType: "youtube",
      sourceId: "yt-zero-dur",
      durationSec: 0,
    });

    const triggerCache = vi.fn(async (): Promise<CacheTriggerResponse> => ({
      accepted: true,
      track: unknownDurationTrack,
    }));
    setPlayerCacheClient({ triggerTrackCache: triggerCache });

    usePlayerStore.getState().playTrack(uploadedTrack);
    advancePlayback(0, 70, 1);
    expect(triggerCache).not.toHaveBeenCalled();

    usePlayerStore.getState().playTrack(cachedYouTubeTrack);
    advancePlayback(0, 70, 1);
    expect(triggerCache).not.toHaveBeenCalled();

    usePlayerStore.getState().playTrack(unknownDurationTrack);
    advancePlayback(0, 10, 1);
    expect(triggerCache).not.toHaveBeenCalled();

    // Once audio metadata provides duration = 60s (threshold 30s), continuing to 30s triggers
    usePlayerStore.getState().syncProgress(11, 60);
    advancePlayback(11, 30, 1);
    expect(triggerCache).toHaveBeenCalledTimes(1);
    expect(triggerCache).toHaveBeenCalledWith(unknownDurationTrack.id);
  });

  it("refreshes track state to cached when follow-up track fetch observes completion", async () => {
    const track = makeYouTubeTrack({ durationSec: 60 });
    const triggerCache = vi.fn(async (): Promise<CacheTriggerResponse> => ({
      accepted: true,
      track: { ...track, cacheStatus: "caching" },
    }));
    const fetchTrack = vi.fn(async (): Promise<Track> => ({
      ...track,
      cacheStatus: "cached",
      isCached: true,
      mimeType: "audio/mp4",
      fileSizeBytes: 512_000,
    }));
    const onTrackRefreshed = vi.fn();

    setPlayerCacheClient({
      triggerTrackCache: triggerCache,
      fetchTrack,
      onTrackRefreshed,
    });

    usePlayerStore.getState().playNow(track, [track]);
    advancePlayback(0, 30, 1);

    await Promise.resolve();
    expect(usePlayerStore.getState().currentTrack?.cacheStatus).toBe("caching");

    await vi.runOnlyPendingTimersAsync();
    await Promise.resolve();

    expect(fetchTrack).toHaveBeenCalledWith(track.id);
    expect(usePlayerStore.getState().currentTrack?.isCached).toBe(true);
    expect(usePlayerStore.getState().currentTrack?.cacheStatus).toBe("cached");
    expect(usePlayerStore.getState().queue[0]?.isCached).toBe(true);
    expect(onTrackRefreshed).toHaveBeenCalledWith(
      expect.objectContaining({ id: track.id, isCached: true, cacheStatus: "cached" })
    );
  });
});
