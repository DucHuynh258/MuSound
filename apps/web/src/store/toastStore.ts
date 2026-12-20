"use client";

import { create } from "zustand";

export const DEFAULT_TOAST_DURATION_MS = 2400;

export type ToastTone = "default" | "success" | "error";

export interface ToastItem {
  id: number;
  message: string;
  tone: ToastTone;
  durationMs: number;
}

export interface ShowToastOptions {
  tone?: ToastTone;
  durationMs?: number;
}

interface ToastState {
  toast: ToastItem | null;
  showToast: (message: string, options?: ShowToastOptions) => number;
  dismissToast: (id?: number) => void;
  reset: () => void;
}

let nextToastId = 0;
let dismissTimer: ReturnType<typeof setTimeout> | null = null;

function clearDismissTimer(): void {
  if (dismissTimer !== null) {
    clearTimeout(dismissTimer);
    dismissTimer = null;
  }
}

export const useToastStore = create<ToastState>((set, get) => ({
  toast: null,

  showToast: (message, options) => {
    const trimmed = message.trim();
    if (!trimmed) {
      return 0;
    }

    clearDismissTimer();

    const id = ++nextToastId;
    const tone: ToastTone = options?.tone ?? "default";
    const requestedDuration = options?.durationMs;
    const durationMs =
      typeof requestedDuration === "number" &&
      Number.isFinite(requestedDuration) &&
      requestedDuration > 0
        ? requestedDuration
        : DEFAULT_TOAST_DURATION_MS;

    set({
      toast: {
        id,
        message: trimmed,
        tone,
        durationMs,
      },
    });

    dismissTimer = setTimeout(() => {
      dismissTimer = null;
      if (get().toast?.id === id) {
        set({ toast: null });
      }
    }, durationMs);

    return id;
  },

  dismissToast: (id) => {
    const current = get().toast;
    if (id !== undefined && current?.id !== id) {
      return;
    }
    clearDismissTimer();
    set({ toast: null });
  },

  reset: () => {
    clearDismissTimer();
    nextToastId = 0;
    set({ toast: null });
  },
}));
