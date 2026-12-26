"use client";

import {
  type KeyboardEvent,
  type PointerEvent,
  useMemo,
  useRef,
  useState,
} from "react";
import { formatDuration } from "../lib/format";
import { clamp01, getRatioFromClientX } from "../lib/slider";
import { generateTrackWaveform } from "../lib/waveform";
import { usePlayerStore } from "../store/playerStore";

export interface WaveformScrubberProps {
  trackId?: string | null;
  currentTime: number;
  duration: number;
  onSeek: (timeSec: number) => void;
  theme?: "adaptive" | "immersive";
  timeDisplay?: "total" | "remaining";
  showTimes?: boolean;
  timeLayout?: "inline" | "stacked";
  size?: "compact" | "comfortable";
  barCount?: number;
  disabled?: boolean;
  className?: string;
}

const KEYBOARD_SEEK_STEP_SEC = 5;
const TOOLTIP_EDGE_INSET_PX = 26;

export function WaveformScrubber({
  trackId = null,
  currentTime,
  duration,
  onSeek,
  theme = "adaptive",
  timeDisplay = "total",
  showTimes = true,
  timeLayout = "inline",
  size,
  barCount = 56,
  disabled = false,
  className = "",
}: WaveformScrubberProps) {
  const [isHovered, setIsHovered] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [hoverRatio, setHoverRatio] = useState<number | null>(null);
  const [dragRatio, setDragRatio] = useState<number | null>(null);
  const [containerWidth, setContainerWidth] = useState(0);
  const activePointerIdRef = useRef<number | null>(null);

  const resolvedSize = size ?? (timeLayout === "stacked" ? "comfortable" : "compact");
  const safeDuration = Number.isFinite(duration) && duration > 0 ? duration : 0;
  const safeCurrentTime =
    safeDuration > 0 && Number.isFinite(currentTime)
      ? Math.min(safeDuration, Math.max(0, currentTime))
      : 0;
  const isDisabled = disabled || safeDuration <= 0;

  const bars = useMemo(
    () => generateTrackWaveform(trackId ?? "default-track", barCount),
    [trackId, barCount],
  );

  const playedRatio = safeDuration > 0 ? clamp01(safeCurrentTime / safeDuration) : 0;
  const isExpanded = !isDisabled && (isHovered || isDragging || isFocused);
  const pointerRatio = isDragging && dragRatio !== null ? dragRatio : hoverRatio;
  const tooltipRatio = !isDisabled && (isHovered || isDragging) ? pointerRatio : null;
  const displayedTime =
    isDragging && dragRatio !== null ? dragRatio * safeDuration : safeCurrentTime;

  const elapsedLabel = formatDuration(displayedTime);
  const rightLabel =
    timeDisplay === "remaining"
      ? safeDuration > 0
        ? `-${formatDuration(Math.max(0, safeDuration - displayedTime))}`
        : "0:00"
      : formatDuration(safeDuration);

  const palette =
    theme === "immersive"
      ? {
          pillTrack: "rgba(255, 255, 255, 0.24)",
          played: "rgba(255, 255, 255, 0.96)",
          preview: "rgba(255, 255, 255, 0.56)",
          unplayed: "rgba(255, 255, 255, 0.22)",
          timeColor: "rgba(255, 255, 255, 0.78)",
          tooltipClass: "apple-glass-clear text-white",
          focusOutlineClass: "focus-visible:outline-white/85",
        }
      : {
          pillTrack: "rgba(120, 120, 128, 0.24)",
          played: "var(--accent-fill)",
          preview: "rgba(250, 45, 72, 0.48)",
          unplayed: "rgba(120, 120, 128, 0.28)",
          timeColor: "var(--label-2)",
          tooltipClass: "apple-glass text-[var(--label)]",
          focusOutlineClass: "focus-visible:outline-[var(--accent)]",
        };

  const tooltipLeftStyle =
    tooltipRatio === null
      ? undefined
      : containerWidth > 0
        ? containerWidth <= TOOLTIP_EDGE_INSET_PX * 2
          ? `${containerWidth / 2}px`
          : `${Math.min(
              containerWidth - TOOLTIP_EDGE_INSET_PX,
              Math.max(TOOLTIP_EDGE_INSET_PX, tooltipRatio * containerWidth),
            )}px`
        : `clamp(${TOOLTIP_EDGE_INSET_PX}px, ${tooltipRatio * 100}%, calc(100% - ${TOOLTIP_EDGE_INSET_PX}px))`;

  const commitSeek = (timeSec: number) => {
    if (isDisabled) {
      return;
    }
    const clamped = Math.min(safeDuration, Math.max(0, timeSec));
    onSeek(clamped);
  };

  const handlePointerEnter = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse") {
      setIsHovered(true);
      const { ratio, width } = getRatioFromClientX(event.currentTarget, event.clientX);
      setContainerWidth(width);
      if (!isDisabled) {
        setHoverRatio(ratio);
      }
    }
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (isDisabled) {
      return;
    }
    const { ratio, width } = getRatioFromClientX(event.currentTarget, event.clientX);
    setContainerWidth(width);
    if (event.pointerType === "mouse" || activePointerIdRef.current === event.pointerId) {
      setHoverRatio(ratio);
    }
    if (isDragging && activePointerIdRef.current === event.pointerId) {
      setDragRatio(ratio);
    }
  };

  const handlePointerLeave = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse") {
      setIsHovered(false);
      if (!isDragging) {
        setHoverRatio(null);
      }
    }
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (isDisabled) {
      return;
    }
    if (event.pointerType === "mouse" && event.button !== 0) {
      return;
    }
    const { ratio, width } = getRatioFromClientX(event.currentTarget, event.clientX);
    setContainerWidth(width);
    activePointerIdRef.current = event.pointerId;
    setIsDragging(true);
    setDragRatio(ratio);
    setHoverRatio(ratio);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Ignore environments where pointer capture is unavailable
    }
  };

  const finishPointerDrag = (event: PointerEvent<HTMLDivElement>, shouldCommit: boolean) => {
    if (activePointerIdRef.current !== event.pointerId) {
      return;
    }
    const { ratio, width } = getRatioFromClientX(event.currentTarget, event.clientX);
    setContainerWidth(width);
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Ignore environments where pointer capture is unavailable
    }
    activePointerIdRef.current = null;
    setIsDragging(false);
    setDragRatio(null);
    if (event.pointerType !== "mouse") {
      setIsHovered(false);
      setHoverRatio(null);
    } else {
      setHoverRatio(ratio);
    }
    if (shouldCommit) {
      commitSeek(ratio * safeDuration);
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (isDisabled) {
      return;
    }
    switch (event.key) {
      case "ArrowRight":
      case "ArrowUp":
        event.preventDefault();
        commitSeek(safeCurrentTime + KEYBOARD_SEEK_STEP_SEC);
        break;
      case "ArrowLeft":
      case "ArrowDown":
        event.preventDefault();
        commitSeek(safeCurrentTime - KEYBOARD_SEEK_STEP_SEC);
        break;
      case "Home":
        event.preventDefault();
        commitSeek(0);
        break;
      case "End":
        event.preventDefault();
        commitSeek(safeDuration);
        break;
      default:
        break;
    }
  };

  const hitHeightClass = resolvedSize === "comfortable" ? "h-11" : "h-7";
  const waveHeightClass = resolvedSize === "comfortable" ? "h-8" : "h-6";
  const minBarRatio =
    isExpanded && pointerRatio !== null ? Math.min(playedRatio, pointerRatio) : playedRatio;
  const maxBarRatio =
    isExpanded && pointerRatio !== null ? Math.max(playedRatio, pointerRatio) : playedRatio;

  const sliderElement = (
    <div
      role="slider"
      tabIndex={isDisabled ? -1 : 0}
      aria-label="Tua thời gian phát"
      aria-disabled={isDisabled || undefined}
      aria-valuemin={0}
      aria-valuemax={safeDuration}
      aria-valuenow={Math.round(displayedTime)}
      aria-valuetext={`${elapsedLabel} trên ${formatDuration(safeDuration)}`}
      onPointerEnter={handlePointerEnter}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      onPointerDown={handlePointerDown}
      onPointerUp={(event) => finishPointerDrag(event, true)}
      onPointerCancel={(event) => finishPointerDrag(event, false)}
      onKeyDown={handleKeyDown}
      onFocus={(event) => {
        if (event.currentTarget.matches(":focus-visible")) {
          setIsFocused(true);
        }
      }}
      onBlur={() => setIsFocused(false)}
      className={`relative w-full min-w-0 select-none touch-none rounded-md outline-none focus-visible:outline-2 focus-visible:outline-offset-2 ${hitHeightClass} ${palette.focusOutlineClass} ${
        isDisabled ? "cursor-not-allowed opacity-40" : "cursor-pointer"
      } ${timeLayout === "inline" ? "flex-1" : ""}`}
    >
      {/* Floating pointer-following timestamp tooltip */}
      {tooltipRatio !== null && tooltipLeftStyle ? (
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute bottom-full z-10 mb-1.5 -translate-x-1/2 whitespace-nowrap rounded-lg px-2 py-0.5 text-[11px] font-semibold tabular-nums ${palette.tooltipClass}`}
          style={{ left: tooltipLeftStyle }}
        >
          {formatDuration(tooltipRatio * safeDuration)}
        </div>
      ) : null}

      {/* Resting 4px minimal pill track */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-1/2 h-1 overflow-hidden rounded-full"
        style={{
          backgroundColor: palette.pillTrack,
          opacity: isExpanded ? 0 : 1,
          transform: `translateY(-50%) scaleY(${isExpanded ? 0.5 : 1})`,
          transition:
            "opacity var(--duration-fast) var(--ease-apple), transform var(--duration-normal) var(--ease-apple)",
        }}
      >
        <div
          className="h-full rounded-full"
          style={{
            width: `${playedRatio * 100}%`,
            backgroundColor: palette.played,
          }}
        />
      </div>

      {/* Expanded 3-tone organic waveform bars */}
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute inset-x-0 top-1/2 flex items-center gap-[2px] ${waveHeightClass}`}
        style={{
          opacity: isExpanded ? 1 : 0,
          transform: `translateY(-50%) scaleY(${isExpanded ? 1 : 0.18})`,
          transition:
            "opacity var(--duration-fast) var(--ease-apple), transform var(--duration-normal) var(--ease-apple)",
        }}
      >
        {bars.map((amplitude, index) => {
          const barRatio = bars.length <= 1 ? (playedRatio > 0 ? 0 : 1) : (index + 0.5) / bars.length;
          let barColor = palette.unplayed;
          if (barRatio <= minBarRatio) {
            barColor = palette.played;
          } else if (isExpanded && pointerRatio !== null && barRatio <= maxBarRatio) {
            barColor = palette.preview;
          }

          return (
            <span
              key={index}
              className="flex-1 rounded-full"
              style={{
                height: `${Math.round(amplitude * 100)}%`,
                backgroundColor: barColor,
                transition: "background-color 90ms var(--ease-apple)",
              }}
            />
          );
        })}
      </div>
    </div>
  );

  if (!showTimes) {
    return <div className={`w-full min-w-0 ${className}`}>{sliderElement}</div>;
  }

  if (timeLayout === "stacked") {
    return (
      <div className={`w-full min-w-0 ${className}`}>
        {sliderElement}
        <div
          className="mt-0.5 flex items-center justify-between text-[12px] tabular-nums"
          style={{ color: palette.timeColor }}
        >
          <span>{elapsedLabel}</span>
          <span>{rightLabel}</span>
        </div>
      </div>
    );
  }

  return (
    <div className={`flex w-full min-w-0 items-center gap-2 ${className}`}>
      <span
        className="w-10 shrink-0 text-right text-[11px] tabular-nums"
        style={{ color: palette.timeColor }}
      >
        {elapsedLabel}
      </span>
      {sliderElement}
      <span
        className="w-11 shrink-0 text-left text-[11px] tabular-nums"
        style={{ color: palette.timeColor }}
      >
        {rightLabel}
      </span>
    </div>
  );
}

export type ConnectedWaveformScrubberProps = Omit<
  WaveformScrubberProps,
  "trackId" | "currentTime" | "duration" | "onSeek" | "disabled"
>;

export function ConnectedWaveformScrubber(props: ConnectedWaveformScrubberProps) {
  const currentTrack = usePlayerStore((state) => state.currentTrack);
  const currentTime = usePlayerStore((state) => state.currentTime);
  const duration = usePlayerStore((state) => state.duration);
  const seekTo = usePlayerStore((state) => state.seekTo);

  const effectiveDuration = duration > 0 ? duration : currentTrack?.durationSec ?? 0;

  return (
    <WaveformScrubber
      {...props}
      trackId={currentTrack?.id}
      currentTime={currentTime}
      duration={effectiveDuration}
      onSeek={seekTo}
      disabled={!currentTrack || effectiveDuration <= 0}
    />
  );
}
