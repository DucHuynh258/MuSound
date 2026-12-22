"use client";

import type {
  HistoryListResponse,
  LikesListResponse,
  RecordHistoryResponse,
  ToggleLikeResponse,
  Track,
} from "@musound/shared";
import { create } from "zustand";
import {
  ApiError,
  fetchHistory,
  fetchHistoryPage,
  fetchLikes,
  likeTrack,
  recordTrackHistory,
  unlikeTrack,
} from "../lib/api";

export const HISTORY_PAGE_SIZE = 20;

export interface LibraryApiClient {
  fetchLikes?: () => Promise<LikesListResponse>;
  likeTrack?: (trackId: string) => Promise<ToggleLikeResponse>;
  unlikeTrack?: (trackId: string) => Promise<ToggleLikeResponse>;
  fetchHistory?: () => Promise<HistoryListResponse>;
  fetchHistoryPage?: (page: number, pageSize?: number) => Promise<HistoryListResponse>;
  recordTrackHistory?: (trackId: string) => Promise<RecordHistoryResponse>;
  onTrackUpdated?: (track: Track) => void;
}

export interface HistoryPageState {
  page: number;
  pageSize: number;
  total: number;
  tracks: Track[];
  loading: boolean;
  error: string | null;
}

let customClient: LibraryApiClient | null = null;

export function setLibraryApiClient(client: LibraryApiClient | null): void {
  customClient = client;
}

interface LibraryState {
  likedIds: Set<string>;
  likedTracks: Track[];
  historyTracks: Track[];
  historyPage: HistoryPageState;
  likesLoading: boolean;
  historyLoading: boolean;
  likesLoaded: boolean;
  historyLoaded: boolean;
  likesError: string | null;
  historyError: string | null;
  pendingLikeIds: Set<string>;

  loadLikes: () => Promise<void>;
  loadHistory: () => Promise<void>;
  loadHistoryPage: (page?: number) => Promise<void>;
  toggleLike: (trackOrId: Track | string) => Promise<void>;
  recordPlay: (
    trackOrId: Track | string,
    options?: { syncServer?: boolean }
  ) => Promise<void>;
  syncTrack: (track: Track) => void;
  clearErrors: () => void;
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

function resolveTrackById(
  trackOrId: Track | string,
  likedTracks: Track[],
  historyTracks: Track[]
): { id: string; track: Track | null } {
  if (typeof trackOrId !== "string") {
    return { id: trackOrId.id, track: trackOrId };
  }
  const found =
    likedTracks.find((item) => item.id === trackOrId) ??
    historyTracks.find((item) => item.id === trackOrId) ??
    null;
  return { id: trackOrId, track: found };
}

function createInitialState() {
  return {
    likedIds: new Set<string>(),
    likedTracks: [] as Track[],
    historyTracks: [] as Track[],
    historyPage: {
      page: 1,
      pageSize: HISTORY_PAGE_SIZE,
      total: 0,
      tracks: [] as Track[],
      loading: false,
      error: null as string | null,
    },
    likesLoading: false,
    historyLoading: false,
    likesLoaded: false,
    historyLoaded: false,
    likesError: null as string | null,
    historyError: null as string | null,
    pendingLikeIds: new Set<string>(),
  };
}

export const useLibraryStore = create<LibraryState>((set, get) => ({
  ...createInitialState(),

  loadLikes: async () => {
    set({ likesLoading: true, likesError: null });
    try {
      const fn = customClient?.fetchLikes ?? fetchLikes;
      const res = await fn();
      set({
        likedTracks: res.tracks,
        likedIds: new Set(res.likedTrackIds),
        likesLoading: false,
        likesLoaded: true,
        likesError: null,
      });
    } catch (error) {
      set({
        likesLoading: false,
        likesLoaded: true,
        likesError: toErrorMessage(error, "Không thể tải danh sách bài hát yêu thích"),
      });
    }
  },

  loadHistory: async () => {
    set({ historyLoading: true, historyError: null });
    try {
      const fn = customClient?.fetchHistory ?? fetchHistory;
      const res = await fn();
      set({
        historyTracks: res.tracks,
        historyLoading: false,
        historyLoaded: true,
        historyError: null,
      });
    } catch (error) {
      set({
        historyLoading: false,
        historyLoaded: true,
        historyError: toErrorMessage(error, "Không thể tải lịch sử nghe gần đây"),
      });
    }
  },

  loadHistoryPage: async (requestedPage) => {
    const targetPage = Math.max(1, Math.floor(requestedPage ?? get().historyPage.page ?? 1));
    set((state) => ({
      historyPage: {
        ...state.historyPage,
        page: targetPage,
        loading: true,
        error: null,
      },
    }));
    try {
      const fn = customClient?.fetchHistoryPage ?? fetchHistoryPage;
      const res = await fn(targetPage, HISTORY_PAGE_SIZE);
      set({
        historyPage: {
          page: res.page ?? targetPage,
          pageSize: res.pageSize ?? HISTORY_PAGE_SIZE,
          total: res.total ?? res.tracks.length,
          tracks: res.tracks,
          loading: false,
          error: null,
        },
      });
    } catch (error) {
      set((state) => ({
        historyPage: {
          ...state.historyPage,
          loading: false,
          error: toErrorMessage(error, "Không thể tải lịch sử nghe gần đây"),
        },
      }));
    }
  },

  toggleLike: async (trackOrId) => {
    const state = get();
    const { id: trackId, track } = resolveTrackById(
      trackOrId,
      state.likedTracks,
      state.historyTracks
    );

    if (state.pendingLikeIds.has(trackId)) {
      return;
    }

    const wasLiked = state.likedIds.has(trackId);
    const prevLikedIds = new Set(state.likedIds);
    const prevLikedTracks = state.likedTracks;

    const nextLikedIds = new Set(state.likedIds);
    let nextLikedTracks = state.likedTracks;

    if (wasLiked) {
      nextLikedIds.delete(trackId);
      nextLikedTracks = state.likedTracks.filter((item) => item.id !== trackId);
    } else {
      nextLikedIds.add(trackId);
      if (track) {
        nextLikedTracks = [track, ...state.likedTracks.filter((item) => item.id !== trackId)];
      }
    }

    const nextPending = new Set(state.pendingLikeIds);
    nextPending.add(trackId);

    set({
      likedIds: nextLikedIds,
      likedTracks: nextLikedTracks,
      likesError: null,
      pendingLikeIds: nextPending,
    });

    try {
      const res = wasLiked
        ? await (customClient?.unlikeTrack ?? unlikeTrack)(trackId)
        : await (customClient?.likeTrack ?? likeTrack)(trackId);

      set((current) => {
        const donePending = new Set(current.pendingLikeIds);
        donePending.delete(trackId);

        const updatedLikedIds = new Set(current.likedIds);
        let updatedLikedTracks = current.likedTracks;

        if (res.liked) {
          updatedLikedIds.add(res.trackId);
          updatedLikedTracks = [
            res.track,
            ...current.likedTracks.filter((item) => item.id !== res.trackId),
          ];
        } else {
          updatedLikedIds.delete(res.trackId);
          updatedLikedTracks = current.likedTracks.filter((item) => item.id !== res.trackId);
        }

        const updatedHistoryTracks = current.historyTracks.map((item) =>
          item.id === res.trackId ? res.track : item
        );

        return {
          likedIds: updatedLikedIds,
          likedTracks: updatedLikedTracks,
          historyTracks: updatedHistoryTracks,
          pendingLikeIds: donePending,
        };
      });

      customClient?.onTrackUpdated?.(res.track);
    } catch (error) {
      set((current) => {
        const donePending = new Set(current.pendingLikeIds);
        donePending.delete(trackId);
        return {
          likedIds: prevLikedIds,
          likedTracks: prevLikedTracks,
          likesError: toErrorMessage(error, "Không thể cập nhật trạng thái yêu thích"),
          pendingLikeIds: donePending,
        };
      });
    }
  },

  recordPlay: async (trackOrId, options) => {
    const state = get();
    const { id: trackId, track } = resolveTrackById(
      trackOrId,
      state.likedTracks,
      state.historyTracks
    );

    if (track) {
      set((current) => ({
        historyTracks: [track, ...current.historyTracks.filter((item) => item.id !== track.id)],
      }));
    }

    if (options?.syncServer) {
      try {
        const fn = customClient?.recordTrackHistory ?? recordTrackHistory;
        await fn(trackId);
        if (get().historyPage.page === 1 && get().historyPage.tracks.length > 0) {
          void get().loadHistoryPage(1);
        }
      } catch {
        // Non-blocking history recording
      }
    }
  },

  syncTrack: (track) => {
    set((state) => ({
      likedTracks: state.likedTracks.map((item) => (item.id === track.id ? track : item)),
      historyTracks: state.historyTracks.map((item) => (item.id === track.id ? track : item)),
      historyPage: {
        ...state.historyPage,
        tracks: state.historyPage.tracks.map((item) => (item.id === track.id ? track : item)),
      },
    }));
  },

  clearErrors: () => set({ likesError: null, historyError: null }),

  reset: () => set(createInitialState()),
}));
