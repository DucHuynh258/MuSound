import type { Track } from "@musound/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LocalTrack } from "../lib/localLibrary";
import { resolveAudioErrorFallback } from "../lib/playbackFallback";
import {
  setPlayerAutoplayClient,
  setPlayerCacheClient,
  usePlayerStore,
} from "./playerStore";

const serverTrack: Track = {
  id: "11111111-1111-4111-8111-111111111111",
  sourceType: "upload",
  sourceId: null,
  title: "Server Upload",
  artist: "Artist A",
  durationSec: 200,
  thumbnailUrl: null,
  cacheStatus: "cached",
  isCached: true,
  mimeType: "audio/mpeg",
  fileSizeBytes: 3_000_000,
  createdAt: "2026-12-19T00:00:00.000Z",
};

const localTrack: LocalTrack = {
  id: "local-0123456789abcdef",
  sourceType: "local",
  sourceId: null,
  localPath: "C:\\Music\\Offline\\song.mp3",
  folderPath: "C:\\Music\\Offline",
  coverPath: null,
  title: "Bài Hát Trên Máy",
  artist: "Nghệ Sĩ Cục Bộ",
  durationSec: 180,
  thumbnailUrl: null,
  cacheStatus: "none",
  isCached: false,
  mimeType: "audio/mpeg",
  fileSizeBytes: 4_500_000,
  createdAt: "2026-12-19T00:01:00.000Z",
};

describe("playerStore local track support", () => {
  beforeEach(() => {
    setPlayerCacheClient(null);
    setPlayerAutoplayClient(null);
    usePlayerStore.getState().reset();
  });

  afterEach(() => {
    setPlayerCacheClient(null);
    setPlayerAutoplayClient(null);
    vi.restoreAllMocks();
  });

  it("queues and plays local tracks together with server tracks", () => {
    usePlayerStore.getState().playNow(localTrack, [localTrack, serverTrack]);
    expect(usePlayerStore.getState().currentTrack).toEqual(localTrack);
    expect(usePlayerStore.getState().queue).toEqual([localTrack, serverTrack]);
    expect(usePlayerStore.getState().queueIndex).toBe(0);
    expect(usePlayerStore.getState().historyStack).toEqual([]);
    expect(usePlayerStore.getState().isPlaying).toBe(true);

    usePlayerStore.getState().nextTrack();
    expect(usePlayerStore.getState().currentTrack).toEqual(serverTrack);
    expect(usePlayerStore.getState().queue).toEqual([serverTrack]);
    expect(usePlayerStore.getState().queueIndex).toBe(0);
    expect(usePlayerStore.getState().historyStack).toEqual([localTrack]);

    usePlayerStore.getState().prevTrack();
    expect(usePlayerStore.getState().currentTrack).toEqual(localTrack);
    expect(usePlayerStore.getState().queue).toEqual([localTrack, serverTrack]);
    expect(usePlayerStore.getState().queueIndex).toBe(0);
    expect(usePlayerStore.getState().historyStack).toEqual([]);
  });

  it("never triggers background caching when listening to a local track past threshold", () => {
    const triggerTrackCache = vi.fn();
    setPlayerCacheClient({ triggerTrackCache });

    usePlayerStore.getState().playTrack(localTrack);
    for (let t = 4; t <= 80; t += 4) {
      usePlayerStore.getState().syncProgress(t, localTrack.durationSec);
    }

    expect(triggerTrackCache).not.toHaveBeenCalled();
    expect(usePlayerStore.getState().cacheTriggeredTrackIds).toEqual([]);
  });

  it("never calls remote autoplay API when a local track finishes at end of queue", async () => {
    const fetchRelatedTracks = vi.fn(async () => ({
      seedTrackId: serverTrack.id,
      source: "library_fallback" as const,
      tracks: [serverTrack],
    }));
    setPlayerAutoplayClient({ fetchRelatedTracks });
    usePlayerStore.getState().setAutoplayEnabled(true);

    usePlayerStore.getState().playTrack(localTrack);
    usePlayerStore.getState().handleTrackEnded();
    await Promise.resolve();

    expect(fetchRelatedTracks).not.toHaveBeenCalled();
    expect(usePlayerStore.getState().isFetchingAutoplay).toBe(false);
    expect(usePlayerStore.getState().isPlaying).toBe(false);
  });

  it("ignores YouTube iframe fallback and remote stream probing for local tracks", async () => {
    usePlayerStore.getState().playTrack(localTrack);
    usePlayerStore.getState().activateIframeFallback("should ignore");
    expect(usePlayerStore.getState().playbackMode).toBe("audio");

    const probeStream = vi.fn();
    const activateIframeFallback = vi.fn();
    const setPlaybackError = vi.fn();

    await resolveAudioErrorFallback(localTrack, {
      probeStream,
      activateIframeFallback,
      setPlaybackError,
    });

    expect(probeStream).not.toHaveBeenCalled();
    expect(activateIframeFallback).not.toHaveBeenCalled();
    expect(setPlaybackError).toHaveBeenCalledWith(
      "Không thể phát tệp nhạc trên máy. Vui lòng kiểm tra tệp còn tồn tại."
    );
  });
});
