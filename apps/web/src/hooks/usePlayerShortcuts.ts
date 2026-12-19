"use client";

import { useEffect, useRef } from "react";
import {
  handlePlayerShortcutKeyDown,
  type ShortcutTargetLike,
} from "../lib/playerShortcuts";
import { useLyricsStore } from "../store/lyricsStore";
import { usePlayerStore } from "../store/playerStore";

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
            if (state.isPlayerSheetOpen) {
              state.closePlayerSheet();
            } else if (useLyricsStore.getState().isOpen) {
              useLyricsStore.getState().setOpen(false);
            } else if (state.isQueueOpen) {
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
