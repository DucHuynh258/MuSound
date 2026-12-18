"use client";

import { Repeat, Repeat1, Shuffle, Volume1, Volume2, VolumeX } from "lucide-react";
import type { RepeatMode } from "../store/playerStore";

export function getRepeatAriaLabel(mode: RepeatMode): string {
  switch (mode) {
    case "off":
      return "Chế độ lặp: Tắt. Nhấn để lặp tất cả";
    case "all":
      return "Chế độ lặp: Tất cả. Nhấn để lặp một bài";
    case "one":
      return "Chế độ lặp: Một bài. Nhấn để tắt lặp";
  }
}

interface ShuffleButtonProps {
  isShuffled: boolean;
  onClick: () => void;
  sizeClass: string;
}

export function ShuffleToggleButton({ isShuffled, onClick, sizeClass }: ShuffleButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={isShuffled}
      aria-label={isShuffled ? "Tắt phát ngẫu nhiên" : "Bật phát ngẫu nhiên"}
      className={`relative flex flex-col items-center justify-center rounded-full transition-colors hover:bg-[var(--fill-subtle)] ${sizeClass}`}
      style={{
        color: isShuffled ? "var(--accent-text)" : "var(--label-2)",
        backgroundColor: isShuffled ? "var(--fill-subtle)" : "transparent",
      }}
    >
      <Shuffle className="h-4 w-4" aria-hidden="true" />
      {isShuffled ? (
        <span
          aria-hidden="true"
          className="absolute bottom-1 h-1 w-1 rounded-full bg-[var(--accent-text)]"
        />
      ) : null}
    </button>
  );
}

interface RepeatButtonProps {
  repeatMode: RepeatMode;
  onClick: () => void;
  sizeClass: string;
}

export function RepeatCycleButton({ repeatMode, onClick, sizeClass }: RepeatButtonProps) {
  const isActive = repeatMode !== "off";

  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={isActive}
      aria-label={getRepeatAriaLabel(repeatMode)}
      className={`relative flex flex-col items-center justify-center rounded-full transition-colors hover:bg-[var(--fill-subtle)] ${sizeClass}`}
      style={{
        color: isActive ? "var(--accent-text)" : "var(--label-2)",
        backgroundColor: isActive ? "var(--fill-subtle)" : "transparent",
      }}
    >
      {repeatMode === "one" ? (
        <Repeat1 className="h-4 w-4" aria-hidden="true" />
      ) : (
        <Repeat className="h-4 w-4" aria-hidden="true" />
      )}
      {isActive ? (
        <span
          aria-hidden="true"
          className="absolute bottom-1 flex items-center justify-center text-[8px] font-bold leading-none text-[var(--accent-text)]"
        >
          {repeatMode === "one" ? "1" : "•"}
        </span>
      ) : null}
    </button>
  );
}

interface MuteButtonProps {
  isMuted: boolean;
  volume: number;
  onClick: () => void;
  sizeClass: string;
}

export function MuteToggleButton({ isMuted, volume, onClick, sizeClass }: MuteButtonProps) {
  const effectiveMuted = isMuted || volume === 0;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={isMuted}
      aria-label={isMuted ? "Bật âm thanh" : "Tắt tiếng"}
      className={`flex items-center justify-center rounded-full text-[var(--label-2)] transition-colors hover:bg-[var(--fill-subtle)] hover:text-[var(--label)] ${sizeClass}`}
    >
      {effectiveMuted ? (
        <VolumeX className="h-4 w-4" aria-hidden="true" />
      ) : volume < 0.5 ? (
        <Volume1 className="h-4 w-4" aria-hidden="true" />
      ) : (
        <Volume2 className="h-4 w-4" aria-hidden="true" />
      )}
    </button>
  );
}
