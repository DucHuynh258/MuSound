"use client";

import { useEffect, useRef } from "react";
import {
  handlePlayerShortcutKeyDown,
  resolvePlayerEscapeAction,
  type ShortcutTargetLike,
} from "../lib/playerShortcuts";
import { useLyricsStore } from "../store/lyricsStore";
import { usePlayerStore } from "../store/playerStore";
import { useSleepTimerStore } from "../store/sleepTimerStore";
import { DESKTOP_MEDIA_QUERY } from "./useDialogA11y";

export interface UsePlayerShortcutsOptions {
  onRequestSearchTab?: () => void;
}

function findSearchInput(): HTMLInputElement | null {
  if (typeof document === "undefined") {
    return null;
  }
  return document.querySelector<HTMLInputElement>(
    '#musound-search-input, [data-search-input="true"]'
  );
}

export function usePlayerShortcuts(options?: UsePlayerShortcutsOptions) {
  const onRequestSearchTabRef = useRef(options?.onRequestSearchTab);
  onRequestSearchTabRef.current = options?.onRequestSearchTab;

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const state = usePlayerStore.getState();

      handlePlayerShortcutKeyDown(
        {
          key: event.key,
          code: event.code,
          ctrlKey: event.ctrlKey,
          metaKey: event.metaKey,
          altKey: event.altKey,
          target: event.target as ShortcutTargetLike | null,
          preventDefault: () => event.preventDefault(),
        },
        {
          currentTime: state.currentTime,
          volume: state.volume,
          togglePlayPause: state.togglePlayPause,
          seekTo: state.seekTo,
          setVolume: state.setVolume,
          toggleMute: state.toggleMute,
          focusSearch: () => {
            const existing = findSearchInput();
            if (existing) {
              existing.focus();
              existing.select?.();
              return;
            }
            if (onRequestSearchTabRef.current) {
              onRequestSearchTabRef.current();
              window.requestAnimationFrame(() => {
                const input = findSearchInput();
                input?.focus();
                input?.select?.();
              });
            }
          },
          onEscape: () => {
            const isDesktopViewport =
              typeof window !== "undefined" && typeof window.matchMedia === "function"
                ? window.matchMedia(DESKTOP_MEDIA_QUERY).matches
                : true;
            const action = resolvePlayerEscapeAction({
              isSleepTimerOpen: useSleepTimerStore.getState().isOpen,
              isNowPlayingOpen: state.isNowPlayingOpen,
              isPlayerSheetOpen: state.isPlayerSheetOpen,
              isLyricsOpen: useLyricsStore.getState().isOpen,
              isQueueOpen: state.isQueueOpen,
              isDesktopViewport,
            });
            if (action === "close-sleep-timer") {
              useSleepTimerStore.getState().setOpen(false);
            } else if (action === "close-now-playing") {
              state.closeNowPlaying();
            } else if (action === "close-player-sheet") {
              state.closePlayerSheet();
            } else if (action === "close-lyrics") {
              useLyricsStore.getState().setOpen(false);
            } else if (action === "close-queue") {
              state.setQueueOpen(false);
            }
          },
        }
      );
    }

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);
}
