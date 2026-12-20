"use client";

import {
  MAX_LYRICS_OFFSET_SEC,
  type LyricsSearchCandidate,
  type SelectTrackLyricsInput,
  type TrackLyrics,
  type UpdateTrackLyricsOffsetInput,
  computeSyncOffsetForLine,
  findActiveLyricIndex,
  lyricTimeToPlaybackTime,
  playbackTimeToLyricTime,
} from "@musound/shared";
import { create } from "zustand";
import {
  ApiError,
  fetchTrackLyrics,
  searchTrackLyrics,
  selectTrackLyrics,
  updateTrackLyricsOffset,
} from "../lib/api";
import { usePlayerStore } from "./playerStore";

export interface LyricsApiClient {
  fetchTrackLyrics?: (trackId: string, options?: { refresh?: boolean }) => Promise<TrackLyrics>;
  searchTrackLyrics?: (trackId: string, query: string) => Promise<LyricsSearchCandidate[]>;
  selectTrackLyrics?: (trackId: string, input: SelectTrackLyricsInput) => Promise<TrackLyrics>;
  updateTrackLyricsOffset?: (
    trackId: string,
    input: UpdateTrackLyricsOffsetInput
  ) => Promise<TrackLyrics>;
}

let customClient: LyricsApiClient | null = null;
let requestSeq = 0;
let searchSeq = 0;
let offsetSeq = 0;

export function setLyricsApiClient(client: LyricsApiClient | null): void {
  customClient = client;
}

function clampOffsetSec(offsetSec: number): number {
  const rounded = Math.round(offsetSec * 1000) / 1000;
  if (!Number.isFinite(rounded)) {
    return 0;
  }
  return Math.max(-MAX_LYRICS_OFFSET_SEC, Math.min(MAX_LYRICS_OFFSET_SEC, rounded));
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

  savingOffset: boolean;
  offsetError: string | null;

  open: () => void;
  close: () => void;
  toggle: () => void;
  setOpen: (open: boolean) => void;
  loadLyrics: (trackId: string, options?: { force?: boolean }) => Promise<void>;
  searchManualLyrics: (trackId: string, query: string) => Promise<void>;
  applyManualLyrics: (trackId: string, candidate: LyricsSearchCandidate) => Promise<void>;
  clearManualSearch: () => void;
  setOffset: (trackId: string, offsetSec: number) => Promise<void>;
  nudgeOffset: (trackId: string, deltaSec: number) => Promise<void>;
  syncLineToCurrentTime: (trackId: string, lineIndex: number) => Promise<void>;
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
  const lyricTime = playbackTimeToLyricTime(
    currentTimeSec,
    lyrics.nonMusicSegments ?? [],
    lyrics.offsetSec ?? 0
  );
  return findActiveLyricIndex(lyrics.lines, lyricTime);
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
  savingOffset: false,
  offsetError: null as string | null,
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
      savingOffset: false,
      offsetError: null,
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
        savingOffset: false,
        offsetError: null,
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

  setOffset: async (trackId, offsetSec) => {
    const state = get();
    if (!state.lyrics || state.trackId !== trackId) {
      return;
    }

    const clamped = clampOffsetSec(offsetSec);
    const updatedLocal: TrackLyrics = {
      ...state.lyrics,
      offsetSec: clamped,
    };
    const currentTime = usePlayerStore.getState().currentTime;
    const seq = ++offsetSeq;

    set({
      lyrics: updatedLocal,
      activeLineIndex: computeActiveIndex(updatedLocal, currentTime),
      savingOffset: true,
      offsetError: null,
    });

    try {
      const updateFn = customClient?.updateTrackLyricsOffset ?? updateTrackLyricsOffset;
      const saved = await updateFn(trackId, { offsetSec: clamped });
      if (seq !== offsetSeq || get().trackId !== trackId) {
        return;
      }
      const latestTime = usePlayerStore.getState().currentTime;
      set({
        lyrics: saved,
        activeLineIndex: computeActiveIndex(saved, latestTime),
        savingOffset: false,
        offsetError: null,
      });
    } catch (error) {
      if (seq !== offsetSeq || get().trackId !== trackId) {
        return;
      }
      // Keep optimistic offset applied locally and never disrupt playback on persistence failures.
      set({
        savingOffset: false,
        offsetError: toErrorMessage(error),
      });
    }
  },

  nudgeOffset: async (trackId, deltaSec) => {
    const state = get();
    if (!state.lyrics || state.trackId !== trackId) {
      return;
    }
    await get().setOffset(trackId, (state.lyrics.offsetSec ?? 0) + deltaSec);
  },

  syncLineToCurrentTime: async (trackId, lineIndex) => {
    const state = get();
    if (!state.lyrics || state.trackId !== trackId || state.lyrics.status !== "synced") {
      return;
    }
    const line = state.lyrics.lines[lineIndex];
    if (!line) {
      return;
    }
    const currentTime = usePlayerStore.getState().currentTime;
    const nextOffset = computeSyncOffsetForLine(
      currentTime,
      line.timeSec,
      state.lyrics.nonMusicSegments ?? []
    );
    await get().setOffset(trackId, nextOffset);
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
    const targetPlaybackSec = lyricTimeToPlaybackTime(
      line.timeSec,
      lyrics.nonMusicSegments ?? [],
      lyrics.offsetSec ?? 0
    );
    usePlayerStore.getState().seekTo(targetPlaybackSec);
  },

  reset: () => {
    ++requestSeq;
    ++searchSeq;
    ++offsetSeq;
    set(initialState);
  },
}));
