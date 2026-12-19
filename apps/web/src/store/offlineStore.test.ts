import type { Track } from "@musound/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LocalTrack } from "../lib/localLibrary";
import type {
  OfflineCacheIndex,
  OfflineDownloadProgress,
  OfflineTrackRecord,
} from "../lib/offlineCache";
import {
  type OfflineCacheClient,
  setOfflineCacheClient,
  useOfflineStore,
} from "./offlineStore";

const trackA: Track = {
  id: "track-a",
  sourceType: "youtube",
  sourceId: "vidA",
  title: "Bài Hát A",
  artist: "Ca Sĩ A",
  durationSec: 200,
  thumbnailUrl: "https://example.com/a.jpg",
  cacheStatus: "cached",
  isCached: true,
  mimeType: "audio/mp4",
  fileSizeBytes: 2_500_000,
  createdAt: "2026-12-19T00:00:00.000Z",
};

const trackB: Track = {
  id: "track-b",
  sourceType: "upload",
  sourceId: null,
  title: "Bài Hát B",
  artist: "Ca Sĩ B",
  durationSec: 180,
  thumbnailUrl: null,
  cacheStatus: "cached",
  isCached: true,
  mimeType: "audio/mpeg",
  fileSizeBytes: 3_500_000,
  createdAt: "2026-12-19T00:01:00.000Z",
};

const localTrack: LocalTrack = {
  id: "local-1",
  sourceType: "local",
  sourceId: null,
  localPath: "C:\\Music\\song.mp3",
  folderPath: "C:\\Music",
  coverPath: null,
  title: "Nhạc Trên Máy",
  artist: "Local Artist",
  durationSec: 150,
  thumbnailUrl: null,
  cacheStatus: "none",
  isCached: false,
  mimeType: "audio/mpeg",
  fileSizeBytes: 1_500_000,
  createdAt: "2026-12-19T00:02:00.000Z",
};

const recordA: OfflineTrackRecord = {
  trackId: "track-a",
  sourceType: "youtube",
  sourceId: "vidA",
  title: "Bài Hát A",
  artist: "Ca Sĩ A",
  durationSec: 200,
  thumbnailUrl: "https://example.com/a.jpg",
  mimeType: "audio/mp4",
  filePath: "C:\\AppData\\offline-cache\\track-a.m4a",
  fileSizeBytes: 2_500_000,
  savedAt: "2026-12-19T01:00:00.000Z",
};

const recordB: OfflineTrackRecord = {
  trackId: "track-b",
  sourceType: "upload",
  sourceId: null,
  title: "Bài Hát B",
  artist: "Ca Sĩ B",
  durationSec: 180,
  thumbnailUrl: null,
  mimeType: "audio/mpeg",
  filePath: "C:\\AppData\\offline-cache\\track-b.mp3",
  fileSizeBytes: 3_500_000,
  savedAt: "2026-12-19T01:01:00.000Z",
};

function createFakeClient(overrides: Partial<OfflineCacheClient> = {}): OfflineCacheClient {
  return {
    isDesktop: vi.fn(() => true),
    getCache: vi.fn(async (): Promise<OfflineCacheIndex> => ({
      tracks: [],
      totalSizeBytes: 0,
    })),
    getTrackPath: vi.fn(async () => null),
    downloadTrack: vi.fn(async (): Promise<OfflineCacheIndex> => ({
      tracks: [],
      totalSizeBytes: 0,
    })),
    deleteTrack: vi.fn(async (): Promise<OfflineCacheIndex> => ({
      tracks: [],
      totalSizeBytes: 0,
    })),
    clearCache: vi.fn(async () => ({
      freedBytes: 0,
      index: { tracks: [], totalSizeBytes: 0 },
    })),
    onDownloadProgress: vi.fn(async () => () => {}),
    getStreamUrl: vi.fn((id: string) => `http://localhost:4000/api/tracks/${id}/stream`),
    getAuthToken: vi.fn(() => "desktop-jwt-token"),
    ...overrides,
  };
}

describe("offlineStore", () => {
  beforeEach(() => {
    setOfflineCacheClient(null);
    useOfflineStore.getState().reset();
  });

  afterEach(() => {
    setOfflineCacheClient(null);
    vi.restoreAllMocks();
  });

  it("no-ops safely on Web/PWA without invoking desktop commands", async () => {
    const client = createFakeClient({ isDesktop: vi.fn(() => false) });
    setOfflineCacheClient(client);

    await useOfflineStore.getState().loadOfflineCache();
    const unlisten = await useOfflineStore.getState().subscribeDownloadProgress();
    const saved = await useOfflineStore.getState().saveTrackOffline(trackA);
    const summary = await useOfflineStore.getState().savePlaylistOffline([trackA, trackB]);
    await useOfflineStore.getState().deleteOfflineTrack(trackA.id);
    const freed = await useOfflineStore.getState().clearAllOfflineCache();
    const path = await useOfflineStore.getState().lookupOfflineTrackPath(trackA.id);
    unlisten();

    expect(saved).toBe(false);
    expect(summary).toEqual({ savedCount: 0, skippedCount: 0, failedCount: 0 });
    expect(freed).toBe(0);
    expect(path).toBeNull();
    expect(client.getCache).not.toHaveBeenCalled();
    expect(client.downloadTrack).not.toHaveBeenCalled();
    expect(client.deleteTrack).not.toHaveBeenCalled();
    expect(client.clearCache).not.toHaveBeenCalled();
    expect(client.onDownloadProgress).not.toHaveBeenCalled();
  });

  it("loads manifest, tracks statuses/progress through download, ignores local tracks, deletes, and clears cache", async () => {
    const progressListeners: Array<(payload: OfflineDownloadProgress) => void> = [];
    let resolveDownloadA!: (value: OfflineCacheIndex) => void;

    const client = createFakeClient({
      getCache: vi.fn(async () => ({
        tracks: [recordB],
        totalSizeBytes: recordB.fileSizeBytes,
      })),
      onDownloadProgress: vi.fn(async (handler) => {
        progressListeners.push(handler);
        return () => {};
      }),
      downloadTrack: vi.fn(async () => {
        return new Promise<OfflineCacheIndex>((resolve) => {
          resolveDownloadA = resolve;
        });
      }),
      deleteTrack: vi.fn(async () => ({
        tracks: [recordB],
        totalSizeBytes: recordB.fileSizeBytes,
      })),
      clearCache: vi.fn(async () => ({
        freedBytes: recordB.fileSizeBytes,
        index: { tracks: [], totalSizeBytes: 0 },
      })),
      getTrackPath: vi.fn(async (id: string) =>
        id === recordB.trackId ? recordB.filePath : null
      ),
    });
    setOfflineCacheClient(client);

    await useOfflineStore.getState().loadOfflineCache();
    await useOfflineStore.getState().subscribeDownloadProgress();

    expect(useOfflineStore.getState().loaded).toBe(true);
    expect(useOfflineStore.getState().totalSizeBytes).toBe(3_500_000);
    expect(useOfflineStore.getState().getTrackStatus("track-b")).toBe("saved");
    expect(useOfflineStore.getState().getTrackStatus("track-a")).toBe("idle");
    expect(useOfflineStore.getState().getOfflinePath("track-b")).toBe(recordB.filePath);

    // Local tracks are ignored because they are already on disk
    expect(await useOfflineStore.getState().saveTrackOffline(localTrack)).toBe(false);
    expect(client.downloadTrack).not.toHaveBeenCalled();

    // Start download for track A
    const downloadPromise = useOfflineStore.getState().saveTrackOffline(trackA);
    expect(useOfflineStore.getState().getTrackStatus("track-a")).toBe("downloading");
    expect(client.downloadTrack).toHaveBeenCalledWith(
      expect.objectContaining({
        trackId: "track-a",
        url: "http://localhost:4000/api/tracks/track-a/stream",
        authToken: "desktop-jwt-token",
      })
    );

    // Simulate progress event from Rust
    for (const listener of progressListeners) {
      listener({
        trackId: "track-a",
        downloadedBytes: 1_250_000,
        totalBytes: 2_500_000,
        progress: 50,
      });
    }
    expect(useOfflineStore.getState().getTrackProgress("track-a")).toBe(50);

    // Complete download
    resolveDownloadA({
      tracks: [recordB, recordA],
      totalSizeBytes: recordA.fileSizeBytes + recordB.fileSizeBytes,
    });
    expect(await downloadPromise).toBe(true);
    expect(useOfflineStore.getState().getTrackStatus("track-a")).toBe("saved");
    expect(useOfflineStore.getState().getTrackProgress("track-a")).toBe(100);
    expect(useOfflineStore.getState().totalSizeBytes).toBe(6_000_000);
    expect(useOfflineStore.getState().getOfflinePath("track-a")).toBe(recordA.filePath);

    // Stale progress event after saved must not regress status
    for (const listener of progressListeners) {
      listener({
        trackId: "track-a",
        downloadedBytes: 2_000_000,
        totalBytes: 2_500_000,
        progress: 80,
      });
    }
    expect(useOfflineStore.getState().getTrackStatus("track-a")).toBe("saved");
    expect(useOfflineStore.getState().getTrackProgress("track-a")).toBe(100);

    // Delete individual track
    await useOfflineStore.getState().deleteOfflineTrack("track-a");
    expect(useOfflineStore.getState().getTrackStatus("track-a")).toBe("idle");
    expect(useOfflineStore.getState().getOfflinePath("track-a")).toBeNull();
    expect(useOfflineStore.getState().totalSizeBytes).toBe(3_500_000);

    // Lookup via Rust command
    expect(await useOfflineStore.getState().lookupOfflineTrackPath("track-b")).toBe(
      recordB.filePath
    );

    // Clear all returns freed bytes
    const freed = await useOfflineStore.getState().clearAllOfflineCache();
    expect(freed).toBe(3_500_000);
    expect(useOfflineStore.getState().tracks).toEqual([]);
    expect(useOfflineStore.getState().totalSizeBytes).toBe(0);
    expect(useOfflineStore.getState().getTrackStatus("track-b")).toBe("idle");
  });

  it("saves playlists skipping already-saved and local tracks, and surfaces download errors", async () => {
    const client = createFakeClient({
      getCache: vi.fn(async () => ({
        tracks: [recordB],
        totalSizeBytes: recordB.fileSizeBytes,
      })),
      downloadTrack: vi.fn(async () => {
        throw new Error("Mất kết nối khi tải bài hát");
      }),
    });
    setOfflineCacheClient(client);

    await useOfflineStore.getState().loadOfflineCache();
    const summary = await useOfflineStore
      .getState()
      .savePlaylistOffline([localTrack, trackB, trackA]);

    expect(summary).toEqual({
      savedCount: 0,
      skippedCount: 2,
      failedCount: 1,
    });
    expect(useOfflineStore.getState().getTrackStatus("track-a")).toBe("error");
    expect(useOfflineStore.getState().errorsById["track-a"]).toBe("Mất kết nối khi tải bài hát");
  });
});
