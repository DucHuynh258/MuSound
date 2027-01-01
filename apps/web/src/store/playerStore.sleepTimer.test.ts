import type { Track } from "@musound/shared";
import { beforeEach, describe, expect, it } from "vitest";
import { usePlayerStore } from "./playerStore";
import { useSleepTimerStore } from "./sleepTimerStore";
import { useToastStore } from "./toastStore";

const trackA: Track = {
  id: "11111111-1111-4111-8111-111111111111",
  sourceType: "upload",
  sourceId: null,
  title: "Track A",
  artist: "Artist A",
  durationSec: 200,
  thumbnailUrl: null,
  cacheStatus: "cached",
  isCached: true,
  mimeType: "audio/mpeg",
  fileSizeBytes: 1_000_000,
  createdAt: "2026-12-18T00:00:00.000Z",
};

const trackB: Track = {
  id: "22222222-2222-4222-8222-222222222222",
  sourceType: "upload",
  sourceId: null,
  title: "Track B",
  artist: "Artist B",
  durationSec: 210,
  thumbnailUrl: null,
  cacheStatus: "cached",
  isCached: true,
  mimeType: "audio/mpeg",
  fileSizeBytes: 1_000_000,
  createdAt: "2026-12-18T00:01:00.000Z",
};

describe("playerStore sleep timer integration", () => {
  beforeEach(() => {
    usePlayerStore.getState().reset();
    useToastStore.getState().reset();
  });

  it("pauses on handleTrackEnded when end_of_track is active, overriding repeat and queue", () => {
    usePlayerStore.getState().playNow(trackA, [trackA, trackB]);
    usePlayerStore.getState().cycleRepeatMode(); // all
    usePlayerStore.getState().cycleRepeatMode(); // one
    expect(usePlayerStore.getState().repeatMode).toBe("one");

    useSleepTimerStore.getState().setEndOfTrack();
    usePlayerStore.getState().handleTrackEnded();

    const state = usePlayerStore.getState();
    expect(state.isPlaying).toBe(false);
    expect(state.currentTrack?.id).toBe(trackA.id);
    expect(useSleepTimerStore.getState().mode).toBe("off");
    expect(useToastStore.getState().toast?.message).toBe(
      "Đã hết bài hiện tại · Đã tạm dừng nhạc"
    );
  });

  it("resets sleep timer when playerStore resets", () => {
    useSleepTimerStore.getState().setCountdownMinutes(15, 0);
    useSleepTimerStore.getState().setOpen(true);

    usePlayerStore.getState().reset();

    expect(useSleepTimerStore.getState().mode).toBe("off");
    expect(useSleepTimerStore.getState().isOpen).toBe(false);
  });
});
