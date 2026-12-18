"use client";

import { AlertCircle, Disc3, Pause, Play } from "lucide-react";
import { formatDuration } from "../lib/format";
import { usePlayerStore } from "../store/playerStore";

export function NowPlayingBar() {
  const currentTrack = usePlayerStore((state) => state.currentTrack);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const currentTime = usePlayerStore((state) => state.currentTime);
  const duration = usePlayerStore((state) => state.duration);
  const playbackError = usePlayerStore((state) => state.playbackError);
  const playbackMode = usePlayerStore((state) => state.playbackMode);
  const togglePlayPause = usePlayerStore((state) => state.togglePlayPause);
  const seekTo = usePlayerStore((state) => state.seekTo);

  const effectiveDuration = duration > 0 ? duration : currentTrack?.durationSec ?? 0;
  const sliderMax = effectiveDuration > 0 ? effectiveDuration : 1;
  const sliderValue = effectiveDuration > 0 ? Math.min(currentTime, effectiveDuration) : 0;

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-16 z-20 px-3 min-[900px]:bottom-4 min-[900px]:left-64 min-[900px]:px-6">
      <section
        aria-label="Trình phát hiện tại"
        className="apple-glass pointer-events-auto mx-auto max-w-4xl rounded-2xl px-4 py-2.5"
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[var(--fill-subtle)]">
              <Disc3
                className={`h-5 w-5 ${isPlaying ? "animate-spin text-[var(--accent-text)]" : "text-[var(--label-2)]"}`}
                aria-hidden="true"
              />
            </div>

            <div className="min-w-0 flex-1">
              <p className="truncate text-[14px] font-semibold text-[var(--label)]">
                {currentTrack ? currentTrack.title : "Chưa phát bài hát nào"}
              </p>
              <p className="truncate text-[12px] text-[var(--label-2)]">
                {currentTrack
                  ? `${currentTrack.artist} · ${isPlaying ? "Đang phát" : "Tạm dừng"}${playbackMode === "youtube_iframe" ? " · Dự phòng YouTube" : ""}`
                  : "Tải lên hoặc chọn một bài hát để bắt đầu"}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={togglePlayPause}
              disabled={!currentTrack}
              aria-label={isPlaying ? "Tạm dừng" : "Phát nhạc"}
              className="flex h-11 w-11 items-center justify-center rounded-full text-[var(--label)] transition-colors hover:bg-[var(--fill-subtle)] disabled:cursor-not-allowed disabled:opacity-40 min-[900px]:h-9 min-[900px]:w-9"
            >
              {isPlaying ? (
                <Pause className="h-4 w-4 fill-current" aria-hidden="true" />
              ) : (
                <Play className="h-4 w-4 fill-current" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        <div className="mt-2 flex items-center gap-2.5">
          <span className="w-10 text-right text-[11px] tabular-nums text-[var(--label-2)]">
            {formatDuration(currentTime)}
          </span>
          <input
            type="range"
            min={0}
            max={sliderMax}
            step={0.5}
            value={sliderValue}
            disabled={!currentTrack || effectiveDuration <= 0}
            onChange={(event) => seekTo(Number(event.target.value))}
            aria-label="Tua thời gian phát"
            className="h-1.5 flex-1 cursor-pointer accent-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-40"
          />
          <span className="w-10 text-[11px] tabular-nums text-[var(--label-2)]">
            {formatDuration(effectiveDuration)}
          </span>
        </div>

        {playbackError ? (
          <div
            role="alert"
            className="mt-2 flex items-center gap-1.5 text-[12px] text-[var(--danger-text)]"
          >
            <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{playbackError}</span>
          </div>
        ) : null}
      </section>
    </div>
  );
}
