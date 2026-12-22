import type {
  ImportYouTubePlaylistResponse,
  Playlist,
  PlaylistDetail,
  PlaylistTrack,
} from "@musound/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../lib/api";
import * as api from "../lib/api";
import { usePlaylistsStore } from "./playlistsStore";

vi.mock("../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/api")>();
  return {
    ...actual,
    fetchPlaylists: vi.fn(),
    createPlaylist: vi.fn(),
    fetchPlaylistDetail: vi.fn(),
    updatePlaylist: vi.fn(),
    deletePlaylist: vi.fn(),
    addTrackToPlaylist: vi.fn(),
    removeTrackFromPlaylist: vi.fn(),
    reorderPlaylistTracks: vi.fn(),
    importYouTubePlaylist: vi.fn(),
  };
});

const track1: PlaylistTrack = {
  id: "11111111-1111-4111-8111-111111111111",
  sourceType: "youtube",
  sourceId: "abc12345678",
  title: "Bài 1",
  artist: "Ca sĩ A",
  durationSec: 210,
  thumbnailUrl: "https://i.ytimg.com/vi/abc12345678/hqdefault.jpg",
  cacheStatus: "cached",
  isCached: true,
  mimeType: "audio/mp4",
  fileSizeBytes: 1_200_000,
  createdAt: "2026-12-18T00:00:00.000Z",
  position: 0,
  addedAt: "2026-12-18T00:01:00.000Z",
};

const track2: PlaylistTrack = {
  id: "22222222-2222-4222-8222-222222222222",
  sourceType: "upload",
  sourceId: null,
  title: "Bài 2",
  artist: "Ca sĩ B",
  durationSec: 185,
  thumbnailUrl: null,
  cacheStatus: "cached",
  isCached: true,
  mimeType: "audio/mpeg",
  fileSizeBytes: 3_000_000,
  createdAt: "2026-12-18T00:00:00.000Z",
  position: 1,
  addedAt: "2026-12-18T00:02:00.000Z",
};

const basePlaylist: Playlist = {
  id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  userId: "99999999-9999-4999-8999-999999999999",
  name: "Nhạc Tập Trung",
  description: "Nhẹ nhàng",
  coverUrl: null,
  trackCount: 0,
  createdAt: "2026-12-18T00:00:00.000Z",
  updatedAt: "2026-12-18T00:00:00.000Z",
};

describe("playlistsStore (ApiClient seam)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    usePlaylistsStore.getState().reset();
  });

  it("loads playlists, creates a playlist, updates metadata, and deletes cleanly", async () => {
    vi.mocked(api.fetchPlaylists).mockResolvedValueOnce([]);
    await usePlaylistsStore.getState().loadPlaylists();
    expect(usePlaylistsStore.getState().playlists).toEqual([]);

    vi.mocked(api.createPlaylist).mockResolvedValueOnce(basePlaylist);
    const created = await usePlaylistsStore.getState().createPlaylist({
      name: "Nhạc Tập Trung",
      description: "Nhẹ nhàng",
    });
    expect(created.id).toBe(basePlaylist.id);
    expect(usePlaylistsStore.getState().playlists).toHaveLength(1);

    const updatedPlaylist: Playlist = {
      ...basePlaylist,
      name: "Nhạc Đêm Khuya",
      description: "Acoustic",
      updatedAt: "2026-12-18T01:00:00.000Z",
    };
    vi.mocked(api.updatePlaylist).mockResolvedValueOnce(updatedPlaylist);
    await usePlaylistsStore
      .getState()
      .updatePlaylist(basePlaylist.id, { name: "Nhạc Đêm Khuya", description: "Acoustic" });
    expect(usePlaylistsStore.getState().playlists[0]?.name).toBe("Nhạc Đêm Khuya");

    vi.mocked(api.deletePlaylist).mockResolvedValueOnce({ ok: true, id: basePlaylist.id });
    await usePlaylistsStore.getState().deletePlaylist(basePlaylist.id);
    expect(usePlaylistsStore.getState().playlists).toEqual([]);
  });

  it("adds, reorders, and removes tracks while keeping summary trackCount/coverUrl in sync", async () => {
    usePlaylistsStore.setState({ playlists: [basePlaylist], selectedPlaylistId: basePlaylist.id });

    const detailWithTwo: PlaylistDetail = {
      ...basePlaylist,
      coverUrl: track1.thumbnailUrl,
      trackCount: 2,
      tracks: [track1, track2],
    };

    vi.mocked(api.fetchPlaylistDetail).mockResolvedValueOnce(detailWithTwo);
    await usePlaylistsStore.getState().loadPlaylistDetail(basePlaylist.id);
    expect(usePlaylistsStore.getState().detailsById[basePlaylist.id]?.tracks).toHaveLength(2);

    // Reorder [track1, track2] -> [track2, track1]
    const reorderedDetail: PlaylistDetail = {
      ...basePlaylist,
      coverUrl: null,
      trackCount: 2,
      tracks: [
        { ...track2, position: 0 },
        { ...track1, position: 1 },
      ],
    };
    vi.mocked(api.reorderPlaylistTracks).mockResolvedValueOnce(reorderedDetail);
    await usePlaylistsStore.getState().reorderTracks(basePlaylist.id, 0, 1);

    expect(api.reorderPlaylistTracks).toHaveBeenCalledWith(basePlaylist.id, [
      track2.id,
      track1.id,
    ]);
    expect(
      usePlaylistsStore.getState().detailsById[basePlaylist.id]?.tracks.map((t) => t.id)
    ).toEqual([track2.id, track1.id]);

    // Remove track2
    const afterRemove: PlaylistDetail = {
      ...basePlaylist,
      coverUrl: track1.thumbnailUrl,
      trackCount: 1,
      tracks: [{ ...track1, position: 0 }],
    };
    vi.mocked(api.removeTrackFromPlaylist).mockResolvedValueOnce(afterRemove);
    await usePlaylistsStore.getState().removeTrackFromPlaylist(basePlaylist.id, track2.id);

    expect(usePlaylistsStore.getState().playlists[0]?.trackCount).toBe(1);
    expect(usePlaylistsStore.getState().playlists[0]?.coverUrl).toBe(track1.thumbnailUrl);

    // Surface duplicate track error on addTrackToPlaylist
    vi.mocked(api.addTrackToPlaylist).mockRejectedValueOnce(
      new ApiError("Bài hát này đã có trong playlist", 409, {
        code: "DUPLICATE_PLAYLIST_TRACK",
      })
    );
    await expect(
      usePlaylistsStore.getState().addTrackToPlaylist(basePlaylist.id, track1.id)
    ).rejects.toThrow("Bài hát này đã có trong playlist");
  });

  it("imports a YouTube playlist into store state and surfaces API errors", async () => {
    const importedDetail: PlaylistDetail = {
      ...basePlaylist,
      id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      name: "Nhập từ YouTube",
      coverUrl: track1.thumbnailUrl,
      trackCount: 1,
      tracks: [track1],
    };
    const response: ImportYouTubePlaylistResponse = {
      playlist: importedDetail,
      importedCount: 1,
      skippedCount: 2,
      truncated: true,
    };

    vi.mocked(api.importYouTubePlaylist).mockResolvedValueOnce(response);
    const result = await usePlaylistsStore.getState().importYouTubePlaylist({
      url: "https://www.youtube.com/playlist?list=PL_TEST",
      name: "Nhập từ YouTube",
    });

    expect(api.importYouTubePlaylist).toHaveBeenCalledWith({
      url: "https://www.youtube.com/playlist?list=PL_TEST",
      name: "Nhập từ YouTube",
    });
    expect(result).toEqual(response);
    expect(usePlaylistsStore.getState().playlists[0]?.id).toBe(importedDetail.id);
    expect(usePlaylistsStore.getState().playlists[0]?.trackCount).toBe(1);
    expect(usePlaylistsStore.getState().detailsById[importedDetail.id]?.tracks).toEqual([track1]);
    expect(usePlaylistsStore.getState().saving).toBe(false);

    vi.mocked(api.importYouTubePlaylist).mockRejectedValueOnce(
      new ApiError("Đường dẫn playlist YouTube không hợp lệ", 400, {
        code: "VALIDATION_ERROR",
      })
    );
    await expect(
      usePlaylistsStore.getState().importYouTubePlaylist({
        url: "https://example.com/bad",
      })
    ).rejects.toThrow("Đường dẫn playlist YouTube không hợp lệ");
    expect(usePlaylistsStore.getState().error).toBe("Đường dẫn playlist YouTube không hợp lệ");
    expect(usePlaylistsStore.getState().saving).toBe(false);
  });
});
