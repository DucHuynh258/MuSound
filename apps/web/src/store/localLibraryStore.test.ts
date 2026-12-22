import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LocalLibraryIndex, LocalTrackRecord } from "../lib/localLibrary";
import {
  type LocalLibraryClient,
  setLocalLibraryClient,
  useLocalLibraryStore,
} from "./localLibraryStore";

const trackA: LocalTrackRecord = {
  id: "local-aaa",
  sourceType: "local",
  localPath: "C:\\Music\\A\\song-a.mp3",
  folderPath: "C:\\Music\\A",
  title: "Song A",
  artist: "Artist A",
  durationSec: 180,
  coverPath: "C:\\AppData\\covers\\local-aaa.jpg",
  mimeType: "audio/mpeg",
  fileSizeBytes: 3_000_000,
  createdAt: "2026-12-19T00:00:00.000Z",
};

const trackB: LocalTrackRecord = {
  id: "local-bbb",
  sourceType: "local",
  localPath: "C:\\Music\\B\\song-b.flac",
  folderPath: "C:\\Music\\B",
  title: "Song B",
  artist: "Artist B",
  durationSec: 240,
  coverPath: null,
  mimeType: "audio/flac",
  fileSizeBytes: 25_000_000,
  createdAt: "2026-12-19T00:01:00.000Z",
};

function createFakeClient(overrides: Partial<LocalLibraryClient> = {}): LocalLibraryClient {
  return {
    isDesktop: vi.fn(() => true),
    getLibrary: vi.fn(async (): Promise<LocalLibraryIndex> => ({
      folders: [],
      tracks: [],
      lastScannedAt: null,
    })),
    pickFolder: vi.fn(async () => null),
    addFolder: vi.fn(async (): Promise<LocalLibraryIndex> => ({
      folders: [],
      tracks: [],
      lastScannedAt: null,
    })),
    removeFolder: vi.fn(async (): Promise<LocalLibraryIndex> => ({
      folders: [],
      tracks: [],
      lastScannedAt: null,
    })),
    rescanLibrary: vi.fn(async (): Promise<LocalLibraryIndex> => ({
      folders: [],
      tracks: [],
      lastScannedAt: null,
    })),
    convertFileSrc: vi.fn((path: string) => `asset://localhost/${encodeURIComponent(path)}`),
    ...overrides,
  };
}

describe("localLibraryStore", () => {
  beforeEach(() => {
    setLocalLibraryClient(null);
    useLocalLibraryStore.getState().reset();
  });

  afterEach(() => {
    setLocalLibraryClient(null);
    vi.restoreAllMocks();
  });

  it("no-ops safely on Web/PWA without invoking desktop commands", async () => {
    const client = createFakeClient({ isDesktop: vi.fn(() => false) });
    setLocalLibraryClient(client);

    await useLocalLibraryStore.getState().loadLibrary();
    const added = await useLocalLibraryStore.getState().pickAndAddFolder();
    await useLocalLibraryStore.getState().removeFolder("C:\\Music\\A");
    await useLocalLibraryStore.getState().rescanLibrary();

    expect(added).toBe(false);
    expect(client.getLibrary).not.toHaveBeenCalled();
    expect(client.pickFolder).not.toHaveBeenCalled();
    expect(client.addFolder).not.toHaveBeenCalled();
    expect(client.removeFolder).not.toHaveBeenCalled();
    expect(client.rescanLibrary).not.toHaveBeenCalled();
    expect(useLocalLibraryStore.getState().folders).toEqual([]);
    expect(useLocalLibraryStore.getState().tracks).toEqual([]);
  });

  it("loads local library index and maps embedded cover paths via asset protocol", async () => {
    const client = createFakeClient({
      getLibrary: vi.fn(async () => ({
        folders: ["C:\\Music\\A"],
        tracks: [trackA],
        lastScannedAt: "2026-12-19T02:00:00.000Z",
      })),
    });
    setLocalLibraryClient(client);

    await useLocalLibraryStore.getState().loadLibrary();
    const state = useLocalLibraryStore.getState();

    expect(state.loaded).toBe(true);
    expect(state.folders).toEqual(["C:\\Music\\A"]);
    expect(state.lastScannedAt).toBe("2026-12-19T02:00:00.000Z");
    expect(state.tracks).toHaveLength(1);
    expect(state.tracks[0]?.sourceType).toBe("local");
    expect(state.tracks[0]?.localPath).toBe(trackA.localPath);
    expect(state.tracks[0]?.thumbnailUrl).toBe(
      `asset://localhost/${encodeURIComponent(trackA.coverPath!)}`
    );
  });

  it("picks and adds a folder, handles cancelled picker, removes folder, and rescans", async () => {
    const pickFolder = vi
      .fn<() => Promise<string | null>>()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce("C:\\Music\\B");

    const client = createFakeClient({
      pickFolder,
      addFolder: vi.fn(async (folderPath: string) => ({
        folders: ["C:\\Music\\A", folderPath],
        tracks: [trackA, trackB],
        lastScannedAt: "2026-12-19T02:05:00.000Z",
      })),
      removeFolder: vi.fn(async () => ({
        folders: ["C:\\Music\\B"],
        tracks: [trackB],
        lastScannedAt: "2026-12-19T02:06:00.000Z",
      })),
      rescanLibrary: vi.fn(async () => ({
        folders: ["C:\\Music\\B"],
        tracks: [trackB],
        lastScannedAt: "2026-12-19T02:07:00.000Z",
      })),
    });
    setLocalLibraryClient(client);

    const cancelled = await useLocalLibraryStore.getState().pickAndAddFolder();
    expect(cancelled).toBe(false);
    expect(client.addFolder).not.toHaveBeenCalled();

    const added = await useLocalLibraryStore.getState().pickAndAddFolder();
    expect(added).toBe(true);
    expect(client.addFolder).toHaveBeenCalledWith("C:\\Music\\B");
    expect(useLocalLibraryStore.getState().folders).toEqual(["C:\\Music\\A", "C:\\Music\\B"]);
    expect(useLocalLibraryStore.getState().tracks.map((t) => t.id)).toEqual([
      "local-aaa",
      "local-bbb",
    ]);

    await useLocalLibraryStore.getState().removeFolder("C:\\Music\\A");
    expect(client.removeFolder).toHaveBeenCalledWith("C:\\Music\\A");
    expect(useLocalLibraryStore.getState().folders).toEqual(["C:\\Music\\B"]);
    expect(useLocalLibraryStore.getState().tracks.map((t) => t.id)).toEqual(["local-bbb"]);

    await useLocalLibraryStore.getState().rescanLibrary("C:\\Music\\B");
    expect(client.rescanLibrary).toHaveBeenCalledWith("C:\\Music\\B");
    expect(useLocalLibraryStore.getState().lastScannedAt).toBe("2026-12-19T02:07:00.000Z");
  });

  it("keeps existing tracks and exposes error message when scanning fails", async () => {
    const client = createFakeClient({
      getLibrary: vi.fn(async () => ({
        folders: ["C:\\Music\\A"],
        tracks: [trackA],
        lastScannedAt: "2026-12-19T02:00:00.000Z",
      })),
      rescanLibrary: vi.fn(async () => {
        throw new Error("Không thể đọc thư mục");
      }),
    });
    setLocalLibraryClient(client);

    await useLocalLibraryStore.getState().loadLibrary();
    await useLocalLibraryStore.getState().rescanLibrary();

    const state = useLocalLibraryStore.getState();
    expect(state.tracks.map((t) => t.id)).toEqual(["local-aaa"]);
    expect(state.scanning).toBe(false);
    expect(state.error).toBe("Không thể đọc thư mục");
  });
});
