"use client";

import { create } from "zustand";
import {
  SLEEP_TIMER_EXTEND_MINUTES,
  SLEEP_TIMER_MAX_CUSTOM_MINUTES,
  SLEEP_TIMER_MIN_CUSTOM_MINUTES,
  type SleepTimerMode,
  computeRemainingMs,
  computeSleepFadeGain,
} from "../lib/sleepTimer";

const MAX_DURATION_MS = SLEEP_TIMER_MAX_CUSTOM_MINUTES * 60_000;

interface SleepTimerState {
  mode: SleepTimerMode;
  endsAtMs: number | null;
  remainingMs: number;
  totalDurationMs: number;
  fadeGain: number;
  isOpen: boolean;

  setCountdownMinutes: (minutes: number, nowMs?: number) => void;
  extendCountdownMinutes: (minutes?: number, nowMs?: number) => void;
  setEndOfTrack: () => void;
  cancel: () => void;
  tick: (nowMs?: number, isPlaying?: boolean) => { expired: boolean };
  consumeEndOfTrack: () => boolean;
  setOpen: (open: boolean) => void;
  toggleOpen: () => void;
  reset: () => void;
}

const OFF_TIMER_STATE = {
  mode: "off" as SleepTimerMode,
  endsAtMs: null as number | null,
  remainingMs: 0,
  totalDurationMs: 0,
  fadeGain: 1,
};

export const useSleepTimerStore = create<SleepTimerState>((set, get) => ({
  ...OFF_TIMER_STATE,
  isOpen: false,

  setCountdownMinutes: (minutes, nowMs = Date.now()) => {
    const clamped = Math.min(
      SLEEP_TIMER_MAX_CUSTOM_MINUTES,
      Math.max(SLEEP_TIMER_MIN_CUSTOM_MINUTES, Math.round(minutes))
    );
    const durationMs = clamped * 60_000;
    set({
      mode: "countdown",
      endsAtMs: nowMs + durationMs,
      remainingMs: durationMs,
      totalDurationMs: durationMs,
      fadeGain: 1,
    });
  },

  extendCountdownMinutes: (minutes = SLEEP_TIMER_EXTEND_MINUTES, nowMs = Date.now()) => {
    const { mode, endsAtMs, totalDurationMs } = get();
    if (mode !== "countdown" || endsAtMs === null) {
      return;
    }
    const currentRemaining = computeRemainingMs(endsAtMs, nowMs);
    const nextRemaining = Math.min(MAX_DURATION_MS, currentRemaining + minutes * 60_000);
    set({
      endsAtMs: nowMs + nextRemaining,
      remainingMs: nextRemaining,
      totalDurationMs: Math.max(totalDurationMs, nextRemaining),
      fadeGain: computeSleepFadeGain("countdown", nextRemaining, false),
    });
  },

  setEndOfTrack: () => {
    set({
      mode: "end_of_track",
      endsAtMs: null,
      remainingMs: 0,
      totalDurationMs: 0,
      fadeGain: 1,
    });
  },

  cancel: () => {
    set(OFF_TIMER_STATE);
  },

  tick: (nowMs = Date.now(), isPlaying = true) => {
    const state = get();
    if (state.mode !== "countdown" || state.endsAtMs === null) {
      return { expired: false };
    }
    const remaining = computeRemainingMs(state.endsAtMs, nowMs);
    if (remaining <= 0) {
      set(OFF_TIMER_STATE);
      return { expired: true };
    }
    const fadeGain = computeSleepFadeGain("countdown", remaining, isPlaying);
    if (
      Math.ceil(remaining / 1000) !== Math.ceil(state.remainingMs / 1000) ||
      Math.abs(fadeGain - state.fadeGain) >= 0.005
    ) {
      set({ remainingMs: remaining, fadeGain });
    }
    return { expired: false };
  },

  consumeEndOfTrack: () => {
    if (get().mode !== "end_of_track") {
      return false;
    }
    set(OFF_TIMER_STATE);
    return true;
  },

  setOpen: (open) => set({ isOpen: open }),
  toggleOpen: () => set((state) => ({ isOpen: !state.isOpen })),
  reset: () => set({ ...OFF_TIMER_STATE, isOpen: false }),
}));
