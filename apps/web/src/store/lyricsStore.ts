"use client";

import { type TrackLyrics, findActiveLyricIndex } from "@musound/shared";
import { create } from "zustand";
import { ApiError, fetchTrackLyrics } from "../lib/api";
import { usePlayerStore } from "./playerStore";

export interface LyricsApiClient {
  fetchTrackLyrics?: (trackId: string) => Promise<TrackLyrics>;
}

let customClient: LyricsApiClient | null = null;
let requestSeq = 0;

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

  open: () => void;
  close: () => void;
  toggle: () => void;
  setOpen: (open: boolean) => void;
  loadLyrics: (trackId: string, options?: { force?: boolean }) => Promise<void>;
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
    });

    try {
      const fetchFn = customClient?.fetchTrackLyrics ?? fetchTrackLyrics;
      const result = await fetchFn(trackId);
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

  syncTime: (currentTimeSec) => {
    const { lyrics, activeLineIndex } = get();
    const nextIndex = computeActiveIndex(lyrics, currentTimeSec);
    if (nextIndex !== activeLineIndex) {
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
    usePlayerStore.getState().seekTo(line.timeSec);
    set({ activeLineIndex: index });
  },

  reset: () => {
    requestSeq += 1;
    set({ ...initialState });
  },
}));
