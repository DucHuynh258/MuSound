import type { Track } from "@musound/shared";
import { beforeEach, describe, expect, it } from "vitest";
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

describe("playerStore", () => {
  beforeEach(() => {
    usePlayerStore.getState().reset();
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
});
