import type { RelatedTracksResponse, Track } from "@musound/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearHomeRecommendationsCache,
  loadHomeRecommendations,
} from "../lib/homeRecommendations";
import {
  AUTOPLAY_MAX_UPCOMING,
  AUTOPLAY_STORAGE_KEY,
  setPlayerAutoplayClient,
  usePlayerStore,
} from "./playerStore";
import { usePreferencesStore } from "./preferencesStore";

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

function makeUuid(index: number): string {
  return `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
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
const userTrack = makeTrack("55555555-5555-4555-8555-555555555555", "User Thêm");

describe("playerStore two-zone Queue & proactive Autoplay (max 8)", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    setPlayerAutoplayClient(null);
    clearHomeRecommendationsCache();
    usePlayerStore.getState().reset();
  });

  afterEach(() => {
    setPlayerAutoplayClient(null);
    clearHomeRecommendationsCache();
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

    usePlayerStore.getState().reset();
    expect(usePlayerStore.getState().autoplayEnabled).toBe(false);

    usePlayerStore.getState().setAutoplayEnabled(true);
    expect(usePlayerStore.getState().autoplayEnabled).toBe(true);
    expect(fake.data.get(AUTOPLAY_STORAGE_KEY)).toBe("true");
  });

  it("proactively tops up upcoming queue to 8 when <= 3 and stays idle for a 30-track playlist", async () => {
    const suggestions = Array.from({ length: 8 }, (_, idx) =>
      makeTrack(makeUuid(200 + idx), `Auto ${idx + 1}`)
    );
    const fetchRecommendations = vi.fn(
      async (seeds: string[], options?: { exclude?: string[]; limit?: number }): Promise<RelatedTracksResponse> => ({
        seedTrackId: seeds[0]!,
        source: "youtube_radio",
        tracks: suggestions.slice(0, options?.limit ?? 8),
        reasonSeedByTrackId: Object.fromEntries(
          suggestions.slice(0, options?.limit ?? 8).map((t) => [t.id, seeds[0]!])
        ),
      })
    );
    setPlayerAutoplayClient({ fetchRecommendations });

    // Playing a 30-track playlist (29 upcoming) must NOT trigger Autoplay
    const playlist = Array.from({ length: 30 }, (_, idx) =>
      makeTrack(makeUuid(idx + 1), `Playlist ${idx + 1}`)
    );
    usePlayerStore.getState().playNow(playlist[0]!, playlist);
    await flushMicrotasks();
    expect(fetchRecommendations).not.toHaveBeenCalled();

    // Advance until 4 tracks left (1 current + 3 upcoming) -> top up by 5 to reach 8 upcoming
    for (let i = 0; i < 26; i += 1) {
      usePlayerStore.getState().nextTrack();
    }
    expect(usePlayerStore.getState().queue).toHaveLength(4);
    expect(fetchRecommendations).toHaveBeenCalledTimes(1);
    expect(fetchRecommendations.mock.calls[0]?.[1]?.limit).toBe(5);

    await flushMicrotasks();
    const state = usePlayerStore.getState();
    expect(state.queue).toHaveLength(1 + AUTOPLAY_MAX_UPCOMING);
    expect(state.suggestedTrackIds).toHaveLength(5);
    expect(state.suggestionReasons[suggestions[0]!.id]).toBe(playlist[26]!.title);
  });

  it("keeps enqueue before auto-zone tracks and promotes dragged auto tracks", async () => {
    const fetchRecommendations = vi.fn(
      async (seeds: string[]): Promise<RelatedTracksResponse> => ({
        seedTrackId: seeds[0]!,
        source: "youtube_radio",
        tracks: [trackC, trackD],
      })
    );
    setPlayerAutoplayClient({ fetchRecommendations });

    usePlayerStore.getState().playNow(trackA, [trackA, trackB]);
    await flushMicrotasks();

    // Queue is [A, B(user), C(auto), D(auto)]
    expect(usePlayerStore.getState().queue.map((t) => t.id)).toEqual([
      trackA.id,
      trackB.id,
      trackC.id,
      trackD.id,
    ]);
    expect(usePlayerStore.getState().suggestedTrackIds).toEqual([trackC.id, trackD.id]);

    // enqueue inserts right before auto zone -> [A, B, userTrack, C, D]
    usePlayerStore.getState().enqueue(userTrack);
    expect(usePlayerStore.getState().queue.map((t) => t.id)).toEqual([
      trackA.id,
      trackB.id,
      userTrack.id,
      trackC.id,
      trackD.id,
    ]);

    // Dragging trackD (index 4) above userTrack (index 2) promotes it to user zone
    usePlayerStore.getState().reorderQueue(4, 1);
    expect(usePlayerStore.getState().suggestedTrackIds).not.toContain(trackD.id);
    expect(usePlayerStore.getState().suggestedTrackIds).toEqual([trackC.id]);
  });

  it("refreshAutoplay strips auto-zone tracks while keeping user upcoming and fetches fresh suggestions", async () => {
    const fetchRecommendations = vi
      .fn<() => Promise<RelatedTracksResponse>>()
      .mockResolvedValueOnce({
        seedTrackId: trackA.id,
        source: "youtube_radio",
        tracks: [trackC],
      })
      .mockResolvedValueOnce({
        seedTrackId: trackA.id,
        source: "youtube_radio",
        tracks: [trackD],
      });
    setPlayerAutoplayClient({ fetchRecommendations });

    usePlayerStore.getState().playNow(trackA, [trackA, trackB]);
    await flushMicrotasks();
    expect(usePlayerStore.getState().queue.map((t) => t.id)).toEqual([trackA.id, trackB.id, trackC.id]);

    usePlayerStore.getState().refreshAutoplay();
    await flushMicrotasks();

    expect(fetchRecommendations).toHaveBeenCalledTimes(2);
    expect(usePlayerStore.getState().queue.map((t) => t.id)).toEqual([trackA.id, trackB.id, trackD.id]);
    expect(usePlayerStore.getState().suggestedTrackIds).toEqual([trackD.id]);
  });

  it("does not trigger Autoplay when disabled, repeating, or playing a local track", async () => {
    const fetchRecommendations = vi.fn(
      async (): Promise<RelatedTracksResponse> => ({
        seedTrackId: trackA.id,
        source: "youtube_radio",
        tracks: [trackC],
      })
    );
    setPlayerAutoplayClient({ fetchRecommendations });

    // Disabled
    usePlayerStore.getState().setAutoplayEnabled(false);
    usePlayerStore.getState().playNow(trackA, [trackA]);
    usePlayerStore.getState().handleTrackEnded();
    expect(fetchRecommendations).not.toHaveBeenCalled();

    // Repeat All (switch repeat before enabling autoplay while trackA is active)
    usePlayerStore.getState().cycleRepeatMode();
    expect(usePlayerStore.getState().repeatMode).toBe("all");
    usePlayerStore.getState().setAutoplayEnabled(true);
    usePlayerStore.getState().playNow(trackA, [trackA]);
    usePlayerStore.getState().handleTrackEnded();
    expect(fetchRecommendations).not.toHaveBeenCalled();

    // Repeat One
    usePlayerStore.getState().cycleRepeatMode();
    expect(usePlayerStore.getState().repeatMode).toBe("one");
    usePlayerStore.getState().playNow(trackA, [trackA]);
    expect(fetchRecommendations).not.toHaveBeenCalled();

    // Local track with repeat off
    usePlayerStore.getState().cycleRepeatMode();
    const localTrack = {
      ...makeTrack("local-abc123", "Local Song"),
      sourceType: "local" as const,
      sourceId: null,
      localPath: "C:\\Music\\song.mp3",
      folderPath: "C:\\Music",
      coverPath: null,
    };
    usePlayerStore.getState().playNow(localTrack, [localTrack]);
    expect(fetchRecommendations).not.toHaveBeenCalled();
  });

  it("handles advanceWhenReady when track ends while Autoplay request is in flight and ignores stale responses", async () => {
    const deferred = new Deferred<RelatedTracksResponse>();
    const fetchRelatedTracks = vi.fn(() => deferred.promise);
    setPlayerAutoplayClient({ fetchRelatedTracks });

    usePlayerStore.getState().playNow(trackA, [trackA]);
    expect(usePlayerStore.getState().isFetchingAutoplay).toBe(true);

    // Track ends before proactive fetch resolves
    usePlayerStore.getState().handleTrackEnded();
    expect(usePlayerStore.getState().isPlaying).toBe(false);

    deferred.resolve({
      seedTrackId: trackA.id,
      source: "youtube_radio",
      tracks: [trackA, trackC, trackD],
    });
    await flushMicrotasks();

    const state = usePlayerStore.getState();
    expect(state.isFetchingAutoplay).toBe(false);
    expect(state.currentTrack?.id).toBe(trackC.id);
    expect(state.queue.map((t) => t.id)).toEqual([trackC.id, trackD.id]);
    expect(state.historyStack.map((t) => t.id)).toEqual([trackA.id]);
    expect(state.isPlaying).toBe(true);

    // Cancel stale request when switching track
    const deferred2 = new Deferred<RelatedTracksResponse>();
    fetchRelatedTracks.mockReturnValueOnce(deferred2.promise);
    usePlayerStore.getState().playTrack(trackB);
    usePlayerStore.getState().setAutoplayEnabled(false);
    deferred2.resolve({
      seedTrackId: trackB.id,
      source: "youtube_radio",
      tracks: [trackD],
    });
    await flushMicrotasks();
    expect(usePlayerStore.getState().queue.map((t) => t.id)).toEqual([trackB.id]);
  });

  it("excludes recently played non-local tracks (bounded to 50) and preserves exclusion after clearQueue", async () => {
    const deferred = new Deferred<RelatedTracksResponse>();
    const fetchRelatedTracks = vi.fn(() => deferred.promise);
    setPlayerAutoplayClient({ fetchRelatedTracks });

    usePlayerStore.getState().setAutoplayEnabled(false);
    usePlayerStore.getState().playTrack(trackA);
    usePlayerStore.getState().clearQueue();
    expect(usePlayerStore.getState().historyStack).toEqual([]);
    expect(usePlayerStore.getState().recentlyPlayedTrackIds).toContain(trackA.id);

    usePlayerStore.getState().setAutoplayEnabled(true);
    usePlayerStore.getState().playNow(trackB, [trackB]);
    expect(fetchRelatedTracks).toHaveBeenCalledWith(trackB.id, {
      exclude: [trackB.id, trackA.id],
      limit: AUTOPLAY_MAX_UPCOMING,
    });

    deferred.resolve({
      seedTrackId: trackB.id,
      source: "youtube_radio",
      tracks: [trackA, trackC],
    });
    await flushMicrotasks();

    expect(usePlayerStore.getState().queue.map((t) => t.id)).toEqual([trackB.id, trackC.id]);
  });

  it("reads discoveryMode from preferencesStore, supports startRadio/clearRadioSeed, ignores local tracks, and clears on context change", async () => {
    usePreferencesStore.getState().reset();
    usePreferencesStore.setState({ discoveryMode: "familiar" });

    const fetchRecommendations = vi.fn(
      async (
        seeds: string[],
        options?: { exclude?: string[]; limit?: number; mode?: string; radio?: boolean }
      ): Promise<RelatedTracksResponse> => ({
        seedTrackId: seeds[0]!,
        source: "youtube_radio",
        mode: (options?.mode as "discover" | "balanced" | "familiar") ?? "balanced",
        tracks: [trackC, trackD],
        reasonSeedByTrackId: { [trackC.id]: seeds[0]!, [trackD.id]: seeds[0]! },
        reasonByTrackId: {
          [trackC.id]: {
            kind: options?.radio ? "radio" : "similar_artist",
            label: options?.radio ? `Radio theo ${trackA.title}` : "Nghệ sĩ tương tự · Nghệ sĩ X",
            seedTrackId: seeds[0]!,
          },
        },
      })
    );
    setPlayerAutoplayClient({ fetchRecommendations });

    usePlayerStore.getState().playNow(trackA, [trackA]);
    await flushMicrotasks();

    expect(fetchRecommendations.mock.calls[0]?.[1]?.mode).toBe("familiar");
    expect(usePlayerStore.getState().suggestionReasonLabels[trackC.id]).toBe(
      "Nghệ sĩ tương tự · Nghệ sĩ X"
    );

    // startRadio ignores local tracks
    const localTrack = {
      ...makeTrack("local-radio-1", "Local Song"),
      sourceType: "local" as const,
      sourceId: null,
      localPath: "C:\\Music\\song.mp3",
      folderPath: "C:\\Music",
      coverPath: null,
    };
    usePlayerStore.getState().startRadio(localTrack);
    expect(usePlayerStore.getState().radioSeedTrack).toBeNull();

    // startRadio locks single seed + discover + radio: true
    usePlayerStore.getState().setAutoplayEnabled(false);
    usePlayerStore.getState().startRadio(trackB);
    await flushMicrotasks();

    expect(usePlayerStore.getState().radioSeedTrack?.id).toBe(trackB.id);
    expect(usePlayerStore.getState().autoplayEnabled).toBe(true);
    expect(usePlayerStore.getState().currentTrack?.id).toBe(trackB.id);
    const radioCall = fetchRecommendations.mock.calls[1];
    expect(radioCall?.[0]).toEqual([trackB.id]);
    expect(radioCall?.[1]?.mode).toBe("discover");
    expect(radioCall?.[1]?.radio).toBe(true);
    expect(usePlayerStore.getState().suggestionReasonLabels[trackC.id]).toBe(
      `Radio theo ${trackA.title}`
    );

    // clearRadioSeed exits lock and refreshes
    usePlayerStore.getState().clearRadioSeed();
    await flushMicrotasks();
    expect(usePlayerStore.getState().radioSeedTrack).toBeNull();
    expect(fetchRecommendations.mock.calls[2]?.[1]?.radio).toBeUndefined();

    // playNow clears active radio seed
    usePlayerStore.getState().startRadio(trackB);
    await flushMicrotasks();
    expect(usePlayerStore.getState().radioSeedTrack?.id).toBe(trackB.id);
    usePlayerStore.getState().playNow(trackA, [trackA]);
    expect(usePlayerStore.getState().radioSeedTrack).toBeNull();
  });

  it("accumulates refreshed auto-zone track IDs in exclude across consecutive refreshes", async () => {
    const trackE = makeTrack(makeUuid(101), "Gợi ý E");
    const fetchRecommendations = vi
      .fn<
        (
          seeds: string[],
          options?: { exclude?: string[]; limit?: number }
        ) => Promise<RelatedTracksResponse>
      >()
      .mockResolvedValueOnce({
        seedTrackId: trackA.id,
        source: "youtube_radio",
        tracks: [trackC],
      })
      .mockResolvedValueOnce({
        seedTrackId: trackA.id,
        source: "youtube_radio",
        tracks: [trackD],
      })
      .mockResolvedValueOnce({
        seedTrackId: trackA.id,
        source: "youtube_radio",
        tracks: [trackE],
      });
    setPlayerAutoplayClient({ fetchRecommendations });

    usePlayerStore.getState().playNow(trackA, [trackA]);
    await flushMicrotasks();

    usePlayerStore.getState().refreshAutoplay();
    await flushMicrotasks();
    expect(fetchRecommendations.mock.calls[1]?.[1]?.exclude).toContain(trackC.id);

    usePlayerStore.getState().refreshAutoplay();
    await flushMicrotasks();
    const thirdExclude = fetchRecommendations.mock.calls[2]?.[1]?.exclude ?? [];
    expect(thirdExclude).toContain(trackC.id);
    expect(thirdExclude).toContain(trackD.id);
    expect(usePlayerStore.getState().queue.map((t) => t.id)).toEqual([trackA.id, trackE.id]);
  });

  it("excludes Home-cached recommendation track IDs when Autoplay fetches", async () => {
    const homeRec = makeTrack(makeUuid(201), "Gợi ý Trang chủ");
    const freshRec = makeTrack(makeUuid(202), "Gợi ý Mới");
    await loadHomeRecommendations([trackA.id], async () => ({
      seedTrackId: trackA.id,
      source: "youtube_radio",
      tracks: [homeRec],
    }));

    const fetchRecommendations = vi.fn(
      async (
        _seeds: string[],
        _options?: { exclude?: string[]; limit?: number }
      ): Promise<RelatedTracksResponse> => ({
        seedTrackId: trackA.id,
        source: "youtube_radio",
        tracks: [freshRec],
      })
    );
    setPlayerAutoplayClient({ fetchRecommendations });

    usePlayerStore.getState().playNow(trackA, [trackA]);
    await flushMicrotasks();

    expect(fetchRecommendations.mock.calls[0]?.[1]?.exclude).toContain(homeRec.id);
    expect(usePlayerStore.getState().queue.map((t) => t.id)).toEqual([trackA.id, freshRec.id]);
  });

  it("clears accumulated refresh exclusions and retries once when refresh returns empty", async () => {
    const homeRec = makeTrack(makeUuid(301), "Gợi ý Trang chủ");
    await loadHomeRecommendations([trackA.id], async () => ({
      seedTrackId: trackA.id,
      source: "youtube_radio",
      tracks: [homeRec],
    }));

    const fetchRecommendations = vi
      .fn<
        (
          seeds: string[],
          options?: { exclude?: string[]; limit?: number }
        ) => Promise<RelatedTracksResponse>
      >()
      .mockResolvedValueOnce({
        seedTrackId: trackA.id,
        source: "youtube_radio",
        tracks: [trackC],
      })
      .mockResolvedValueOnce({
        seedTrackId: trackA.id,
        source: "youtube_radio",
        tracks: [],
      })
      .mockResolvedValueOnce({
        seedTrackId: trackA.id,
        source: "youtube_radio",
        tracks: [trackD],
      });
    setPlayerAutoplayClient({ fetchRecommendations });

    usePlayerStore.getState().playNow(trackA, [trackA]);
    await flushMicrotasks();

    usePlayerStore.getState().refreshAutoplay();
    await flushMicrotasks();

    expect(fetchRecommendations).toHaveBeenCalledTimes(3);
    expect(fetchRecommendations.mock.calls[1]?.[1]?.exclude).toContain(trackC.id);
    expect(fetchRecommendations.mock.calls[1]?.[1]?.exclude).toContain(homeRec.id);
    expect(fetchRecommendations.mock.calls[2]?.[1]?.exclude).not.toContain(trackC.id);
    expect(fetchRecommendations.mock.calls[2]?.[1]?.exclude).not.toContain(homeRec.id);
    expect(usePlayerStore.getState().queue.map((t) => t.id)).toEqual([trackA.id, trackD.id]);
  });
});
