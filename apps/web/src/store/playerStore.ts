"use client";

import type { Track } from "@musound/shared";
import { create } from "zustand";

export type PlaybackMode = "audio" | "youtube_iframe";

export interface SeekRequest {
  time: number;
  seq: number;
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
  playTrack: (track: Track) => void;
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
};

export const usePlayerStore = create<PlayerState>((set, get) => ({
  ...initialState,

  playTrack: (track) => {
    const current = get().currentTrack;
    if (current?.id === track.id) {
      set({
        isPlaying: true,
        playbackError: null,
        playbackMode: "audio",
        fallbackReason: null,
      });
      return;
    }
    set({
      currentTrack: track,
      isPlaying: true,
      currentTime: 0,
      duration: track.durationSec > 0 ? track.durationSec : 0,
      seekRequest: null,
      playbackError: null,
      playbackMode: "audio",
      fallbackReason: null,
    });
  },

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
