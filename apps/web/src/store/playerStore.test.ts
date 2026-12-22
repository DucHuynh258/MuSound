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

  it("enforces Up Next invariants across playNow, playTrack, enqueue, playNext, removeFromQueue, reorderQueue, clearUpcoming, and clearQueue", () => {
    const store = usePlayerStore.getState();

    // playNow with explicit queue slices from the chosen track so queue[0] === currentTrack
    store.playNow(trackB, [trackA, trackB, trackC]);
    expect(usePlayerStore.getState().currentTrack).toEqual(trackB);
    expect(usePlayerStore.getState().queue).toEqual([trackB, trackC]);
    expect(usePlayerStore.getState().queueIndex).toBe(0);
    expect(usePlayerStore.getState().historyStack).toEqual([]);
    expect(usePlayerStore.getState().isPlaying).toBe(true);

    // playNow with a list that does not contain the track prepends it and pushes prior currentTrack to historyStack
    usePlayerStore.getState().playNow(trackA, [trackC]);
    expect(usePlayerStore.getState().currentTrack).toEqual(trackA);
    expect(usePlayerStore.getState().queue).toEqual([trackA, trackC]);
    expect(usePlayerStore.getState().queueIndex).toBe(0);
    expect(usePlayerStore.getState().historyStack).toEqual([trackB]);

    // enqueue appends to the end without altering currentTrack
    usePlayerStore.getState().enqueue(trackB);
    expect(usePlayerStore.getState().queue).toEqual([trackA, trackC, trackB]);
    expect(usePlayerStore.getState().queueIndex).toBe(0);

    // playNext inserts at index 1 when queue is non-empty
    usePlayerStore.getState().playNow(trackA);
    expect(usePlayerStore.getState().queue).toEqual([trackA]);
    expect(usePlayerStore.getState().queueIndex).toBe(0);

    usePlayerStore.getState().enqueue(trackC);
    usePlayerStore.getState().playNext(trackB);
    expect(usePlayerStore.getState().queue).toEqual([trackA, trackB, trackC]);
    expect(usePlayerStore.getState().queueIndex).toBe(0);

    // reorderQueue locks index 0 (rejects moving from/to index 0)
    usePlayerStore.getState().reorderQueue(2, 0);
    expect(usePlayerStore.getState().queue).toEqual([trackA, trackB, trackC]);
    expect(usePlayerStore.getState().queueIndex).toBe(0);

    usePlayerStore.getState().reorderQueue(0, 1);
    expect(usePlayerStore.getState().queue).toEqual([trackA, trackB, trackC]);
    expect(usePlayerStore.getState().queueIndex).toBe(0);

    // reorderQueue allows reordering upcoming tracks (index >= 1)
    usePlayerStore.getState().reorderQueue(2, 1);
    expect(usePlayerStore.getState().queue).toEqual([trackA, trackC, trackB]);
    expect(usePlayerStore.getState().queueIndex).toBe(0);
    expect(usePlayerStore.getState().currentTrack).toEqual(trackA);

    // removeFromQueue on upcoming index keeps currentTrack at index 0
    usePlayerStore.getState().removeFromQueue(1);
    expect(usePlayerStore.getState().queue).toEqual([trackA, trackB]);
    expect(usePlayerStore.getState().queueIndex).toBe(0);
    expect(usePlayerStore.getState().currentTrack).toEqual(trackA);

    // removeFromQueue on index 0 promotes the next track to index 0
    usePlayerStore.getState().removeFromQueue(0);
    expect(usePlayerStore.getState().queue).toEqual([trackB]);
    expect(usePlayerStore.getState().queueIndex).toBe(0);
    expect(usePlayerStore.getState().currentTrack).toEqual(trackB);

    // clearUpcoming clears queue.slice(1) while preserving currentTrack playing
    usePlayerStore.getState().enqueue(trackA);
    usePlayerStore.getState().enqueue(trackC);
    expect(usePlayerStore.getState().queue).toEqual([trackB, trackA, trackC]);
    usePlayerStore.getState().clearUpcoming();
    expect(usePlayerStore.getState().queue).toEqual([trackB]);
    expect(usePlayerStore.getState().queueIndex).toBe(0);
    expect(usePlayerStore.getState().currentTrack).toEqual(trackB);
    expect(usePlayerStore.getState().isPlaying).toBe(true);

    // playTrack on a track already in upcoming promotes it without losing other unplayed tracks
    usePlayerStore.getState().enqueue(trackA);
    usePlayerStore.getState().enqueue(trackC);
    usePlayerStore.getState().playTrack(trackC);
    expect(usePlayerStore.getState().queue).toEqual([trackC, trackA]);
    expect(usePlayerStore.getState().queueIndex).toBe(0);
    expect(usePlayerStore.getState().currentTrack).toEqual(trackC);
    expect(usePlayerStore.getState().historyStack.at(-1)).toEqual(trackB);

    // clearQueue empties queue and stops playback
    usePlayerStore.getState().clearQueue();
    expect(usePlayerStore.getState().queue).toEqual([]);
    expect(usePlayerStore.getState().queueIndex).toBe(-1);
    expect(usePlayerStore.getState().currentTrack).toBeNull();
    expect(usePlayerStore.getState().historyStack).toEqual([]);
    expect(usePlayerStore.getState().isPlaying).toBe(false);
  });

  it("preserves unplayed tracks #4 and #5 when jumping #3 -> #6 and restores #3 on prevTrack", () => {
    const makeItem = (num: number): Track => ({
      ...trackA,
      id: `00000000-0000-4000-8000-00000000000${num}`,
      title: `Bài #${num}`,
    });
    const t3 = makeItem(3);
    const t4 = makeItem(4);
    const t5 = makeItem(5);
    const t6 = makeItem(6);
    const t7 = makeItem(7);

    usePlayerStore.getState().playNow(t3, [t3, t4, t5, t6, t7]);
    expect(usePlayerStore.getState().queue.map((t) => t.id)).toEqual([
      t3.id,
      t4.id,
      t5.id,
      t6.id,
      t7.id,
    ]);

    // Jump from #3 (index 0) directly to #6 (index 3)
    usePlayerStore.getState().playQueueIndex(3);
    let state = usePlayerStore.getState();
    expect(state.currentTrack?.id).toBe(t6.id);
    expect(state.queueIndex).toBe(0);
    expect(state.queue.map((t) => t.id)).toEqual([t6.id, t4.id, t5.id, t7.id]);
    expect(state.historyStack.map((t) => t.id)).toEqual([t3.id]);

    // Ignoring invalid indices and index 0 keeps historyStack intact
    usePlayerStore.getState().playQueueIndex(0);
    usePlayerStore.getState().playQueueIndex(-1);
    usePlayerStore.getState().playQueueIndex(99);
    state = usePlayerStore.getState();
    expect(state.currentTrack?.id).toBe(t6.id);
    expect(state.historyStack.map((t) => t.id)).toEqual([t3.id]);

    // prevTrack (> 3s) restarts #6 without popping historyStack
    usePlayerStore.getState().syncProgress(4, t6.durationSec);
    usePlayerStore.getState().prevTrack();
    state = usePlayerStore.getState();
    expect(state.currentTrack?.id).toBe(t6.id);
    expect(state.currentTime).toBe(0);
    expect(state.seekRequest?.time).toBe(0);
    expect(state.historyStack.map((t) => t.id)).toEqual([t3.id]);

    // prevTrack (<= 3s) pops #3 and moves #6 to top of Up Next (queue[1])
    usePlayerStore.getState().syncProgress(3, t6.durationSec);
    usePlayerStore.getState().prevTrack();
    state = usePlayerStore.getState();
    expect(state.currentTrack?.id).toBe(t3.id);
    expect(state.queueIndex).toBe(0);
    expect(state.queue.map((t) => t.id)).toEqual([t3.id, t6.id, t4.id, t5.id, t7.id]);
    expect(state.historyStack).toEqual([]);
  });

  it("advances and rewinds with Repeat Off, All, and One using Up Next pruning and historyStack", () => {
    usePlayerStore.getState().playNow(trackA, [trackA, trackB, trackC]);

    // Repeat Off: nextTrack removes trackA into historyStack
    expect(usePlayerStore.getState().repeatMode).toBe("off");
    usePlayerStore.getState().nextTrack();
    expect(usePlayerStore.getState().currentTrack).toEqual(trackB);
    expect(usePlayerStore.getState().queue).toEqual([trackB, trackC]);
    expect(usePlayerStore.getState().queueIndex).toBe(0);
    expect(usePlayerStore.getState().historyStack).toEqual([trackA]);

    // prevTrack restarts current track when currentTime > 3s
    usePlayerStore.getState().syncProgress(12, 254);
    usePlayerStore.getState().prevTrack();
    expect(usePlayerStore.getState().currentTrack).toEqual(trackB);
    expect(usePlayerStore.getState().currentTime).toBe(0);
    expect(usePlayerStore.getState().seekRequest?.time).toBe(0);
    expect(usePlayerStore.getState().historyStack).toEqual([trackA]);

    // prevTrack pops trackA and pushes trackB to queue[1] when currentTime <= 3s
    usePlayerStore.getState().syncProgress(2, 254);
    usePlayerStore.getState().prevTrack();
    expect(usePlayerStore.getState().currentTrack).toEqual(trackA);
    expect(usePlayerStore.getState().queue).toEqual([trackA, trackB, trackC]);
    expect(usePlayerStore.getState().queueIndex).toBe(0);
    expect(usePlayerStore.getState().historyStack).toEqual([]);

    // Advance to end of queue (trackC) and finish with Repeat Off -> stops playing
    usePlayerStore.getState().nextTrack();
    usePlayerStore.getState().nextTrack();
    expect(usePlayerStore.getState().queue).toEqual([trackC]);
    usePlayerStore.getState().handleTrackEnded();
    expect(usePlayerStore.getState().currentTrack).toEqual(trackC);
    expect(usePlayerStore.getState().isPlaying).toBe(false);

    // Cycle Repeat Off -> All on single-track queue -> seeks to 0 without duplicating
    usePlayerStore.getState().cycleRepeatMode();
    expect(usePlayerStore.getState().repeatMode).toBe("all");
    usePlayerStore.getState().syncProgress(50, 230);
    usePlayerStore.getState().handleTrackEnded();
    expect(usePlayerStore.getState().currentTrack).toEqual(trackC);
    expect(usePlayerStore.getState().queue).toEqual([trackC]);
    expect(usePlayerStore.getState().currentTime).toBe(0);
    expect(usePlayerStore.getState().seekRequest?.time).toBe(0);
    expect(usePlayerStore.getState().isPlaying).toBe(true);

    // Repeat All with multiple tracks cycles played track to tail of queue and records historyStack
    usePlayerStore.getState().playNow(trackA, [trackA, trackB, trackC]);
    usePlayerStore.getState().nextTrack();
    expect(usePlayerStore.getState().currentTrack).toEqual(trackB);
    expect(usePlayerStore.getState().queue).toEqual([trackB, trackC, trackA]);
    expect(usePlayerStore.getState().queueIndex).toBe(0);
    expect(usePlayerStore.getState().historyStack.at(-1)).toEqual(trackA);

    // Reset queue with empty historyStack -> prevTrack wraps last track to index 0 under Repeat All
    usePlayerStore.getState().reset();
    usePlayerStore.getState().cycleRepeatMode();
    usePlayerStore.getState().playNow(trackA, [trackA, trackB, trackC]);
    usePlayerStore.getState().prevTrack();
    expect(usePlayerStore.getState().currentTrack).toEqual(trackC);
    expect(usePlayerStore.getState().queue).toEqual([trackC, trackA, trackB]);
    expect(usePlayerStore.getState().queueIndex).toBe(0);

    // Cycle Repeat All -> One -> replays current track when ended, manual nextTrack still advances
    usePlayerStore.getState().cycleRepeatMode();
    expect(usePlayerStore.getState().repeatMode).toBe("one");
    usePlayerStore.getState().syncProgress(90, 230);
    usePlayerStore.getState().handleTrackEnded();
    expect(usePlayerStore.getState().currentTrack).toEqual(trackC);
    expect(usePlayerStore.getState().currentTime).toBe(0);
    expect(usePlayerStore.getState().seekRequest?.time).toBe(0);
    expect(usePlayerStore.getState().isPlaying).toBe(true);

    usePlayerStore.getState().nextTrack();
    expect(usePlayerStore.getState().currentTrack).toEqual(trackA);
    expect(usePlayerStore.getState().queue).toEqual([trackA, trackB]);
    expect(usePlayerStore.getState().historyStack).toEqual([trackC]);

    // Cycle Repeat One -> Off
    usePlayerStore.getState().cycleRepeatMode();
    expect(usePlayerStore.getState().repeatMode).toBe("off");
  });

  it("pulls from Up Next without losing unplayed tracks when Shuffle is enabled", () => {
    usePlayerStore.getState().playNow(trackA, [trackA, trackB, trackC]);
    usePlayerStore.getState().toggleShuffle();
    expect(usePlayerStore.getState().isShuffled).toBe(true);

    // With upcoming [trackB, trackC], Math.random() = 0.9 picks index 2 (trackC)
    vi.spyOn(Math, "random").mockReturnValue(0.9);
    usePlayerStore.getState().nextTrack();
    expect(usePlayerStore.getState().currentTrack).toEqual(trackC);
    expect(usePlayerStore.getState().queue).toEqual([trackC, trackB]);
    expect(usePlayerStore.getState().queueIndex).toBe(0);
    expect(usePlayerStore.getState().historyStack).toEqual([trackA]);
    expect(usePlayerStore.getState().isPlaying).toBe(true);

    // Shuffle + Repeat All appends played track to tail while keeping unplayed tracks intact
    usePlayerStore.getState().cycleRepeatMode();
    expect(usePlayerStore.getState().repeatMode).toBe("all");
    vi.spyOn(Math, "random").mockReturnValue(0);
    usePlayerStore.getState().nextTrack();
    expect(usePlayerStore.getState().currentTrack).toEqual(trackB);
    expect(usePlayerStore.getState().queue).toEqual([trackB, trackC]);
    expect(usePlayerStore.getState().historyStack).toEqual([trackA, trackC]);
  });

  it("caps historyStack at 50 entries and clears it on reset", () => {
    const tracks55 = Array.from({ length: 55 }, (_, idx) => ({
      ...trackA,
      id: `00000000-0000-4000-8000-${String(idx + 1).padStart(12, "0")}`,
      title: `Track ${idx + 1}`,
    }));

    usePlayerStore.getState().playNow(tracks55[0]!, tracks55);
    for (let i = 0; i < 54; i += 1) {
      usePlayerStore.getState().nextTrack();
    }

    const state = usePlayerStore.getState();
    expect(state.currentTrack?.id).toBe(tracks55[54]!.id);
    expect(state.historyStack).toHaveLength(50);
    expect(state.historyStack[0]?.id).toBe(tracks55[4]!.id);
    expect(state.historyStack[49]?.id).toBe(tracks55[53]!.id);

    usePlayerStore.getState().reset();
    expect(usePlayerStore.getState().historyStack).toEqual([]);
  });

  it("clamps volume, toggles mute, and manages queue/player sheet/now playing visibility", () => {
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

    // openNowPlaying automatically closes isQueueOpen
    usePlayerStore.getState().openNowPlaying();
    expect(usePlayerStore.getState().isNowPlayingOpen).toBe(true);
    expect(usePlayerStore.getState().isQueueOpen).toBe(false);

    usePlayerStore.getState().closeNowPlaying();
    expect(usePlayerStore.getState().isNowPlayingOpen).toBe(false);

    usePlayerStore.getState().setQueueOpen(true);
    usePlayerStore.getState().setNowPlayingOpen(true);
    expect(usePlayerStore.getState().isNowPlayingOpen).toBe(true);
    expect(usePlayerStore.getState().isQueueOpen).toBe(false);

    usePlayerStore.getState().reset();
    expect(usePlayerStore.getState().isNowPlayingOpen).toBe(false);

    usePlayerStore.getState().openPlayerSheet();
    expect(usePlayerStore.getState().isPlayerSheetOpen).toBe(true);
    usePlayerStore.getState().closePlayerSheet();
    expect(usePlayerStore.getState().isPlayerSheetOpen).toBe(false);
  });
});
