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

type ControlTheme = "adaptive" | "immersive";

interface ShuffleButtonProps {
  isShuffled: boolean;
  onClick: () => void;
  sizeClass: string;
  theme?: ControlTheme;
}

export function ShuffleToggleButton({
  isShuffled,
  onClick,
  sizeClass,
  theme = "adaptive",
}: ShuffleButtonProps) {
  const isImmersive = theme === "immersive";
  const activeColor = isImmersive ? "#ff99ac" : "var(--accent-text)";
  const inactiveColor = isImmersive ? "rgba(255, 255, 255, 0.84)" : "var(--label-2)";
  const activeBg = isImmersive ? "rgba(255, 255, 255, 0.16)" : "var(--fill-subtle)";

  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={isShuffled}
      aria-label={isShuffled ? "Tắt phát ngẫu nhiên" : "Bật phát ngẫu nhiên"}
      className={`apple-press relative flex cursor-pointer flex-col items-center justify-center rounded-full ${
        isImmersive
          ? "hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/85"
          : "hover:bg-[var(--fill-subtle)]"
      } ${sizeClass}`}
      style={{
        color: isShuffled ? activeColor : inactiveColor,
        backgroundColor: isShuffled ? activeBg : "transparent",
      }}
    >
      <Shuffle className="h-4 w-4" aria-hidden="true" />
      {isShuffled ? (
        <span
          aria-hidden="true"
          className="absolute bottom-1 h-1 w-1 rounded-full"
          style={{ backgroundColor: activeColor }}
        />
      ) : null}
    </button>
  );
}

interface RepeatButtonProps {
  repeatMode: RepeatMode;
  onClick: () => void;
  sizeClass: string;
  theme?: ControlTheme;
}

export function RepeatCycleButton({
  repeatMode,
  onClick,
  sizeClass,
  theme = "adaptive",
}: RepeatButtonProps) {
  const isActive = repeatMode !== "off";
  const isImmersive = theme === "immersive";
  const activeColor = isImmersive ? "#ff99ac" : "var(--accent-text)";
  const inactiveColor = isImmersive ? "rgba(255, 255, 255, 0.84)" : "var(--label-2)";
  const activeBg = isImmersive ? "rgba(255, 255, 255, 0.16)" : "var(--fill-subtle)";

  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={isActive}
      aria-label={getRepeatAriaLabel(repeatMode)}
      className={`apple-press relative flex cursor-pointer flex-col items-center justify-center rounded-full ${
        isImmersive
          ? "hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/85"
          : "hover:bg-[var(--fill-subtle)]"
      } ${sizeClass}`}
      style={{
        color: isActive ? activeColor : inactiveColor,
        backgroundColor: isActive ? activeBg : "transparent",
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
          className="absolute bottom-1 flex items-center justify-center text-[8px] font-bold leading-none"
          style={{ color: activeColor }}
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
  theme?: ControlTheme;
}

export function MuteToggleButton({
  isMuted,
  volume,
  onClick,
  sizeClass,
  theme = "adaptive",
}: MuteButtonProps) {
  const effectiveMuted = isMuted || volume === 0;
  const isImmersive = theme === "immersive";
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={isMuted}
      aria-label={isMuted ? "Bật âm thanh" : "Tắt tiếng"}
      className={`apple-press flex cursor-pointer items-center justify-center rounded-full ${
        isImmersive
          ? "text-white/85 hover:bg-white/15 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/85"
          : "text-[var(--label-2)] hover:bg-[var(--fill-subtle)] hover:text-[var(--label)]"
      } ${sizeClass}`}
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
