"use client";

import {
  type LyricsSearchCandidate,
  type SelectTrackLyricsInput,
  type TrackLyrics,
  findActiveLyricIndex,
} from "@musound/shared";
import { create } from "zustand";
import { ApiError, fetchTrackLyrics, searchTrackLyrics, selectTrackLyrics } from "../lib/api";
import { usePlayerStore } from "./playerStore";

export interface LyricsApiClient {
  fetchTrackLyrics?: (trackId: string, options?: { refresh?: boolean }) => Promise<TrackLyrics>;
  searchTrackLyrics?: (trackId: string, query: string) => Promise<LyricsSearchCandidate[]>;
  selectTrackLyrics?: (trackId: string, input: SelectTrackLyricsInput) => Promise<TrackLyrics>;
}

let customClient: LyricsApiClient | null = null;
let requestSeq = 0;
let searchSeq = 0;

export function setLyricsApiClient(client: LyricsApiClient | null): void {
  customClient = client;
}

interface LyricsState {
  isOpen: boolean;
  trackId: string | null;
  lyrics: TrackLyrics | null;
  loading: boolean;
  error: string | null;
  activeLineIndex: number;

  searchResults: LyricsSearchCandidate[];
  searching: boolean;
  searchError: string | null;
  applyingSelection: boolean;

  open: () => void;
  close: () => void;
  toggle: () => void;
  setOpen: (open: boolean) => void;
  loadLyrics: (trackId: string, options?: { force?: boolean }) => Promise<void>;
  searchManualLyrics: (trackId: string, query: string) => Promise<void>;
  applyManualLyrics: (trackId: string, candidate: LyricsSearchCandidate) => Promise<void>;
  clearManualSearch: () => void;
  syncTime: (currentTimeSec: number) => void;
  seekToLine: (index: number) => void;
  reset: () => void;
}

function toErrorMessage(error: unknown): string {
  if (error instanceof ApiError && error.message) {
    return error.message;
  }
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return "Không thể tải lời bài hát lúc này";
}

function computeActiveIndex(lyrics: TrackLyrics | null, currentTimeSec: number): number {
  if (!lyrics || lyrics.status !== "synced") {
    return -1;
  }
  return findActiveLyricIndex(lyrics.lines, currentTimeSec);
}

const initialState = {
  isOpen: false,
  trackId: null as string | null,
  lyrics: null as TrackLyrics | null,
  loading: false,
  error: null as string | null,
  activeLineIndex: -1,
  searchResults: [] as LyricsSearchCandidate[],
  searching: false,
  searchError: null as string | null,
  applyingSelection: false,
};

export const useLyricsStore = create<LyricsState>((set, get) => ({
  ...initialState,

  open: () => set({ isOpen: true }),
  close: () => set({ isOpen: false }),
  toggle: () => set((state) => ({ isOpen: !state.isOpen })),
  setOpen: (open) => set({ isOpen: open }),

  loadLyrics: async (trackId, options) => {
    const state = get();
    if (
      !options?.force &&
      state.trackId === trackId &&
      (state.loading || (state.lyrics !== null && state.error === null))
    ) {
      return;
    }

    const seq = ++requestSeq;
    set({
      trackId,
      lyrics: null,
      loading: true,
      error: null,
      activeLineIndex: -1,
      searchResults: [],
      searching: false,
      searchError: null,
      applyingSelection: false,
    });

    try {
      const fetchFn = customClient?.fetchTrackLyrics ?? fetchTrackLyrics;
      const result = await fetchFn(trackId, options?.force ? { refresh: true } : undefined);
      if (seq !== requestSeq) {
        return;
      }

      const currentTime = usePlayerStore.getState().currentTime;
      set({
        trackId,
        lyrics: result,
        loading: false,
        error: null,
        activeLineIndex: computeActiveIndex(result, currentTime),
      });
    } catch (error) {
      if (seq !== requestSeq) {
        return;
      }

      // Never modify playerStore error or playback state on lyrics failures.
      set({
        trackId,
        lyrics: null,
        loading: false,
        error: toErrorMessage(error),
        activeLineIndex: -1,
      });
    }
  },

  searchManualLyrics: async (trackId, query) => {
    const trimmed = query.trim();
    if (!trimmed) {
      set({ searchResults: [], searching: false, searchError: "Vui lòng nhập từ khóa tìm kiếm" });
      return;
    }

    const seq = ++searchSeq;
    set({ searching: true, searchError: null, searchResults: [] });

    try {
      const searchFn = customClient?.searchTrackLyrics ?? searchTrackLyrics;
      const results = await searchFn(trackId, trimmed);
      if (seq !== searchSeq || get().trackId !== trackId) {
        return;
      }
      set({ searchResults: results, searching: false, searchError: null });
    } catch (error) {
      if (seq !== searchSeq || get().trackId !== trackId) {
        return;
      }
      set({ searching: false, searchError: toErrorMessage(error) });
    }
  },

  applyManualLyrics: async (trackId, candidate) => {
    if (candidate.status === "not_found") {
      return;
    }
    const seq = ++requestSeq;
    set({ applyingSelection: true, searchError: null });

    try {
      const selectFn = customClient?.selectTrackLyrics ?? selectTrackLyrics;
      const updated = await selectFn(trackId, {
        status: candidate.status,
        syncedLyrics: candidate.syncedLyrics,
        plainLyrics: candidate.plainLyrics,
      });
      if (seq !== requestSeq) {
        return;
      }
      const currentTime = usePlayerStore.getState().currentTime;
      set({
        trackId,
        lyrics: updated,
        loading: false,
        error: null,
        activeLineIndex: computeActiveIndex(updated, currentTime),
        applyingSelection: false,
        searchResults: [],
        searchError: null,
      });
    } catch (error) {
      if (seq !== requestSeq) {
        return;
      }
      set({ applyingSelection: false, searchError: toErrorMessage(error) });
    }
  },

  clearManualSearch: () => {
    ++searchSeq;
    set({ searchResults: [], searching: false, searchError: null });
  },

  syncTime: (currentTimeSec) => {
    const state = get();
    const nextIndex = computeActiveIndex(state.lyrics, currentTimeSec);
    if (nextIndex !== state.activeLineIndex) {
      set({ activeLineIndex: nextIndex });
    }
  },

  seekToLine: (index) => {
    const { lyrics } = get();
    if (!lyrics || lyrics.status !== "synced") {
      return;
    }
    const line = lyrics.lines[index];
    if (!line) {
      return;
    }
    set({ activeLineIndex: index });
    usePlayerStore.getState().seekTo(line.timeSec);
  },

  reset: () => {
    ++requestSeq;
    ++searchSeq;
    set(initialState);
  },
}));
