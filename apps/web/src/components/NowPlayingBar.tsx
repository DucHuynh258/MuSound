"use client";

import {
  AlertCircle,
  ListMusic,
  Maximize2,
  Moon,
  Pause,
  Play,
  Quote,
  SkipBack,
  SkipForward,
} from "lucide-react";
import { useState } from "react";
import { useTrackAmbientTint } from "../hooks/useTrackAmbientTint";
import { isLocalTrack } from "../lib/localLibrary";
import { formatSleepTimerRemaining } from "../lib/sleepTimer";
import { useLyricsStore } from "../store/lyricsStore";
import { usePlayerStore } from "../store/playerStore";
import { useSleepTimerStore } from "../store/sleepTimerStore";
import { LikeButton } from "./LikeButton";
import { OfflineDownloadButton } from "./OfflineDownloadButton";
import {
  MuteToggleButton,
  RepeatCycleButton,
  ShuffleToggleButton,
} from "./PlayerControlPrimitives";
import { PlayingEqualizer } from "./PlayingEqualizer";
import { TrackArtwork } from "./TrackArtwork";
import { VolumeSlider } from "./VolumeSlider";
import { ConnectedWaveformScrubber } from "./WaveformScrubber";

export function NowPlayingBar() {
  const currentTrack = usePlayerStore((state) => state.currentTrack);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const playbackError = usePlayerStore((state) => state.playbackError);
  const queue = usePlayerStore((state) => state.queue);
  const isShuffled = usePlayerStore((state) => state.isShuffled);
  const repeatMode = usePlayerStore((state) => state.repeatMode);
  const volume = usePlayerStore((state) => state.volume);
  const isMuted = usePlayerStore((state) => state.isMuted);
  const isQueueOpen = usePlayerStore((state) => state.isQueueOpen);
  const isLyricsOpen = useLyricsStore((state) => state.isOpen);
  const sleepMode = useSleepTimerStore((state) => state.mode);
  const sleepRemainingMs = useSleepTimerStore((state) => state.remainingMs);
  const isSleepTimerOpen = useSleepTimerStore((state) => state.isOpen);
  const toggleSleepTimer = useSleepTimerStore((state) => state.toggleOpen);
  const setSleepTimerOpen = useSleepTimerStore((state) => state.setOpen);
  const togglePlayPause = usePlayerStore((state) => state.togglePlayPause);
  const prevTrack = usePlayerStore((state) => state.prevTrack);
  const nextTrack = usePlayerStore((state) => state.nextTrack);
  const toggleShuffle = usePlayerStore((state) => state.toggleShuffle);
  const cycleRepeatMode = usePlayerStore((state) => state.cycleRepeatMode);
  const setVolume = usePlayerStore((state) => state.setVolume);
  const toggleMute = usePlayerStore((state) => state.toggleMute);
  const toggleQueue = usePlayerStore((state) => state.toggleQueue);
  const setQueueOpen = usePlayerStore((state) => state.setQueueOpen);
  const openNowPlaying = usePlayerStore((state) => state.openNowPlaying);
  const toggleLyrics = useLyricsStore((state) => state.toggle);
  const setLyricsOpen = useLyricsStore((state) => state.setOpen);

  const hasQueueControls = queue.length > 0 || Boolean(currentTrack);
  const upcomingCount = Math.max(0, queue.length - 1);
  const currentIsLocal = isLocalTrack(currentTrack);
  const [failedArtworkUrl, setFailedArtworkUrl] = useState<string | null>(null);
  const artworkUrl = currentTrack?.thumbnailUrl ?? null;
  const resolvedArtworkUrl =
    artworkUrl && failedArtworkUrl !== artworkUrl ? artworkUrl : null;
  const ambientGlow = useTrackAmbientTint(currentTrack, "glow");

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-4 left-64 z-20 hidden px-6 min-[900px]:block">
      <section
        aria-label="Trình phát hiện tại"
        data-player-dock-target="desktop"
        className="apple-glass-floating relative overflow-hidden pointer-events-auto mx-auto max-w-5xl rounded-2xl px-4 py-3"
      >
        <span className="sr-only" aria-live="polite" aria-atomic="true">
          {currentTrack
            ? `${isPlaying ? "Đang phát" : "Tạm dừng"}: ${currentTrack.title} — ${currentTrack.artist}`
            : "Chưa phát bài hát nào"}
        </span>

        <div className="relative z-10 grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto] items-center gap-4">
          {/* Track identity */}
          <div className="flex min-w-0 items-center gap-3">
            <div className="relative flex shrink-0 items-center">
              {currentTrack && resolvedArtworkUrl ? (
                <span
                  aria-hidden="true"
                  className="np-bar-ambient-tint pointer-events-none absolute -inset-[46px] z-0 transition-opacity duration-500 ease-[var(--ease-apple)] motion-reduce:transition-none"
                  style={{
                    opacity: isPlaying ? 0.42 : 0.14,
                    maskImage:
                      "radial-gradient(circle at center, black 12%, rgba(0, 0, 0, 0.45) 42%, transparent 72%)",
                    WebkitMaskImage:
                      "radial-gradient(circle at center, black 12%, rgba(0, 0, 0, 0.45) 42%, transparent 72%)",
                  }}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    key={resolvedArtworkUrl}
                    src={resolvedArtworkUrl}
                    alt=""
                    aria-hidden="true"
                    decoding="async"
                    referrerPolicy="no-referrer"
                    onError={() => setFailedArtworkUrl(resolvedArtworkUrl)}
                    className="h-full w-full scale-150 rounded-full object-cover blur-xl saturate-[1.85] brightness-110 transform-gpu dark:mix-blend-screen"
                  />
                </span>
              ) : currentTrack && ambientGlow ? (
                <span
                  aria-hidden="true"
                  className="np-bar-ambient-tint pointer-events-none absolute -inset-[42px] z-0 rounded-full blur-xl transition-opacity duration-500 ease-[var(--ease-apple)] motion-reduce:transition-none"
                  style={{
                    opacity: isPlaying ? 0.55 : 0.18,
                    backgroundImage: `radial-gradient(circle at center, ${ambientGlow}, transparent 70%)`,
                  }}
                />
              ) : null}
              <button
                type="button"
                data-player-artwork-target="desktop"
                disabled={!currentTrack}
                onClick={() => {
                  if (!currentTrack) {
                    return;
                  }
                  setLyricsOpen(false);
                  setSleepTimerOpen(false);
                  openNowPlaying();
                }}
                aria-label="Mở trình phát toàn màn hình"
                title="Mở trình phát toàn màn hình"
                className="group apple-press relative z-10 shrink-0 cursor-pointer overflow-hidden rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-70"
              >
                <div
                  className={`transition-[scale,transform,opacity] duration-300 ease-[var(--ease-apple)] group-hover:scale-105 group-focus-visible:scale-105 motion-reduce:transition-none ${currentTrack && !isPlaying ? "scale-[0.94] opacity-90" : "scale-100 opacity-100"
                    }`}
                >
                  <TrackArtwork
                    track={currentTrack}
                    isPlaying={isPlaying}
                    quality="standard"
                    priority
                  />
                </div>
                {currentTrack ? (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-lg bg-black/45 text-white opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100 motion-reduce:transition-none"
                  >
                    <Maximize2 className="h-3.5 w-3.5" />
                  </span>
                ) : null}
              </button>
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 items-center gap-1.5">
                {currentTrack ? (
                  <PlayingEqualizer isPlaying={isPlaying} className="shrink-0" />
                ) : null}
                <p className="min-w-0 truncate text-[14px] font-semibold text-[var(--label)]">
                  {currentTrack ? currentTrack.title : "Chưa phát bài hát nào"}
                </p>
              </div>
              <p className="truncate text-[12px] text-[var(--label-2)]">
                {currentTrack
                  ? `${currentTrack.artist} · ${isPlaying ? "Đang phát" : "Tạm dừng"}`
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
                className="apple-press flex h-8 w-8 min-h-[28px] min-w-[28px] items-center justify-center rounded-full text-[var(--label)] hover:bg-[var(--fill-subtle)] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <SkipBack className="h-4 w-4 fill-current" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={togglePlayPause}
                disabled={!currentTrack}
                aria-label={isPlaying ? "Tạm dừng" : "Phát nhạc"}
                className="apple-press flex h-9 w-9 min-h-[28px] min-w-[28px] items-center justify-center rounded-full text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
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
                className="apple-press flex h-8 w-8 min-h-[28px] min-w-[28px] items-center justify-center rounded-full text-[var(--label)] hover:bg-[var(--fill-subtle)] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <SkipForward className="h-4 w-4 fill-current" aria-hidden="true" />
              </button>

              <RepeatCycleButton
                repeatMode={repeatMode}
                onClick={cycleRepeatMode}
                sizeClass="h-8 w-8 min-h-[28px] min-w-[28px]"
              />
            </div>

            <ConnectedWaveformScrubber
              theme="adaptive"
              timeLayout="inline"
              size="compact"
            />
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
              <VolumeSlider
                value={isMuted ? 0 : volume}
                onChange={setVolume}
                theme="adaptive"
                size="compact"
                className="w-20"
              />
            </div>

            <button
              type="button"
              data-sleep-timer-trigger="true"
              onClick={() => {
                if (!isSleepTimerOpen) {
                  setQueueOpen(false);
                  setLyricsOpen(false);
                }
                toggleSleepTimer();
              }}
              aria-expanded={isSleepTimerOpen}
              aria-label={
                sleepMode === "countdown"
                  ? `Hẹn giờ ngủ đang chạy: còn ${formatSleepTimerRemaining(sleepRemainingMs)}`
                  : sleepMode === "end_of_track"
                    ? "Hẹn giờ ngủ: hết bài hiện tại"
                    : isSleepTimerOpen
                      ? "Đóng hẹn giờ ngủ"
                      : "Mở hẹn giờ ngủ"
              }
              title="Hẹn giờ ngủ"
              className="apple-press flex h-8 min-h-[28px] min-w-[28px] items-center gap-1 rounded-full px-2 text-[12px] font-medium hover:bg-[var(--fill-subtle)]"
              style={{
                color:
                  isSleepTimerOpen || sleepMode !== "off"
                    ? "var(--accent-text)"
                    : "var(--label)",
                backgroundColor:
                  isSleepTimerOpen || sleepMode !== "off"
                    ? "var(--fill-subtle)"
                    : "transparent",
              }}
            >
              <Moon className="h-4 w-4 shrink-0" aria-hidden="true" />
              {sleepMode !== "off" ? (
                <span className="tabular-nums text-[11px] font-semibold">
                  {sleepMode === "countdown"
                    ? formatSleepTimerRemaining(sleepRemainingMs)
                    : "Hết bài"}
                </span>
              ) : null}
            </button>

            <button
              type="button"
              disabled={currentIsLocal}
              onClick={() => {
                if (currentIsLocal) {
                  return;
                }
                if (!isLyricsOpen) {
                  setQueueOpen(false);
                  setSleepTimerOpen(false);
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
              className="apple-press flex h-8 w-8 min-h-[28px] min-w-[28px] items-center justify-center rounded-full hover:bg-[var(--fill-subtle)] disabled:cursor-not-allowed disabled:opacity-40"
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
                  setSleepTimerOpen(false);
                }
                toggleQueue();
              }}
              aria-expanded={isQueueOpen}
              aria-label={isQueueOpen ? "Đóng hàng đợi" : "Mở hàng đợi"}
              className="apple-press relative flex h-8 min-h-[28px] min-w-[28px] items-center gap-1 rounded-full px-2.5 text-[12px] font-medium hover:bg-[var(--fill-subtle)]"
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
            className="relative z-10 mt-2 flex items-center gap-1.5 text-[12px] text-[var(--danger-text)]"
          >
            <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{playbackError}</span>
          </div>
        ) : null}
      </section>
    </div>
  );
}
