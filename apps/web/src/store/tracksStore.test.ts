import type { Track } from "@musound/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../lib/api";
import * as api from "../lib/api";
import { useTracksStore } from "./tracksStore";

vi.mock("../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/api")>();
  return {
    ...actual,
    fetchTracks: vi.fn(),
    uploadTrack: vi.fn(),
  };
});

const sampleTrack: Track = {
  id: "11111111-1111-4111-8111-111111111111",
  sourceType: "upload",
  sourceId: null,
  title: "Bài hát thử",
  artist: "Minh Anh",
  durationSec: 180,
  thumbnailUrl: null,
  cacheStatus: "cached",
  isCached: true,
  mimeType: "audio/mpeg",
  fileSizeBytes: 2_500_000,
  createdAt: "2026-12-18T00:00:00.000Z",
};

describe("tracksStore (ApiClient seam)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useTracksStore.getState().reset();
  });

  it("loadTracks requests upload tracks only, filters out YouTube tracks, and handles API failure cleanly", async () => {
    const cachedYouTubeTrack: Track = {
      ...sampleTrack,
      id: "22222222-2222-4222-8222-222222222222",
      sourceType: "youtube",
      sourceId: "yt-demo-123",
      title: "Bài YouTube đã cache",
    };
    vi.mocked(api.fetchTracks).mockResolvedValueOnce([sampleTrack, cachedYouTubeTrack]);

    await useTracksStore.getState().loadTracks();
    expect(api.fetchTracks).toHaveBeenCalledWith({ sourceType: "upload" });
    expect(useTracksStore.getState().tracks).toEqual([sampleTrack]);
    expect(useTracksStore.getState().loading).toBe(false);
    expect(useTracksStore.getState().error).toBeNull();

    vi.mocked(api.fetchTracks).mockRejectedValueOnce(
      new ApiError("Không thể tải danh sách bài hát", 500)
    );
    await useTracksStore.getState().loadTracks();
    expect(useTracksStore.getState().error).toBe("Không thể tải danh sách bài hát");
    expect(useTracksStore.getState().loading).toBe(false);
  });

  it("upsertTrack ignores cached YouTube tracks and adds or updates uploaded tracks", () => {
    const cachedYouTubeTrack: Track = {
      ...sampleTrack,
      id: "33333333-3333-4333-8333-333333333333",
      sourceType: "youtube",
      sourceId: "yt-cached-456",
      title: "YouTube Cached",
      cacheStatus: "cached",
      isCached: true,
    };

    useTracksStore.getState().upsertTrack(cachedYouTubeTrack);
    expect(useTracksStore.getState().tracks).toEqual([]);

    useTracksStore.getState().upsertTrack(sampleTrack);
    expect(useTracksStore.getState().tracks).toEqual([sampleTrack]);

    const renamedUpload: Track = { ...sampleTrack, title: "Bài hát đã cập nhật" };
    useTracksStore.getState().upsertTrack(renamedUpload);
    expect(useTracksStore.getState().tracks).toEqual([renamedUpload]);
  });

  it("uploadTrack prepends newly uploaded track and surfaces validation error", async () => {
    const file = new File(["audio"], "bai-hat.mp3", { type: "audio/mpeg" });
    vi.mocked(api.uploadTrack).mockResolvedValueOnce(sampleTrack);

    const created = await useTracksStore.getState().uploadTrack({
      file,
      title: "Bài hát thử",
      artist: "Minh Anh",
      durationSec: 180,
    });

    expect(created).toEqual(sampleTrack);
    expect(useTracksStore.getState().tracks[0]).toEqual(sampleTrack);
    expect(useTracksStore.getState().uploading).toBe(false);
    expect(useTracksStore.getState().uploadError).toBeNull();

    vi.mocked(api.uploadTrack).mockRejectedValueOnce(
      new ApiError("Tệp âm thanh vượt quá giới hạn tối đa 50 MB", 413, {
        code: "FILE_TOO_LARGE",
      })
    );

    await expect(useTracksStore.getState().uploadTrack({ file })).rejects.toThrow(
      "Tệp âm thanh vượt quá giới hạn tối đa 50 MB"
    );
    expect(useTracksStore.getState().uploading).toBe(false);
    expect(useTracksStore.getState().uploadError).toBe(
      "Tệp âm thanh vượt quá giới hạn tối đa 50 MB"
    );
  });
});
