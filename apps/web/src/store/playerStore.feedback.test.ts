import type { RelatedTracksResponse, Track } from "@musound/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  setPlayerAutoplayClient,
  setPlayerFeedbackClient,
  setPlayerPrefetchClient,
  usePlayerStore,
} from "./playerStore";

function makeTrack(id: string, title: string, overrides: Partial<Track> = {}): Track {
  return {
    id,
    sourceType: "youtube",
    sourceId: `yt-${id.slice(0, 8)}`,
    title,
    artist: "Nghệ sĩ",
    durationSec: 200,
    thumbnailUrl: null,
    cacheStatus: "none",
    isCached: false,
    mimeType: null,
    fileSizeBytes: null,
    createdAt: "2026-12-21T00:00:00.000Z",
    ...overrides,
  };
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

const trackA = makeTrack("11111111-1111-4111-8111-111111111111", "Bài A");
const trackB = makeTrack("22222222-2222-4222-8222-222222222222", "Bài B");
const sug1 = makeTrack("33333333-3333-4333-8333-333333333333", "Gợi ý 1");
const sug2 = makeTrack("44444444-4444-4444-8444-444444444444", "Gợi ý 2");

describe("playerStore feedback signals and stream prefetch", () => {
  beforeEach(() => {
    setPlayerAutoplayClient(null);
    setPlayerFeedbackClient(null);
    setPlayerPrefetchClient(null);
    usePlayerStore.getState().reset();
  });

  afterEach(() => {
    setPlayerAutoplayClient(null);
    setPlayerFeedbackClient(null);
    setPlayerPrefetchClient(null);
    vi.restoreAllMocks();
  });

  it("never fires skip feedback for user-chosen tracks, only for suggested tracks skipped < 30s and < 40%", async () => {
    const recordTrackFeedback = vi.fn(async () => ({}));
    setPlayerFeedbackClient({ recordTrackFeedback });
    setPlayerAutoplayClient({
      fetchRecommendations: vi.fn(
        async (): Promise<RelatedTracksResponse> => ({
          seedTrackId: trackA.id,
          source: "youtube_radio",
          tracks: [],
        })
      ),
    });

    // User playlist track skipped after 5s -> NO feedback
    usePlayerStore.getState().playNow(trackA, [trackA, trackB]);
    usePlayerStore.getState().syncProgress(5, 200);
    usePlayerStore.getState().nextTrack();
    expect(recordTrackFeedback).not.toHaveBeenCalled();

    // Suggestion track skipped after 5s -> suggestion_skipped
    usePlayerStore.getState().playNow(sug1, [sug1, sug2], { origin: "suggestion" });
    usePlayerStore.getState().syncProgress(4, 200);
    usePlayerStore.getState().syncProgress(8, 200);
    usePlayerStore.getState().nextTrack();
    expect(recordTrackFeedback).toHaveBeenCalledWith(sug1.id, "suggestion_skipped");
  });

  it("fires suggestion_completed when >= 80% listened and records completedSeedIds", () => {
    const recordTrackFeedback = vi.fn(async () => ({}));
    setPlayerFeedbackClient({ recordTrackFeedback });
    usePlayerStore.getState().setAutoplayEnabled(false);

    usePlayerStore.getState().playNow(sug1, [sug1, sug2], { origin: "suggestion" });
    for (let t = 4; t <= 164; t += 4) {
      usePlayerStore.getState().syncProgress(t, 200);
    }
    usePlayerStore.getState().nextTrack();

    expect(recordTrackFeedback).toHaveBeenCalledWith(sug1.id, "suggestion_completed");
    expect(usePlayerStore.getState().completedSeedIds).toContain(sug1.id);
  });

  it("removes suggested track with undo restoring exact slot and sending undo_removed", () => {
    const recordTrackFeedback = vi.fn(async () => ({}));
    setPlayerFeedbackClient({ recordTrackFeedback });
    usePlayerStore.getState().setAutoplayEnabled(false);

    usePlayerStore.getState().playNow(sug1, [sug1, sug2], {
      origin: "suggestion",
      reasonTitle: "Bài A",
    });

    const removed = usePlayerStore.getState().removeFromQueue(1);
    expect(removed?.wasSuggested).toBe(true);
    expect(usePlayerStore.getState().queue.map((t) => t.id)).toEqual([sug1.id]);
    expect(recordTrackFeedback).toHaveBeenCalledWith(sug2.id, "suggestion_removed");

    removed?.undo();
    expect(usePlayerStore.getState().queue.map((t) => t.id)).toEqual([sug1.id, sug2.id]);
    expect(usePlayerStore.getState().suggestedTrackIds).toContain(sug2.id);
    expect(recordTrackFeedback).toHaveBeenCalledWith(sug2.id, "undo_removed");
  });

  it("handles markNotInterested with undo restoring queue and sending undo_not_interested", () => {
    const recordTrackFeedback = vi.fn(async () => ({}));
    setPlayerFeedbackClient({ recordTrackFeedback });
    usePlayerStore.getState().setAutoplayEnabled(false);

    usePlayerStore.getState().playNow(sug1, [sug1, sug2], {
      origin: "suggestion",
      reasonTitle: "Bài A",
    });

    const result = usePlayerStore.getState().markNotInterested(sug2.id);
    expect(usePlayerStore.getState().queue.map((t) => t.id)).toEqual([sug1.id]);
    expect(recordTrackFeedback).toHaveBeenCalledWith(sug2.id, "not_interested");

    result.undo();
    expect(usePlayerStore.getState().queue.map((t) => t.id)).toEqual([sug1.id, sug2.id]);
    expect(recordTrackFeedback).toHaveBeenCalledWith(sug2.id, "undo_not_interested");
  });

  it("prefetches next uncached YouTube track once when <= 20s remaining", async () => {
    const prefetchTrackStream = vi.fn(async () => ({ warmed: true }));
    setPlayerPrefetchClient({ prefetchTrackStream });
    usePlayerStore.getState().setAutoplayEnabled(false);

    usePlayerStore.getState().playNow(trackA, [trackA, trackB]);
    usePlayerStore.getState().syncProgress(170, 200);
    expect(prefetchTrackStream).not.toHaveBeenCalled();

    usePlayerStore.getState().syncProgress(180, 200);
    usePlayerStore.getState().syncProgress(185, 200);
    await flushMicrotasks();

    expect(prefetchTrackStream).toHaveBeenCalledTimes(1);
    expect(prefetchTrackStream).toHaveBeenCalledWith(trackB.id);
  });
});
