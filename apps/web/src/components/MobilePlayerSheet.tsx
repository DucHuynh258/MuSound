"use client";

import { AlertCircle, ChevronDown, Pause, Play, SkipBack, SkipForward } from "lucide-react";
import { type CSSProperties, useState } from "react";
import { useTrackAmbientTint } from "../hooks/useTrackAmbientTint";
import { formatDuration } from "../lib/format";
import { usePlayerStore } from "../store/playerStore";
import { LikeButton } from "./LikeButton";
import { LyricsContent } from "./LyricsContent";
import { OfflineDownloadButton } from "./OfflineDownloadButton";
import {
  MuteToggleButton,
  RepeatCycleButton,
  ShuffleToggleButton,
} from "./PlayerControlPrimitives";
import { QueueListContent } from "./QueueListContent";
import { TrackArtwork } from "./TrackArtwork";

type SheetTab = "now-playing" | "lyrics" | "queue";

export function MobilePlayerSheet() {
  const isPlayerSheetOpen = usePlayerStore((state) => state.isPlayerSheetOpen);
  const closePlayerSheet = usePlayerStore((state) => state.closePlayerSheet);

  const currentTrack = usePlayerStore((state) => state.currentTrack);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const currentTime = usePlayerStore((state) => state.currentTime);
  const duration = usePlayerStore((state) => state.duration);
  const playbackError = usePlayerStore((state) => state.playbackError);
  const queue = usePlayerStore((state) => state.queue);
  const isShuffled = usePlayerStore((state) => state.isShuffled);
  const repeatMode = usePlayerStore((state) => state.repeatMode);
  const volume = usePlayerStore((state) => state.volume);
  const isMuted = usePlayerStore((state) => state.isMuted);

  const togglePlayPause = usePlayerStore((state) => state.togglePlayPause);
  const prevTrack = usePlayerStore((state) => state.prevTrack);
  const nextTrack = usePlayerStore((state) => state.nextTrack);
  const seekTo = usePlayerStore((state) => state.seekTo);
  const toggleShuffle = usePlayerStore((state) => state.toggleShuffle);
  const cycleRepeatMode = usePlayerStore((state) => state.cycleRepeatMode);
  const setVolume = usePlayerStore((state) => state.setVolume);
  const toggleMute = usePlayerStore((state) => state.toggleMute);

  const [activeTab, setActiveTab] = useState<SheetTab>("now-playing");
  const ambientTint = useTrackAmbientTint(currentTrack, "glow");

  const effectiveDuration = duration > 0 ? duration : currentTrack?.durationSec ?? 0;
  const sliderMax = effectiveDuration > 0 ? effectiveDuration : 1;
  const sliderValue = effectiveDuration > 0 ? Math.min(currentTime, effectiveDuration) : 0;
  const hasQueueControls = queue.length > 0 || Boolean(currentTrack);
  const displayVolumePercent = Math.round((isMuted ? 0 : volume) * 100);

  return (
    <section
      role="dialog"
      aria-modal="true"
      aria-label="Trình phát toàn màn hình"
      aria-hidden={!isPlayerSheetOpen}
      className={`apple-glass fixed inset-0 z-40 flex flex-col transition-transform duration-300 ease-out min-[900px]:hidden ${
        isPlayerSheetOpen
          ? "visible translate-y-0 pointer-events-auto"
          : "invisible translate-y-full pointer-events-none"
      }`}
      style={{
        paddingTop: "max(0.75rem, env(safe-area-inset-top))",
        paddingBottom: "max(1rem, env(safe-area-inset-bottom))",
      }}
    >
      {/* Grabber & Header */}
      <div className="flex flex-col items-center px-4 pb-3">
        <div
          aria-hidden="true"
          className="mb-2 h-1 w-9 rounded-full bg-[var(--separator)]"
        />
        <div className="flex w-full items-center justify-between gap-2">
          <button
            type="button"
            onClick={closePlayerSheet}
            aria-label="Đóng trình phát"
            className="flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-[var(--label)] transition-colors hover:bg-[var(--fill-subtle)]"
          >
            <ChevronDown className="h-6 w-6" aria-hidden="true" />
          </button>

          {/* Segmented Control */}
          <div
            role="tablist"
            aria-label="Chế độ xem trình phát"
            className="grid grid-cols-3 rounded-xl bg-[var(--fill-subtle)] p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "now-playing"}
              onClick={() => setActiveTab("now-playing")}
              className="min-h-[36px] rounded-lg px-2.5 text-[12px] transition-colors"
              style={{
                backgroundColor: activeTab === "now-playing" ? "var(--bg-cell)" : "transparent",
                color: activeTab === "now-playing" ? "var(--label)" : "var(--label-2)",
                fontWeight: activeTab === "now-playing" ? 600 : 500,
              }}
            >
              Đang phát
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "lyrics"}
              onClick={() => setActiveTab("lyrics")}
              className="min-h-[36px] rounded-lg px-2.5 text-[12px] transition-colors"
              style={{
                backgroundColor: activeTab === "lyrics" ? "var(--bg-cell)" : "transparent",
                color: activeTab === "lyrics" ? "var(--label)" : "var(--label-2)",
                fontWeight: activeTab === "lyrics" ? 600 : 500,
              }}
            >
              Lời bài hát
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "queue"}
              onClick={() => setActiveTab("queue")}
              className="min-h-[36px] rounded-lg px-2.5 text-[12px] transition-colors"
              style={{
                backgroundColor: activeTab === "queue" ? "var(--bg-cell)" : "transparent",
                color: activeTab === "queue" ? "var(--label)" : "var(--label-2)",
                fontWeight: activeTab === "queue" ? 600 : 500,
              }}
            >
              Hàng đợi ({queue.length})
            </button>
          </div>

          <div className="h-11 w-11 shrink-0" aria-hidden="true" />
        </div>
      </div>

      {activeTab === "lyrics" ? (
        <div role="tabpanel" aria-label="Lời bài hát" className="flex min-h-0 flex-1 flex-col">
          <LyricsContent variant="mobile" active={isPlayerSheetOpen && activeTab === "lyrics"} />
        </div>
      ) : activeTab === "queue" ? (
        <div role="tabpanel" aria-label="Hàng đợi" className="flex min-h-0 flex-1 flex-col">
          <QueueListContent variant="mobile" />
        </div>
      ) : (
        <div
          role="tabpanel"
          aria-label="Đang phát"
          className="flex min-h-0 flex-1 flex-col justify-between overflow-y-auto px-6 py-2"
        >
          {/* Large Artwork */}
          <div
            className="flex flex-1 items-center justify-center rounded-3xl py-4"
            style={
              ambientTint
                ? ({
                    "--ambient-tint": ambientTint,
                    backgroundImage:
                      "radial-gradient(circle at 50% 50%, var(--ambient-tint), transparent 68%)",
                  } as CSSProperties)
                : undefined
            }
          >
            <TrackArtwork
              track={currentTrack}
              isPlaying={isPlaying}
              sizeClass="h-56 w-56 sm:h-64 sm:w-64"
              iconSizeClass="h-20 w-20"
              roundedClass="rounded-3xl"
            />
          </div>

          {/* Track info + Scrubber + Transport + Volume */}
          <div className="space-y-5 pb-2">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <h2 className="truncate text-[20px] font-bold tracking-tight text-[var(--label)]">
                  {currentTrack ? currentTrack.title : "Chưa phát bài hát nào"}
                </h2>
                <p className="mt-0.5 truncate text-[15px] text-[var(--label-2)]">
                  {currentTrack
                    ? currentTrack.artist
                    : "Chọn một bài hát từ thư viện để bắt đầu"}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {currentTrack ? <OfflineDownloadButton track={currentTrack} /> : null}
                <LikeButton track={currentTrack} variant="mobile-sheet" />
              </div>
            </div>

            {playbackError ? (
              <div
                role="alert"
                className="flex items-center gap-2 rounded-xl border px-3 py-2.5 text-[13px]"
                style={{
                  backgroundColor: "var(--danger-bg)",
                  borderColor: "var(--danger-border)",
                  color: "var(--danger-text)",
                }}
              >
                <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{playbackError}</span>
              </div>
            ) : null}

            {/* Scrubber */}
            <div className="space-y-1">
              <div className="flex min-h-[44px] items-center">
                <input
                  type="range"
                  min={0}
                  max={sliderMax}
                  step={0.5}
                  value={sliderValue}
                  disabled={!currentTrack || effectiveDuration <= 0}
                  onChange={(event) => seekTo(Number(event.target.value))}
                  aria-label="Tua thời gian phát"
                  className="h-2 w-full cursor-pointer accent-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-40"
                />
              </div>
              <div className="flex items-center justify-between text-[12px] tabular-nums text-[var(--label-2)]">
                <span>{formatDuration(currentTime)}</span>
                <span>{formatDuration(effectiveDuration)}</span>
              </div>
            </div>

            {/* Playback controls */}
            <div className="flex items-center justify-between gap-2">
              <ShuffleToggleButton
                isShuffled={isShuffled}
                onClick={toggleShuffle}
                sizeClass="h-11 w-11 min-h-[44px] min-w-[44px]"
              />

              <button
                type="button"
                onClick={prevTrack}
                disabled={!hasQueueControls}
                aria-label="Bài trước"
                className="flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-[var(--label)] transition-colors hover:bg-[var(--fill-subtle)] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <SkipBack className="h-6 w-6 fill-current" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={togglePlayPause}
                disabled={!currentTrack}
                aria-label={isPlaying ? "Tạm dừng" : "Phát nhạc"}
                className="flex h-16 w-16 min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
                style={{ backgroundColor: "var(--accent-fill)" }}
              >
                {isPlaying ? (
                  <Pause className="h-7 w-7 fill-current" aria-hidden="true" />
                ) : (
                  <Play className="h-7 w-7 translate-x-[1px] fill-current" aria-hidden="true" />
                )}
              </button>

              <button
                type="button"
                onClick={() => nextTrack()}
                disabled={!hasQueueControls}
                aria-label="Bài tiếp theo"
                className="flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-[var(--label)] transition-colors hover:bg-[var(--fill-subtle)] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <SkipForward className="h-6 w-6 fill-current" aria-hidden="true" />
              </button>

              <RepeatCycleButton
                repeatMode={repeatMode}
                onClick={cycleRepeatMode}
                sizeClass="h-11 w-11 min-h-[44px] min-w-[44px]"
              />
            </div>

            {/* Volume / Mute row */}
            <div className="flex items-center gap-2">
              <MuteToggleButton
                isMuted={isMuted}
                volume={volume}
                onClick={toggleMute}
                sizeClass="h-11 w-11 min-h-[44px] min-w-[44px]"
              />
              <div className="flex min-h-[44px] flex-1 items-center">
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={isMuted ? 0 : volume}
                  onChange={(event) => setVolume(Number(event.target.value))}
                  aria-label="Âm lượng"
                  className="h-2 w-full cursor-pointer accent-[var(--accent)]"
                />
              </div>
              <span className="w-10 text-right text-[12px] tabular-nums text-[var(--label-2)]">
                {displayVolumePercent}%
              </span>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
