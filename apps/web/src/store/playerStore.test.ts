import type { Track } from "@musound/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePlayerStore } from "./playerStore";

const trackA: Track = {
  id: "11111111-1111-4111-8111-111111111111",
  sourceType: "upload",
  sourceId: null,
  title: "Chiều Hôm Ấy",
  artist: "JayKii",
  durationSec: 245,
  thumbnailUrl: null,
  cacheStatus: "cached",
  isCached: true,
  mimeType: "audio/mpeg",
  fileSizeBytes: 3_500_000,
  createdAt: "2026-12-18T00:00:00.000Z",
};

const trackB: Track = {
  id: "22222222-2222-4222-8222-222222222222",
  sourceType: "upload",
  sourceId: null,
  title: "Nàng Thơ",
  artist: "Hoàng Dũng",
  durationSec: 254,
  thumbnailUrl: null,
  cacheStatus: "cached",
  isCached: true,
  mimeType: "audio/mp4",
  fileSizeBytes: 4_100_000,
  createdAt: "2026-12-18T00:01:00.000Z",
};

const trackC: Track = {
  id: "33333333-3333-4333-8333-333333333333",
  sourceType: "youtube",
  sourceId: "abc123xyz",
  title: "Em Của Ngày Hôm Qua",
  artist: "Sơn Tùng M-TP",
  durationSec: 230,
  thumbnailUrl: "https://example.com/thumb-c.jpg",
  cacheStatus: "none",
  isCached: false,
  mimeType: null,
  fileSizeBytes: null,
  createdAt: "2026-12-18T00:02:00.000Z",
};

describe("playerStore", () => {
  beforeEach(() => {
    usePlayerStore.getState().reset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("plays a track, initializes duration, and toggles play/pause", () => {
    expect(usePlayerStore.getState().currentTrack).toBeNull();
    usePlayerStore.getState().togglePlayPause();
    expect(usePlayerStore.getState().isPlaying).toBe(false);

    usePlayerStore.getState().playTrack(trackA);
    expect(usePlayerStore.getState().currentTrack).toEqual(trackA);
    expect(usePlayerStore.getState().isPlaying).toBe(true);
    expect(usePlayerStore.getState().currentTime).toBe(0);
    expect(usePlayerStore.getState().duration).toBe(245);

    usePlayerStore.getState().togglePlayPause();
    expect(usePlayerStore.getState().isPlaying).toBe(false);

    usePlayerStore.getState().togglePlayPause();
    expect(usePlayerStore.getState().isPlaying).toBe(true);
  });

  it("resets progress when switching tracks and clamps seek targets", () => {
    usePlayerStore.getState().playTrack(trackA);
    usePlayerStore.getState().syncProgress(120, 245);

    usePlayerStore.getState().seekTo(999);
    expect(usePlayerStore.getState().currentTime).toBe(245);
    expect(usePlayerStore.getState().seekRequest?.time).toBe(245);

    usePlayerStore.getState().seekTo(-10);
    expect(usePlayerStore.getState().currentTime).toBe(0);
    expect(usePlayerStore.getState().seekRequest?.time).toBe(0);

    const prevSeq = usePlayerStore.getState().seekRequest?.seq ?? 0;
    usePlayerStore.getState().seekTo(42);
    expect(usePlayerStore.getState().seekRequest?.time).toBe(42);
    expect(usePlayerStore.getState().seekRequest?.seq).toBeGreaterThan(prevSeq);

    usePlayerStore.getState().playTrack(trackB);
    expect(usePlayerStore.getState().currentTrack).toEqual(trackB);
    expect(usePlayerStore.getState().currentTime).toBe(0);
    expect(usePlayerStore.getState().duration).toBe(254);
    expect(usePlayerStore.getState().isPlaying).toBe(true);
  });

  it("records playbackError and pauses cleanly", () => {
    usePlayerStore.getState().playTrack(trackA);
    usePlayerStore.getState().setPlaybackError("Không thể phát tệp âm thanh này");

    expect(usePlayerStore.getState().playbackError).toBe("Không thể phát tệp âm thanh này");
    expect(usePlayerStore.getState().isPlaying).toBe(false);
  });

  it("manages queue with playNow, enqueue, playNext, removeFromQueue, reorderQueue, and clearQueue", () => {
    const store = usePlayerStore.getState();

    // playNow with explicit queue sets queueIndex to the chosen track
    store.playNow(trackB, [trackA, trackB]);
    expect(usePlayerStore.getState().currentTrack).toEqual(trackB);
    expect(usePlayerStore.getState().queue).toEqual([trackA, trackB]);
    expect(usePlayerStore.getState().queueIndex).toBe(1);
    expect(usePlayerStore.getState().isPlaying).toBe(true);

    // enqueue appends to the end without altering currentTrack
    usePlayerStore.getState().enqueue(trackC);
    expect(usePlayerStore.getState().queue).toEqual([trackA, trackB, trackC]);
    expect(usePlayerStore.getState().queueIndex).toBe(1);

    // playNext inserts right after queueIndex
    usePlayerStore.getState().playNow(trackA);
    expect(usePlayerStore.getState().queue).toEqual([trackA]);
    expect(usePlayerStore.getState().queueIndex).toBe(0);

    usePlayerStore.getState().enqueue(trackC);
    usePlayerStore.getState().playNext(trackB);
    expect(usePlayerStore.getState().queue).toEqual([trackA, trackB, trackC]);
    expect(usePlayerStore.getState().queueIndex).toBe(0);

    // reorderQueue moves trackC before trackA and keeps queueIndex pointing to trackA
    usePlayerStore.getState().reorderQueue(2, 0);
    expect(usePlayerStore.getState().queue).toEqual([trackC, trackA, trackB]);
    expect(usePlayerStore.getState().queueIndex).toBe(1);
    expect(usePlayerStore.getState().currentTrack).toEqual(trackA);

    // removeFromQueue before current index shifts queueIndex down
    usePlayerStore.getState().removeFromQueue(0);
    expect(usePlayerStore.getState().queue).toEqual([trackA, trackB]);
    expect(usePlayerStore.getState().queueIndex).toBe(0);
    expect(usePlayerStore.getState().currentTrack).toEqual(trackA);

    // removeFromQueue on current index advances to the next track
    usePlayerStore.getState().removeFromQueue(0);
    expect(usePlayerStore.getState().queue).toEqual([trackB]);
    expect(usePlayerStore.getState().queueIndex).toBe(0);
    expect(usePlayerStore.getState().currentTrack).toEqual(trackB);

    // clearQueue empties queue and stops playback
    usePlayerStore.getState().clearQueue();
    expect(usePlayerStore.getState().queue).toEqual([]);
    expect(usePlayerStore.getState().queueIndex).toBe(-1);
    expect(usePlayerStore.getState().currentTrack).toBeNull();
    expect(usePlayerStore.getState().isPlaying).toBe(false);
  });

  it("advances and rewinds with Repeat Off, All, and One, including >3s restart on prevTrack", () => {
    usePlayerStore.getState().playNow(trackA, [trackA, trackB, trackC]);

    // Repeat Off: nextTrack advances linearly, stops at end
    expect(usePlayerStore.getState().repeatMode).toBe("off");
    usePlayerStore.getState().nextTrack();
    expect(usePlayerStore.getState().currentTrack).toEqual(trackB);
    expect(usePlayerStore.getState().queueIndex).toBe(1);

    // prevTrack restarts current track when currentTime > 3s
    usePlayerStore.getState().syncProgress(12, 254);
    usePlayerStore.getState().prevTrack();
    expect(usePlayerStore.getState().currentTrack).toEqual(trackB);
    expect(usePlayerStore.getState().currentTime).toBe(0);
    expect(usePlayerStore.getState().seekRequest?.time).toBe(0);

    // prevTrack moves to previous track when currentTime <= 3s
    usePlayerStore.getState().syncProgress(2, 254);
    usePlayerStore.getState().prevTrack();
    expect(usePlayerStore.getState().currentTrack).toEqual(trackA);
    expect(usePlayerStore.getState().queueIndex).toBe(0);

    // Move to end of queue and finish with Repeat Off -> stops playing
    usePlayerStore.getState().playQueueIndex(2);
    usePlayerStore.getState().handleTrackEnded();
    expect(usePlayerStore.getState().currentTrack).toEqual(trackC);
    expect(usePlayerStore.getState().isPlaying).toBe(false);

    // Cycle Repeat Off -> All -> wraps around on nextTrack and prevTrack
    usePlayerStore.getState().cycleRepeatMode();
    expect(usePlayerStore.getState().repeatMode).toBe("all");
    usePlayerStore.getState().handleTrackEnded();
    expect(usePlayerStore.getState().currentTrack).toEqual(trackA);
    expect(usePlayerStore.getState().queueIndex).toBe(0);
    expect(usePlayerStore.getState().isPlaying).toBe(true);

    usePlayerStore.getState().prevTrack();
    expect(usePlayerStore.getState().currentTrack).toEqual(trackC);
    expect(usePlayerStore.getState().queueIndex).toBe(2);

    // Cycle Repeat All -> One -> replays current track when ended, but manual nextTrack still advances
    usePlayerStore.getState().cycleRepeatMode();
    expect(usePlayerStore.getState().repeatMode).toBe("one");
    usePlayerStore.getState().playQueueIndex(0);
    usePlayerStore.getState().syncProgress(90, 245);
    usePlayerStore.getState().handleTrackEnded();
    expect(usePlayerStore.getState().currentTrack).toEqual(trackA);
    expect(usePlayerStore.getState().currentTime).toBe(0);
    expect(usePlayerStore.getState().seekRequest?.time).toBe(0);
    expect(usePlayerStore.getState().isPlaying).toBe(true);

    usePlayerStore.getState().nextTrack();
    expect(usePlayerStore.getState().currentTrack).toEqual(trackB);

    // Cycle Repeat One -> Off
    usePlayerStore.getState().cycleRepeatMode();
    expect(usePlayerStore.getState().repeatMode).toBe("off");
  });

  it("picks a different track when Shuffle is enabled", () => {
    usePlayerStore.getState().playNow(trackA, [trackA, trackB, trackC]);
    usePlayerStore.getState().toggleShuffle();
    expect(usePlayerStore.getState().isShuffled).toBe(true);

    // With 2 remaining candidates ([1, 2]), Math.random() = 0.9 picks index 2 (trackC)
    vi.spyOn(Math, "random").mockReturnValue(0.9);
    usePlayerStore.getState().nextTrack();
    expect(usePlayerStore.getState().currentTrack).toEqual(trackC);
    expect(usePlayerStore.getState().queueIndex).toBe(2);
    expect(usePlayerStore.getState().isPlaying).toBe(true);
  });

  it("clamps volume, toggles mute, and manages queue/player sheet visibility", () => {
    expect(usePlayerStore.getState().volume).toBe(1);
    expect(usePlayerStore.getState().isMuted).toBe(false);

    usePlayerStore.getState().setVolume(1.4);
    expect(usePlayerStore.getState().volume).toBe(1);

    usePlayerStore.getState().setVolume(-0.2);
    expect(usePlayerStore.getState().volume).toBe(0);

    usePlayerStore.getState().setVolume(0.65);
    expect(usePlayerStore.getState().volume).toBe(0.65);

    usePlayerStore.getState().toggleMute();
    expect(usePlayerStore.getState().isMuted).toBe(true);

    // Raising volume while muted restores audible output
    usePlayerStore.getState().setVolume(0.5);
    expect(usePlayerStore.getState().isMuted).toBe(false);

    usePlayerStore.getState().toggleQueue();
    expect(usePlayerStore.getState().isQueueOpen).toBe(true);
    usePlayerStore.getState().setQueueOpen(false);
    expect(usePlayerStore.getState().isQueueOpen).toBe(false);

    usePlayerStore.getState().openPlayerSheet();
    expect(usePlayerStore.getState().isPlayerSheetOpen).toBe(true);
    usePlayerStore.getState().closePlayerSheet();
    expect(usePlayerStore.getState().isPlayerSheetOpen).toBe(false);
  });
});
