"use client";

import { AlertCircle, Pause, Play, SkipForward } from "lucide-react";
import { usePlayerStore } from "../store/playerStore";
import { TrackArtwork } from "./TrackArtwork";

export function MobileMiniPlayer() {
  const currentTrack = usePlayerStore((state) => state.currentTrack);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const currentTime = usePlayerStore((state) => state.currentTime);
  const duration = usePlayerStore((state) => state.duration);
  const playbackError = usePlayerStore((state) => state.playbackError);
  const queue = usePlayerStore((state) => state.queue);
  const togglePlayPause = usePlayerStore((state) => state.togglePlayPause);
  const nextTrack = usePlayerStore((state) => state.nextTrack);
  const openPlayerSheet = usePlayerStore((state) => state.openPlayerSheet);

  const effectiveDuration = duration > 0 ? duration : currentTrack?.durationSec ?? 0;
  const progressPercent =
    effectiveDuration > 0
      ? Math.min(100, Math.max(0, (currentTime / effectiveDuration) * 100))
      : 0;

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-16 z-20 px-3 min-[900px]:hidden">
      <section
        aria-label="Trình phát thu gọn"
        className="apple-glass pointer-events-auto relative overflow-hidden rounded-2xl px-3 py-1.5"
      >
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={openPlayerSheet}
            aria-label={
              currentTrack
                ? `Mở trình phát toàn màn hình: ${currentTrack.title}`
                : "Mở trình phát toàn màn hình"
            }
            className="apple-press-subtle flex min-h-[44px] min-w-0 flex-1 items-center gap-3 rounded-xl text-left"
          >
            <span data-player-dock-target="mobile" className="inline-flex shrink-0 rounded-lg">
              <TrackArtwork track={currentTrack} isPlaying={isPlaying} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[14px] font-semibold text-[var(--label)]">
                {currentTrack ? currentTrack.title : "Chưa phát bài hát nào"}
              </p>
              <p className="truncate text-[12px] text-[var(--label-2)]">
                {currentTrack
                  ? `${currentTrack.artist} · ${isPlaying ? "Đang phát" : "Tạm dừng"}`
                  : "Nhấn để mở trình phát"}
              </p>
            </div>
          </button>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={togglePlayPause}
              disabled={!currentTrack}
              aria-label={isPlaying ? "Tạm dừng" : "Phát nhạc"}
              className="apple-press flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-[var(--label)] hover:bg-[var(--fill-subtle)] disabled:cursor-not-allowed disabled:opacity-40"
            >
              {isPlaying ? (
                <Pause className="h-5 w-5 fill-current" aria-hidden="true" />
              ) : (
                <Play className="h-5 w-5 translate-x-[0.5px] fill-current" aria-hidden="true" />
              )}
            </button>

            <button
              type="button"
              onClick={() => nextTrack()}
              disabled={queue.length === 0 && !currentTrack}
              aria-label="Bài tiếp theo"
              className="apple-press flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-[var(--label)] hover:bg-[var(--fill-subtle)] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <SkipForward className="h-5 w-5 fill-current" aria-hidden="true" />
            </button>
          </div>
        </div>

        {playbackError ? (
          <div
            role="alert"
            className="mt-1 flex items-center gap-1.5 pb-1 text-[11px] text-[var(--danger-text)]"
          >
            <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">{playbackError}</span>
          </div>
        ) : null}

        {currentTrack && effectiveDuration > 0 ? (
          <div
            aria-hidden="true"
            className="absolute inset-x-0 bottom-0 h-0.5 bg-[var(--fill-subtle)]"
          >
            <div
              className="h-full bg-[var(--accent)] transition-[width] duration-200"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
        ) : null}
      </section>
    </div>
  );
}
