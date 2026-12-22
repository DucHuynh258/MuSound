"use client";

import type {
  CreatePlaylistInput,
  ImportYouTubePlaylistInput,
  ImportYouTubePlaylistResponse,
  Playlist,
  PlaylistDetail,
  UpdatePlaylistInput,
} from "@musound/shared";
import { create } from "zustand";
import {
  ApiError,
  addTrackToPlaylist as apiAddTrackToPlaylist,
  createPlaylist as apiCreatePlaylist,
  deletePlaylist as apiDeletePlaylist,
  fetchPlaylistDetail as apiFetchPlaylistDetail,
  fetchPlaylists as apiFetchPlaylists,
  importYouTubePlaylist as apiImportYouTubePlaylist,
  removeTrackFromPlaylist as apiRemoveTrackFromPlaylist,
  reorderPlaylistTracks as apiReorderPlaylistTracks,
  updatePlaylist as apiUpdatePlaylist,
} from "../lib/api";

interface PlaylistsState {
  playlists: Playlist[];
  detailsById: Record<string, PlaylistDetail>;
  selectedPlaylistId: string | null;
  loadingList: boolean;
  loadingDetailId: string | null;
  saving: boolean;
  loaded: boolean;
  error: string | null;
  detailError: string | null;

  setSelectedPlaylistId: (id: string | null) => void;
  loadPlaylists: () => Promise<void>;
  loadPlaylistDetail: (playlistId: string) => Promise<PlaylistDetail | null>;
  createPlaylist: (input: CreatePlaylistInput) => Promise<Playlist>;
  updatePlaylist: (playlistId: string, input: UpdatePlaylistInput) => Promise<Playlist>;
  deletePlaylist: (playlistId: string) => Promise<void>;
  addTrackToPlaylist: (playlistId: string, trackId: string) => Promise<PlaylistDetail>;
  removeTrackFromPlaylist: (playlistId: string, trackId: string) => Promise<PlaylistDetail>;
  reorderTracks: (
    playlistId: string,
    fromIndex: number,
    toIndex: number
  ) => Promise<PlaylistDetail | null>;
  importYouTubePlaylist: (
    input: ImportYouTubePlaylistInput
  ) => Promise<ImportYouTubePlaylistResponse>;
  clearError: () => void;
  reset: () => void;
}

function toErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    return error.message;
  }
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return fallback;
}

function toSummary(detail: PlaylistDetail): Playlist {
  return {
    id: detail.id,
    userId: detail.userId,
    name: detail.name,
    description: detail.description,
    coverUrl: detail.coverUrl,
    trackCount: detail.trackCount,
    createdAt: detail.createdAt,
    updatedAt: detail.updatedAt,
  };
}

function upsertSummary(list: Playlist[], summary: Playlist): Playlist[] {
  const exists = list.some((item) => item.id === summary.id);
  if (!exists) {
    return [summary, ...list];
  }
  return list.map((item) => (item.id === summary.id ? summary : item));
}

const initialState = {
  playlists: [] as Playlist[],
  detailsById: {} as Record<string, PlaylistDetail>,
  selectedPlaylistId: null as string | null,
  loadingList: false,
  loadingDetailId: null as string | null,
  saving: false,
  loaded: false,
  error: null as string | null,
  detailError: null as string | null,
};

export const usePlaylistsStore = create<PlaylistsState>((set, get) => ({
  ...initialState,

  setSelectedPlaylistId: (id) => set({ selectedPlaylistId: id, detailError: null }),

  loadPlaylists: async () => {
    set({ loadingList: true, error: null });
    try {
      const playlists = await apiFetchPlaylists();
      set({ playlists, loadingList: false, loaded: true, error: null });
    } catch (error) {
      set({
        loadingList: false,
        loaded: true,
        error: toErrorMessage(error, "Không thể tải danh sách playlist"),
      });
    }
  },

  loadPlaylistDetail: async (playlistId) => {
    set({ loadingDetailId: playlistId, detailError: null });
    try {
      const detail = await apiFetchPlaylistDetail(playlistId);
      set((state) => ({
        loadingDetailId: null,
        detailError: null,
        detailsById: {
          ...state.detailsById,
          [playlistId]: detail,
        },
        playlists: upsertSummary(state.playlists, toSummary(detail)),
      }));
      return detail;
    } catch (error) {
      set({
        loadingDetailId: null,
        detailError: toErrorMessage(error, "Không thể tải thông tin playlist"),
      });
      return null;
    }
  },

  createPlaylist: async (input) => {
    set({ saving: true, error: null });
    try {
      const created = await apiCreatePlaylist(input);
      set((state) => ({
        playlists: [created, ...state.playlists.filter((p) => p.id !== created.id)],
        saving: false,
        loaded: true,
        error: null,
      }));
      return created;
    } catch (error) {
      const message = toErrorMessage(error, "Không thể tạo playlist");
      set({ saving: false, error: message });
      throw error;
    }
  },

  updatePlaylist: async (playlistId, input) => {
    set({ saving: true, detailError: null });
    try {
      const updated = await apiUpdatePlaylist(playlistId, input);
      set((state) => {
        const existingDetail = state.detailsById[playlistId];
        return {
          saving: false,
          detailError: null,
          playlists: upsertSummary(state.playlists, updated),
          detailsById: existingDetail
            ? {
                ...state.detailsById,
                [playlistId]: {
                  ...existingDetail,
                  name: updated.name,
                  description: updated.description,
                  coverUrl: updated.coverUrl,
                  updatedAt: updated.updatedAt,
                },
              }
            : state.detailsById,
        };
      });
      return updated;
    } catch (error) {
      const message = toErrorMessage(error, "Không thể cập nhật playlist");
      set({ saving: false, detailError: message });
      throw error;
    }
  },

  deletePlaylist: async (playlistId) => {
    set({ saving: true, detailError: null });
    try {
      await apiDeletePlaylist(playlistId);
      set((state) => {
        const nextDetails = { ...state.detailsById };
        delete nextDetails[playlistId];
        return {
          saving: false,
          detailError: null,
          playlists: state.playlists.filter((item) => item.id !== playlistId),
          detailsById: nextDetails,
          selectedPlaylistId:
            state.selectedPlaylistId === playlistId ? null : state.selectedPlaylistId,
        };
      });
    } catch (error) {
      const message = toErrorMessage(error, "Không thể xóa playlist");
      set({ saving: false, detailError: message });
      throw error;
    }
  },

  addTrackToPlaylist: async (playlistId, trackId) => {
    set({ saving: true, detailError: null });
    try {
      const detail = await apiAddTrackToPlaylist(playlistId, trackId);
      set((state) => ({
        saving: false,
        detailError: null,
        playlists: upsertSummary(state.playlists, toSummary(detail)),
        detailsById: {
          ...state.detailsById,
          [playlistId]: detail,
        },
      }));
      return detail;
    } catch (error) {
      const message = toErrorMessage(error, "Không thể thêm bài hát vào playlist");
      set({ saving: false, detailError: message });
      throw error;
    }
  },

  removeTrackFromPlaylist: async (playlistId, trackId) => {
    set({ saving: true, detailError: null });
    try {
      const detail = await apiRemoveTrackFromPlaylist(playlistId, trackId);
      set((state) => ({
        saving: false,
        detailError: null,
        playlists: upsertSummary(state.playlists, toSummary(detail)),
        detailsById: {
          ...state.detailsById,
          [playlistId]: detail,
        },
      }));
      return detail;
    } catch (error) {
      const message = toErrorMessage(error, "Không thể xóa bài hát khỏi playlist");
      set({ saving: false, detailError: message });
      throw error;
    }
  },

  reorderTracks: async (playlistId, fromIndex, toIndex) => {
    const currentDetail = get().detailsById[playlistId];
    if (!currentDetail) {
      return null;
    }

    const currentTracks = currentDetail.tracks;
    if (
      fromIndex < 0 ||
      fromIndex >= currentTracks.length ||
      toIndex < 0 ||
      toIndex >= currentTracks.length ||
      fromIndex === toIndex
    ) {
      return currentDetail;
    }

    const nextTracks = [...currentTracks];
    const [moved] = nextTracks.splice(fromIndex, 1);
    if (!moved) {
      return currentDetail;
    }
    nextTracks.splice(toIndex, 0, moved);
    const reindexed = nextTracks.map((item, idx) => ({ ...item, position: idx }));
    const optimisticDetail: PlaylistDetail = {
      ...currentDetail,
      tracks: reindexed,
    };

    set((state) => ({
      saving: true,
      detailError: null,
      detailsById: {
        ...state.detailsById,
        [playlistId]: optimisticDetail,
      },
    }));

    try {
      const persisted = await apiReorderPlaylistTracks(
        playlistId,
        reindexed.map((item) => item.id)
      );
      set((state) => ({
        saving: false,
        detailError: null,
        playlists: upsertSummary(state.playlists, toSummary(persisted)),
        detailsById: {
          ...state.detailsById,
          [playlistId]: persisted,
        },
      }));
      return persisted;
    } catch (error) {
      const message = toErrorMessage(error, "Không thể cập nhật thứ tự bài hát");
      set((state) => ({
        saving: false,
        detailError: message,
        detailsById: {
          ...state.detailsById,
          [playlistId]: currentDetail,
        },
      }));
      throw error;
    }
  },

  importYouTubePlaylist: async (input) => {
    set({ saving: true, error: null, detailError: null });
    try {
      const result = await apiImportYouTubePlaylist(input);
      set((state) => ({
        saving: false,
        loaded: true,
        error: null,
        detailError: null,
        playlists: upsertSummary(state.playlists, toSummary(result.playlist)),
        detailsById: {
          ...state.detailsById,
          [result.playlist.id]: result.playlist,
        },
      }));
      return result;
    } catch (error) {
      const message = toErrorMessage(error, "Không thể nhập playlist từ YouTube");
      set({ saving: false, error: message });
      throw error;
    }
  },

  clearError: () => set({ error: null, detailError: null }),

  reset: () => set({ ...initialState }),
}));
