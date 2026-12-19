"use client";

import { X } from "lucide-react";
import { useLyricsStore } from "../store/lyricsStore";
import { usePlayerStore } from "../store/playerStore";
import { LyricsContent } from "./LyricsContent";

export function LyricsDrawer() {
  const isOpen = useLyricsStore((state) => state.isOpen);
  const setOpen = useLyricsStore((state) => state.setOpen);
  const currentTrack = usePlayerStore((state) => state.currentTrack);

  if (!isOpen) {
    return null;
  }

  return (
    <aside
      aria-label="Ngăn kéo lời bài hát"
      className="apple-glass fixed bottom-32 right-6 z-30 hidden max-h-[min(32rem,calc(100dvh-10rem))] w-96 flex-col overflow-hidden rounded-2xl min-[900px]:flex"
    >
      <header className="flex items-center justify-between gap-3 border-b border-[var(--separator)] px-4 py-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-[16px] font-semibold text-[var(--label)]">Lời bài hát</h2>
          {currentTrack ? (
            <p className="truncate text-[12px] text-[var(--label-2)]">
              {currentTrack.title} · {currentTrack.artist}
            </p>
          ) : null}
        </div>
        <button
          type="button"
          onClick={() => setOpen(false)}
          aria-label="Đóng lời bài hát"
          className="flex h-8 w-8 min-h-[28px] min-w-[28px] shrink-0 items-center justify-center rounded-full text-[var(--label-2)] transition-colors hover:bg-[var(--fill-subtle)] hover:text-[var(--label)]"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </header>

      <LyricsContent variant="desktop" active={isOpen} />
    </aside>
  );
}
