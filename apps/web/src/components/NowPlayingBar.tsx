"use client";

import { AlertCircle, ListMusic, Pause, Play, Quote, SkipBack, SkipForward } from "lucide-react";
import { formatDuration } from "../lib/format";
import { isLocalTrack } from "../lib/localLibrary";
import { useLyricsStore } from "../store/lyricsStore";
import { usePlayerStore } from "../store/playerStore";
import { LikeButton } from "./LikeButton";
import { OfflineDownloadButton } from "./OfflineDownloadButton";
import {
  MuteToggleButton,
  RepeatCycleButton,
  ShuffleToggleButton,
} from "./PlayerControlPrimitives";
import { TrackArtwork } from "./TrackArtwork";

export function NowPlayingBar() {
  const currentTrack = usePlayerStore((state) => state.currentTrack);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const currentTime = usePlayerStore((state) => state.currentTime);
  const duration = usePlayerStore((state) => state.duration);
  const playbackError = usePlayerStore((state) => state.playbackError);
  const playbackMode = usePlayerStore((state) => state.playbackMode);
  const queue = usePlayerStore((state) => state.queue);
  const isShuffled = usePlayerStore((state) => state.isShuffled);
  const repeatMode = usePlayerStore((state) => state.repeatMode);
  const volume = usePlayerStore((state) => state.volume);
  const isMuted = usePlayerStore((state) => state.isMuted);
  const isQueueOpen = usePlayerStore((state) => state.isQueueOpen);
  const isLyricsOpen = useLyricsStore((state) => state.isOpen);
  const togglePlayPause = usePlayerStore((state) => state.togglePlayPause);
  const prevTrack = usePlayerStore((state) => state.prevTrack);
  const nextTrack = usePlayerStore((state) => state.nextTrack);
  const seekTo = usePlayerStore((state) => state.seekTo);
  const toggleShuffle = usePlayerStore((state) => state.toggleShuffle);
  const cycleRepeatMode = usePlayerStore((state) => state.cycleRepeatMode);
  const setVolume = usePlayerStore((state) => state.setVolume);
  const toggleMute = usePlayerStore((state) => state.toggleMute);
  const toggleQueue = usePlayerStore((state) => state.toggleQueue);
  const setQueueOpen = usePlayerStore((state) => state.setQueueOpen);
  const toggleLyrics = useLyricsStore((state) => state.toggle);
  const setLyricsOpen = useLyricsStore((state) => state.setOpen);

  const effectiveDuration = duration > 0 ? duration : currentTrack?.durationSec ?? 0;
  const sliderMax = effectiveDuration > 0 ? effectiveDuration : 1;
  const sliderValue = effectiveDuration > 0 ? Math.min(currentTime, effectiveDuration) : 0;
  const hasQueueControls = queue.length > 0 || Boolean(currentTrack);
  const upcomingCount = Math.max(0, queue.length - 1);
  const currentIsLocal = isLocalTrack(currentTrack);

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-4 left-64 z-20 hidden px-6 min-[900px]:block">
      <section
        aria-label="Trình phát hiện tại"
        className="apple-glass pointer-events-auto mx-auto max-w-5xl rounded-2xl px-4 py-3"
      >
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto] items-center gap-4">
          {/* Track identity */}
          <div className="flex min-w-0 items-center gap-3">
            <TrackArtwork track={currentTrack} isPlaying={isPlaying} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-[14px] font-semibold text-[var(--label)]">
                {currentTrack ? currentTrack.title : "Chưa phát bài hát nào"}
              </p>
              <p className="truncate text-[12px] text-[var(--label-2)]">
                {currentTrack
                  ? `${currentTrack.artist} · ${isPlaying ? "Đang phát" : "Tạm dừng"}${playbackMode === "youtube_iframe" ? " · Dự phòng YouTube" : ""}`
                  : "Chọn một bài hát để bắt đầu"}
              </p>
            </div>
            <LikeButton track={currentTrack} variant="desktop-bar" />
            {currentTrack ? <OfflineDownloadButton track={currentTrack} /> : null}
          </div>

          {/* Transport + Seek scrubber */}
          <div className="flex min-w-0 flex-col items-center gap-1.5">
            <div className="flex items-center gap-1.5">
              <ShuffleToggleButton
                isShuffled={isShuffled}
                onClick={toggleShuffle}
                sizeClass="h-8 w-8 min-h-[28px] min-w-[28px]"
              />

              <button
                type="button"
                onClick={prevTrack}
                disabled={!hasQueueControls}
                aria-label="Bài trước"
                className="flex h-8 w-8 min-h-[28px] min-w-[28px] items-center justify-center rounded-full text-[var(--label)] transition-colors hover:bg-[var(--fill-subtle)] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <SkipBack className="h-4 w-4 fill-current" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={togglePlayPause}
                disabled={!currentTrack}
                aria-label={isPlaying ? "Tạm dừng" : "Phát nhạc"}
                className="flex h-9 w-9 min-h-[28px] min-w-[28px] items-center justify-center rounded-full text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
                style={{ backgroundColor: "var(--accent-fill)" }}
              >
                {isPlaying ? (
                  <Pause className="h-4 w-4 fill-current" aria-hidden="true" />
                ) : (
                  <Play className="h-4 w-4 translate-x-[0.5px] fill-current" aria-hidden="true" />
                )}
              </button>

              <button
                type="button"
                onClick={() => nextTrack()}
                disabled={!hasQueueControls}
                aria-label="Bài tiếp theo"
                className="flex h-8 w-8 min-h-[28px] min-w-[28px] items-center justify-center rounded-full text-[var(--label)] transition-colors hover:bg-[var(--fill-subtle)] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <SkipForward className="h-4 w-4 fill-current" aria-hidden="true" />
              </button>

              <RepeatCycleButton
                repeatMode={repeatMode}
                onClick={cycleRepeatMode}
                sizeClass="h-8 w-8 min-h-[28px] min-w-[28px]"
              />
            </div>

            <div className="flex w-full items-center gap-2">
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
          </div>

          {/* Volume + Queue Drawer trigger */}
          <div className="flex shrink-0 items-center gap-2">
            <div className="flex items-center gap-1.5">
              <MuteToggleButton
                isMuted={isMuted}
                volume={volume}
                onClick={toggleMute}
                sizeClass="h-8 w-8 min-h-[28px] min-w-[28px]"
              />
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={isMuted ? 0 : volume}
                onChange={(event) => setVolume(Number(event.target.value))}
                aria-label="Âm lượng"
                className="h-1.5 w-20 cursor-pointer accent-[var(--accent)]"
              />
            </div>

            <button
              type="button"
              disabled={currentIsLocal}
              onClick={() => {
                if (currentIsLocal) {
                  return;
                }
                if (!isLyricsOpen) {
                  setQueueOpen(false);
                }
                toggleLyrics();
              }}
              aria-expanded={currentIsLocal ? false : isLyricsOpen}
              aria-label={
                currentIsLocal
                  ? "Lời bài hát không khả dụng cho nhạc trên máy"
                  : isLyricsOpen
                    ? "Đóng lời bài hát"
                    : "Mở lời bài hát"
              }
              title={
                currentIsLocal
                  ? "Lời bài hát không khả dụng cho nhạc trên máy"
                  : isLyricsOpen
                    ? "Đóng lời bài hát"
                    : "Lời bài hát"
              }
              className="flex h-8 w-8 min-h-[28px] min-w-[28px] items-center justify-center rounded-full transition-colors hover:bg-[var(--fill-subtle)] disabled:cursor-not-allowed disabled:opacity-40"
              style={{
                color: isLyricsOpen && !currentIsLocal ? "var(--accent-text)" : "var(--label)",
                backgroundColor: isLyricsOpen && !currentIsLocal ? "var(--fill-subtle)" : "transparent",
              }}
            >
              <Quote className="h-4 w-4 shrink-0" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => {
                if (!isQueueOpen) {
                  setLyricsOpen(false);
                }
                toggleQueue();
              }}
              aria-expanded={isQueueOpen}
              aria-label={isQueueOpen ? "Đóng hàng đợi" : "Mở hàng đợi"}
              className="relative flex h-8 min-h-[28px] min-w-[28px] items-center gap-1 rounded-full px-2.5 text-[12px] font-medium transition-colors hover:bg-[var(--fill-subtle)]"
              style={{
                color: isQueueOpen ? "var(--accent-text)" : "var(--label)",
                backgroundColor: isQueueOpen ? "var(--fill-subtle)" : "transparent",
              }}
            >
              <ListMusic className="h-4 w-4 shrink-0" aria-hidden="true" />
              {upcomingCount > 0 ? (
                <span className="tabular-nums text-[11px] font-semibold">{upcomingCount}</span>
              ) : null}
            </button>
          </div>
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
