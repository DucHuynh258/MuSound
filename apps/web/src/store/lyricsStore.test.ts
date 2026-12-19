import type { Track, TrackLyrics } from "@musound/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLyricsApiClient, useLyricsStore } from "./lyricsStore";
import { usePlayerStore } from "./playerStore";

const TRACK_A: Track = {
  id: "11111111-1111-4111-8111-111111111111",
  sourceType: "youtube",
  sourceId: "yt-lyrics-a",
  title: "Nơi Này Có Anh",
  artist: "Sơn Tùng M-TP",
  durationSec: 278,
  thumbnailUrl: null,
  cacheStatus: "none",
  isCached: false,
  createdAt: "2026-12-19T00:00:00.000Z",
};

const TRACK_B: Track = {
  ...TRACK_A,
  id: "22222222-2222-4222-8222-222222222222",
  sourceId: "yt-lyrics-b",
  title: "Nàng Thơ",
};

const SYNCED_LYRICS_A: TrackLyrics = {
  trackId: TRACK_A.id,
  status: "synced",
  syncedLyrics: "[00:05.00]Mở đầu\n[00:12.50]Câu hai\n[00:25.00]Điệp khúc",
  plainLyrics: "Mở đầu\nCâu hai\nĐiệp khúc",
  lines: [
    { timeSec: 5, text: "Mở đầu" },
    { timeSec: 12.5, text: "Câu hai" },
    { timeSec: 25, text: "Điệp khúc" },
  ],
  source: "lrclib",
  fetchedAt: "2026-12-19T00:00:00.000Z",
};

describe("lyricsStore seam", () => {
  beforeEach(() => {
    usePlayerStore.getState().reset();
    useLyricsStore.getState().reset();
    setLyricsApiClient(null);
  });

  afterEach(() => {
    usePlayerStore.getState().reset();
    useLyricsStore.getState().reset();
    setLyricsApiClient(null);
    vi.restoreAllMocks();
  });

  it("loads synced lyrics, syncs activeLineIndex with playback time, and seeks player on click-to-seek", async () => {
    const fetchTrackLyrics = vi.fn(async () => SYNCED_LYRICS_A);
    setLyricsApiClient({ fetchTrackLyrics });

    usePlayerStore.getState().playTrack(TRACK_A);
    await useLyricsStore.getState().loadLyrics(TRACK_A.id);

    expect(fetchTrackLyrics).toHaveBeenCalledTimes(1);
    expect(useLyricsStore.getState().lyrics?.status).toBe("synced");
    expect(useLyricsStore.getState().activeLineIndex).toBe(-1);

    useLyricsStore.getState().syncTime(13);
    expect(useLyricsStore.getState().activeLineIndex).toBe(1);

    useLyricsStore.getState().seekToLine(2);
    expect(useLyricsStore.getState().activeLineIndex).toBe(2);
    expect(usePlayerStore.getState().currentTime).toBe(25);
    expect(usePlayerStore.getState().seekRequest).toEqual({ time: 25, seq: 1 });
  });

  it("never interrupts active playback on lookup error and ignores stale responses after track switch", async () => {
    let resolveFirst!: (val: TrackLyrics) => void;
    const fetchTrackLyrics = vi.fn((trackId: string) => {
      if (trackId === TRACK_A.id) {
        return new Promise<TrackLyrics>((resolve) => {
          resolveFirst = resolve;
        });
      }
      return Promise.reject(new Error("LRCLIB unavailable"));
    });
    setLyricsApiClient({ fetchTrackLyrics });

    usePlayerStore.getState().playTrack(TRACK_A);
    const firstPromise = useLyricsStore.getState().loadLyrics(TRACK_A.id);

    usePlayerStore.getState().playTrack(TRACK_B);
    await useLyricsStore.getState().loadLyrics(TRACK_B.id);

    expect(useLyricsStore.getState().trackId).toBe(TRACK_B.id);
    expect(useLyricsStore.getState().error).toBe("LRCLIB unavailable");
    expect(usePlayerStore.getState().isPlaying).toBe(true);
    expect(usePlayerStore.getState().playbackError).toBeNull();

    // Resolving the stale request for TRACK_A must not overwrite TRACK_B state
    resolveFirst(SYNCED_LYRICS_A);
    await firstPromise;
    expect(useLyricsStore.getState().trackId).toBe(TRACK_B.id);
    expect(useLyricsStore.getState().lyrics).toBeNull();
  });

  it("passes refresh=true on forced reload and supports manual lyrics search and selection", async () => {
    const fetchTrackLyrics = vi.fn(async () => ({
      ...SYNCED_LYRICS_A,
      status: "not_found" as const,
      syncedLyrics: null,
      plainLyrics: null,
      lines: [],
    }));
    const searchTrackLyrics = vi.fn(async () => [
      {
        id: 42,
        trackName: "thế giới của anh",
        artistName: "Dangrangto",
        albumName: null,
        durationSec: 264,
        status: "synced" as const,
        syncedLyrics: "[00:05.00]Mở đầu\n[00:12.50]Câu hai",
        plainLyrics: "Mở đầu\nCâu hai",
      },
    ]);
    const selectTrackLyrics = vi.fn(async () => SYNCED_LYRICS_A);
    setLyricsApiClient({ fetchTrackLyrics, searchTrackLyrics, selectTrackLyrics });

    usePlayerStore.getState().playTrack(TRACK_A);
    usePlayerStore.getState().syncProgress(13, 278);

    await useLyricsStore.getState().loadLyrics(TRACK_A.id, { force: true });
    expect(fetchTrackLyrics).toHaveBeenCalledWith(TRACK_A.id, { refresh: true });
    expect(useLyricsStore.getState().lyrics?.status).toBe("not_found");

    await useLyricsStore.getState().searchManualLyrics(TRACK_A.id, "thế giới của anh");
    expect(searchTrackLyrics).toHaveBeenCalledWith(TRACK_A.id, "thế giới của anh");
    expect(useLyricsStore.getState().searchResults).toHaveLength(1);

    await useLyricsStore
      .getState()
      .applyManualLyrics(TRACK_A.id, useLyricsStore.getState().searchResults[0]!);
    expect(selectTrackLyrics).toHaveBeenCalledWith(TRACK_A.id, {
      status: "synced",
      syncedLyrics: "[00:05.00]Mở đầu\n[00:12.50]Câu hai",
      plainLyrics: "Mở đầu\nCâu hai",
    });
    expect(useLyricsStore.getState().lyrics?.status).toBe("synced");
    expect(useLyricsStore.getState().activeLineIndex).toBe(1);
    expect(useLyricsStore.getState().searchResults).toEqual([]);
  });
});
