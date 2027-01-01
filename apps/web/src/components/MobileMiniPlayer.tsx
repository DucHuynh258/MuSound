"use client";

import { AlertCircle, Moon, Pause, Play, SkipForward } from "lucide-react";
import { formatSleepTimerRemaining } from "../lib/sleepTimer";
import { usePlayerStore } from "../store/playerStore";
import { useSleepTimerStore } from "../store/sleepTimerStore";
import { TrackArtwork } from "./TrackArtwork";

interface MobileMiniPlayerProps {
  isCollapsed?: boolean;
}

function MobileMiniProgressBar() {
  const currentTrack = usePlayerStore((state) => state.currentTrack);
  const currentTime = usePlayerStore((state) => state.currentTime);
  const duration = usePlayerStore((state) => state.duration);

  const effectiveDuration = duration > 0 ? duration : currentTrack?.durationSec ?? 0;
  if (!currentTrack || effectiveDuration <= 0) {
    return null;
  }

  const progressPercent = Math.min(
    100,
    Math.max(0, (currentTime / effectiveDuration) * 100)
  );

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-[26px] bottom-0 h-[2px] overflow-hidden rounded-full bg-[var(--fill-subtle)]"
    >
      <div
        className="h-full bg-[var(--accent)] transition-[width] duration-200"
        style={{ width: `${progressPercent}%` }}
      />
    </div>
  );
}

export function MobileMiniPlayer({ isCollapsed = false }: MobileMiniPlayerProps) {
  const currentTrack = usePlayerStore((state) => state.currentTrack);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const playbackError = usePlayerStore((state) => state.playbackError);
  const queue = usePlayerStore((state) => state.queue);
  const togglePlayPause = usePlayerStore((state) => state.togglePlayPause);
  const nextTrack = usePlayerStore((state) => state.nextTrack);
  const openPlayerSheet = usePlayerStore((state) => state.openPlayerSheet);
  const sleepMode = useSleepTimerStore((state) => state.mode);
  const sleepRemainingMs = useSleepTimerStore((state) => state.remainingMs);

  return (
    <>
      {playbackError ? (
        <div
          role="alert"
          className={`apple-dock-glass pointer-events-auto absolute inset-x-0 flex items-center justify-center gap-1.5 rounded-full px-3.5 py-1.5 text-[11px] font-medium text-[var(--danger-text)] transition-[bottom,opacity] duration-300 ease-out ${
            isCollapsed
              ? "bottom-[calc(var(--dock-mini-h)+8px)]"
              : "bottom-[calc(var(--dock-mini-h)+var(--dock-tab-h)+var(--dock-gap)+8px)]"
          }`}
        >
          <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate">{playbackError}</span>
        </div>
      ) : null}

      <section
        aria-label="Trình phát thu gọn"
        data-player-dock-target="mobile"
        data-collapsed={isCollapsed ? "true" : "false"}
        className="apple-dock-glass apple-dock-mini pointer-events-auto overflow-hidden rounded-full"
      >
        <div className="apple-dock-mini-inner flex h-full items-center gap-1">
          <button
            type="button"
            onClick={openPlayerSheet}
            aria-label={
              currentTrack
                ? `Mở trình phát toàn màn hình: ${currentTrack.title}`
                : "Mở trình phát toàn màn hình"
            }
            className="apple-press-subtle flex h-full min-h-[44px] min-w-0 flex-1 items-center gap-2.5 rounded-full pl-[18px] text-left"
          >
            <span data-player-artwork-target="mobile" className="inline-flex shrink-0 rounded-lg">
              <TrackArtwork
                track={currentTrack}
                isPlaying={isPlaying}
                sizeClass="h-9 w-9"
                iconSizeClass="h-4 w-4"
                roundedClass="rounded-lg"
                quality="standard"
                priority
              />
            </span>
            <div className="min-w-0 flex-1">
              <p
                data-player-title-target="mobile"
                className="truncate text-[13.5px] font-semibold leading-tight text-[var(--label)]"
              >
                {currentTrack ? currentTrack.title : "Chưa phát bài hát"}
              </p>
              <p className="apple-dock-mini-subtitle truncate text-[11.5px] leading-tight text-[var(--label-2)]">
                {currentTrack
                  ? `${currentTrack.artist} · ${isPlaying ? "Đang phát" : "Tạm dừng"}`
                  : "Nhấn để mở trình phát"}
                {sleepMode !== "off" ? (
                  <span className="ml-1.5 inline-flex items-center gap-0.5 align-middle font-semibold text-[var(--accent-text)] tabular-nums">
                    <Moon className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                    {sleepMode === "countdown"
                      ? formatSleepTimerRemaining(sleepRemainingMs)
                      : "Hết bài"}
                  </span>
                ) : null}
              </p>
            </div>
          </button>

          <div className="flex shrink-0 items-center">
            <button
              type="button"
              data-player-play-target="mobile"
              onClick={togglePlayPause}
              disabled={!currentTrack}
              aria-label={isPlaying ? "Tạm dừng" : "Phát nhạc"}
              className="apple-press flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-[var(--label)] hover:bg-[var(--fill-subtle)] disabled:cursor-not-allowed disabled:opacity-40"
            >
              {isPlaying ? (
                <Pause className="h-[19px] w-[19px] fill-current" aria-hidden="true" />
              ) : (
                <Play
                  className="h-[19px] w-[19px] translate-x-[0.5px] fill-current"
                  aria-hidden="true"
                />
              )}
            </button>

            <div className="apple-dock-skip-btn" aria-hidden={isCollapsed || undefined}>
              <button
                type="button"
                data-player-next-target="mobile"
                onClick={() => nextTrack()}
                tabIndex={isCollapsed ? -1 : 0}
                disabled={isCollapsed || (queue.length === 0 && !currentTrack)}
                aria-label="Bài tiếp theo"
                className="apple-press flex h-11 w-10 min-h-[44px] items-center justify-center rounded-full text-[var(--label)] hover:bg-[var(--fill-subtle)] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <SkipForward className="h-[18px] w-[18px] fill-current" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>

        <MobileMiniProgressBar />
      </section>
    </>
  );
}
