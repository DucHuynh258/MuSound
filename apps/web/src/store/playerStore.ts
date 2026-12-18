"use client";

import type { Track } from "@musound/shared";
import { create } from "zustand";

export type PlaybackMode = "audio" | "youtube_iframe";
export type RepeatMode = "off" | "all" | "one";

export interface SeekRequest {
  time: number;
  seq: number;
}

export interface NextTrackOptions {
  fromEnded?: boolean;
}

interface PlayerState {
  currentTrack: Track | null;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  seekRequest: SeekRequest | null;
  playbackError: string | null;
  playbackMode: PlaybackMode;
  fallbackReason: string | null;

  queue: Track[];
  queueIndex: number;
  isShuffled: boolean;
  repeatMode: RepeatMode;
  volume: number;
  isMuted: boolean;
  isQueueOpen: boolean;
  isPlayerSheetOpen: boolean;

  playTrack: (track: Track) => void;
  playNow: (track: Track, queue?: Track[]) => void;
  playQueueIndex: (index: number) => void;
  enqueue: (track: Track) => void;
  playNext: (track: Track) => void;
  removeFromQueue: (index: number) => void;
  reorderQueue: (fromIndex: number, toIndex: number) => void;
  clearQueue: () => void;

  toggleShuffle: () => void;
  cycleRepeatMode: () => void;
  nextTrack: (options?: NextTrackOptions) => void;
  prevTrack: () => void;
  handleTrackEnded: () => void;

  setVolume: (volume: number) => void;
  toggleMute: () => void;

  toggleQueue: () => void;
  setQueueOpen: (open: boolean) => void;
  openPlayerSheet: () => void;
  closePlayerSheet: () => void;
  setPlayerSheetOpen: (open: boolean) => void;

  togglePlayPause: () => void;
  pause: () => void;
  resume: () => void;
  seekTo: (seconds: number) => void;
  syncProgress: (currentTime: number, duration?: number) => void;
  setIsPlaying: (playing: boolean) => void;
  setPlaybackError: (message: string | null) => void;
  activateIframeFallback: (reason?: string) => void;
  reset: () => void;
}

const initialState = {
  currentTrack: null as Track | null,
  isPlaying: false,
  currentTime: 0,
  duration: 0,
  seekRequest: null as SeekRequest | null,
  playbackError: null as string | null,
  playbackMode: "audio" as PlaybackMode,
  fallbackReason: null as string | null,
  queue: [] as Track[],
  queueIndex: -1,
  isShuffled: false,
  repeatMode: "off" as RepeatMode,
  volume: 1,
  isMuted: false,
  isQueueOpen: false,
  isPlayerSheetOpen: false,
};

function trackActivationState(track: Track) {
  return {
    currentTrack: track,
    isPlaying: true,
    currentTime: 0,
    duration: track.durationSec > 0 ? track.durationSec : 0,
    seekRequest: null as SeekRequest | null,
    playbackError: null as string | null,
    playbackMode: "audio" as PlaybackMode,
    fallbackReason: null as string | null,
  };
}

function pickShuffledIndex(length: number, currentIndex: number): number {
  const candidates: number[] = [];
  for (let i = 0; i < length; i += 1) {
    if (i !== currentIndex) {
      candidates.push(i);
    }
  }
  if (candidates.length === 0) {
    return 0;
  }
  const picked = Math.floor(Math.random() * candidates.length);
  return candidates[Math.min(picked, candidates.length - 1)];
}

const NEXT_REPEAT_MODE: Record<RepeatMode, RepeatMode> = {
  off: "all",
  all: "one",
  one: "off",
};

export const usePlayerStore = create<PlayerState>((set, get) => ({
  ...initialState,

  playTrack: (track) => {
    const { currentTrack, queue } = get();
    if (currentTrack?.id === track.id) {
      set({
        isPlaying: true,
        playbackError: null,
        playbackMode: "audio",
        fallbackReason: null,
      });
      return;
    }

    const existingIndex = queue.findIndex((item) => item.id === track.id);
    if (existingIndex >= 0) {
      set({
        queueIndex: existingIndex,
        ...trackActivationState(queue[existingIndex]),
      });
      return;
    }

    set({
      queue: [track],
      queueIndex: 0,
      ...trackActivationState(track),
    });
  },

  playNow: (track, queue) => {
    if (queue && queue.length > 0) {
      const nextQueue = [...queue];
      let index = nextQueue.findIndex((item) => item.id === track.id);
      if (index === -1) {
        nextQueue.unshift(track);
        index = 0;
      }
      set({
        queue: nextQueue,
        queueIndex: index,
        ...trackActivationState(nextQueue[index]),
      });
      return;
    }

    set({
      queue: [track],
      queueIndex: 0,
      ...trackActivationState(track),
    });
  },

  playQueueIndex: (index) => {
    const { queue } = get();
    if (index < 0 || index >= queue.length) {
      return;
    }
    set({
      queueIndex: index,
      ...trackActivationState(queue[index]),
    });
  },

  enqueue: (track) => {
    set((state) => ({
      queue: [...state.queue, track],
    }));
  },

  playNext: (track) => {
    set((state) => {
      const nextQueue = [...state.queue];
      const insertAt = state.queueIndex >= 0 ? state.queueIndex + 1 : 0;
      nextQueue.splice(insertAt, 0, track);
      return { queue: nextQueue };
    });
  },

  removeFromQueue: (index) => {
    const { queue, queueIndex, isPlaying } = get();
    if (index < 0 || index >= queue.length) {
      return;
    }

    const nextQueue = queue.filter((_, idx) => idx !== index);
    if (nextQueue.length === 0) {
      set({
        queue: [],
        queueIndex: -1,
        currentTrack: null,
        isPlaying: false,
        currentTime: 0,
        duration: 0,
        seekRequest: null,
        playbackError: null,
      });
      return;
    }

    if (index < queueIndex) {
      set({
        queue: nextQueue,
        queueIndex: queueIndex - 1,
      });
      return;
    }

    if (index === queueIndex) {
      const nextIndex = Math.min(index, nextQueue.length - 1);
      const nextTrack = nextQueue[nextIndex];
      set({
        queue: nextQueue,
        queueIndex: nextIndex,
        ...trackActivationState(nextTrack),
        isPlaying,
      });
      return;
    }

    set({ queue: nextQueue });
  },

  reorderQueue: (fromIndex, toIndex) => {
    const { queue, queueIndex } = get();
    if (
      fromIndex < 0 ||
      fromIndex >= queue.length ||
      toIndex < 0 ||
      toIndex >= queue.length ||
      fromIndex === toIndex
    ) {
      return;
    }

    const nextQueue = [...queue];
    const [moved] = nextQueue.splice(fromIndex, 1);
    nextQueue.splice(toIndex, 0, moved);

    let nextIndex = queueIndex;
    if (queueIndex === fromIndex) {
      nextIndex = toIndex;
    } else if (fromIndex < queueIndex && toIndex >= queueIndex) {
      nextIndex = queueIndex - 1;
    } else if (fromIndex > queueIndex && toIndex <= queueIndex) {
      nextIndex = queueIndex + 1;
    }

    set({
      queue: nextQueue,
      queueIndex: nextIndex,
    });
  },

  clearQueue: () => {
    set({
      queue: [],
      queueIndex: -1,
      currentTrack: null,
      isPlaying: false,
      currentTime: 0,
      duration: 0,
      seekRequest: null,
      playbackError: null,
      playbackMode: "audio",
      fallbackReason: null,
    });
  },

  toggleShuffle: () => set((state) => ({ isShuffled: !state.isShuffled })),

  cycleRepeatMode: () =>
    set((state) => ({
      repeatMode: NEXT_REPEAT_MODE[state.repeatMode],
    })),

  nextTrack: (options) => {
    const { queue, queueIndex, isShuffled, repeatMode, currentTrack, seekRequest } = get();
    if (queue.length === 0) {
      if (options?.fromEnded) {
        set({ isPlaying: false });
      }
      return;
    }

    if (options?.fromEnded && repeatMode === "one" && currentTrack) {
      const nextSeq = (seekRequest?.seq ?? 0) + 1;
      set({
        currentTime: 0,
        seekRequest: { time: 0, seq: nextSeq },
        isPlaying: true,
        playbackError: null,
      });
      return;
    }

    if (isShuffled && queue.length > 1) {
      const targetIndex = pickShuffledIndex(queue.length, queueIndex);
      set({
        queueIndex: targetIndex,
        ...trackActivationState(queue[targetIndex]),
      });
      return;
    }

    if (queueIndex < queue.length - 1) {
      const targetIndex = queueIndex + 1;
      set({
        queueIndex: targetIndex,
        ...trackActivationState(queue[targetIndex]),
      });
      return;
    }

    if (repeatMode === "all") {
      const targetTrack = queue[0];
      if (queue.length === 1) {
        const nextSeq = (seekRequest?.seq ?? 0) + 1;
        set({
          queueIndex: 0,
          currentTrack: targetTrack,
          currentTime: 0,
          seekRequest: { time: 0, seq: nextSeq },
          isPlaying: true,
          playbackError: null,
        });
      } else {
        set({
          queueIndex: 0,
          ...trackActivationState(targetTrack),
        });
      }
      return;
    }

    set({ isPlaying: false });
  },

  prevTrack: () => {
    const { queue, queueIndex, currentTime, isShuffled, repeatMode, currentTrack, seekRequest } =
      get();
    if (queue.length === 0 || !currentTrack) {
      return;
    }

    if (currentTime > 3) {
      const nextSeq = (seekRequest?.seq ?? 0) + 1;
      set({
        currentTime: 0,
        seekRequest: { time: 0, seq: nextSeq },
        isPlaying: true,
        playbackError: null,
      });
      return;
    }

    if (isShuffled && queue.length > 1) {
      const targetIndex = pickShuffledIndex(queue.length, queueIndex);
      set({
        queueIndex: targetIndex,
        ...trackActivationState(queue[targetIndex]),
      });
      return;
    }

    if (queueIndex > 0) {
      const targetIndex = queueIndex - 1;
      set({
        queueIndex: targetIndex,
        ...trackActivationState(queue[targetIndex]),
      });
      return;
    }

    if (repeatMode === "all" && queue.length > 1) {
      const targetIndex = queue.length - 1;
      set({
        queueIndex: targetIndex,
        ...trackActivationState(queue[targetIndex]),
      });
      return;
    }

    const nextSeq = (seekRequest?.seq ?? 0) + 1;
    set({
      currentTime: 0,
      seekRequest: { time: 0, seq: nextSeq },
      isPlaying: true,
      playbackError: null,
    });
  },

  handleTrackEnded: () => {
    get().nextTrack({ fromEnded: true });
  },

  setVolume: (volume) => {
    const safe = Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 1;
    set((state) => ({
      volume: safe,
      isMuted: safe > 0 ? false : state.isMuted,
    }));
  },

  toggleMute: () => set((state) => ({ isMuted: !state.isMuted })),

  toggleQueue: () => set((state) => ({ isQueueOpen: !state.isQueueOpen })),
  setQueueOpen: (open) => set({ isQueueOpen: open }),
  openPlayerSheet: () => set({ isPlayerSheetOpen: true }),
  closePlayerSheet: () => set({ isPlayerSheetOpen: false }),
  setPlayerSheetOpen: (open) => set({ isPlayerSheetOpen: open }),

  togglePlayPause: () => {
    const { currentTrack, isPlaying } = get();
    if (!currentTrack) {
      return;
    }
    set({ isPlaying: !isPlaying, playbackError: null });
  },

  pause: () => set({ isPlaying: false }),

  resume: () => {
    if (!get().currentTrack) {
      return;
    }
    set({ isPlaying: true, playbackError: null });
  },

  seekTo: (seconds) => {
    const { duration, seekRequest } = get();
    const safeInput = Number.isFinite(seconds) ? seconds : 0;
    const clamped =
      duration > 0 ? Math.min(Math.max(0, safeInput), duration) : Math.max(0, safeInput);
    const nextSeq = (seekRequest?.seq ?? 0) + 1;
    set({
      currentTime: clamped,
      seekRequest: { time: clamped, seq: nextSeq },
    });
  },

  syncProgress: (currentTime, duration) => {
    const safeTime = Number.isFinite(currentTime) && currentTime >= 0 ? currentTime : 0;
    set((state) => ({
      currentTime: safeTime,
      duration:
        typeof duration === "number" && Number.isFinite(duration) && duration > 0
          ? duration
          : state.duration,
    }));
  },

  setIsPlaying: (playing) => set({ isPlaying: playing }),

  setPlaybackError: (message) =>
    set((state) => ({
      playbackError: message,
      isPlaying: message ? false : state.isPlaying,
    })),

  activateIframeFallback: (reason) => {
    const current = get().currentTrack;
    if (!current || current.sourceType !== "youtube" || !current.sourceId) {
      return;
    }
    set({
      playbackMode: "youtube_iframe",
      fallbackReason: reason?.trim() || "Đang phát qua trình phát dự phòng YouTube",
      playbackError: null,
      isPlaying: true,
    });
  },

  reset: () => set({ ...initialState }),
}));
