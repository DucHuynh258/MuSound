"use client";

import {
  AlertCircle,
  ListMusic,
  Pause,
  Play,
  Quote,
  SkipBack,
  SkipForward,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useAnimatedPresence } from "../hooks/useAnimatedPresence";
import { isLocalTrack } from "../lib/localLibrary";
import { usePlayerStore } from "../store/playerStore";
import { LikeButton } from "./LikeButton";
import { LyricsContent } from "./LyricsContent";
import { NowPlayingBackdrop } from "./NowPlayingBackdrop";
import { OfflineDownloadButton } from "./OfflineDownloadButton";
import {
  MuteToggleButton,
  RepeatCycleButton,
  ShuffleToggleButton,
} from "./PlayerControlPrimitives";
import { PlaylistPickerButton } from "./PlaylistPickerButton";
import { Portal } from "./Portal";
import { QueueListContent } from "./QueueListContent";
import { TrackArtwork } from "./TrackArtwork";
import { VolumeSlider } from "./VolumeSlider";
import { WaveformScrubber } from "./WaveformScrubber";

type OverlayPanel = "none" | "queue" | "lyrics";

export function NowPlayingOverlay() {
  const isNowPlayingOpen = usePlayerStore((state) => state.isNowPlayingOpen);
  const closeNowPlaying = usePlayerStore((state) => state.closeNowPlaying);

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

  const togglePlayPause = usePlayerStore((state) => state.togglePlayPause);
  const prevTrack = usePlayerStore((state) => state.prevTrack);
  const nextTrack = usePlayerStore((state) => state.nextTrack);
  const seekTo = usePlayerStore((state) => state.seekTo);
  const toggleShuffle = usePlayerStore((state) => state.toggleShuffle);
  const cycleRepeatMode = usePlayerStore((state) => state.cycleRepeatMode);
  const setVolume = usePlayerStore((state) => state.setVolume);
  const toggleMute = usePlayerStore((state) => state.toggleMute);

  const [activePanel, setActivePanel] = useState<OverlayPanel>("queue");
  const [renderedPanel, setRenderedPanel] = useState<"queue" | "lyrics">("queue");
  const dialogPresence = useAnimatedPresence(isNowPlayingOpen, { durationMs: 340 });
  const panelPresence = useAnimatedPresence(activePanel !== "none", { durationMs: 260 });

  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);

  const currentIsLocal = isLocalTrack(currentTrack);
  const effectiveDuration = duration > 0 ? duration : currentTrack?.durationSec ?? 0;
  const hasQueueControls = queue.length > 0 || Boolean(currentTrack);
  const upcomingCount = Math.max(0, queue.length - 1);
  const displayVolumePercent = Math.round((isMuted ? 0 : volume) * 100);

  useEffect(() => {
    if (activePanel !== "none") {
      setRenderedPanel(activePanel);
    }
  }, [activePanel]);

  useEffect(() => {
    if (currentIsLocal && activePanel === "lyrics") {
      setActivePanel("queue");
    }
  }, [currentIsLocal, activePanel]);

  useEffect(() => {
    if (isNowPlayingOpen && !wasOpenRef.current) {
      wasOpenRef.current = true;
      previousFocusRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }

    if (isNowPlayingOpen && dialogPresence.shouldRender) {
      const raf = window.requestAnimationFrame(() => {
        closeButtonRef.current?.focus({ preventScroll: true });
      });
      return () => window.cancelAnimationFrame(raf);
    }

    if (!isNowPlayingOpen && wasOpenRef.current) {
      wasOpenRef.current = false;
      const previous = previousFocusRef.current;
      previousFocusRef.current = null;
      if (previous && previous.isConnected) {
        previous.focus({ preventScroll: true });
      }
    }
  }, [isNowPlayingOpen, dialogPresence.shouldRender]);

  if (!dialogPresence.shouldRender) {
    return null;
  }

  const togglePanel = (panel: "queue" | "lyrics") => {
    if (panel === "lyrics" && currentIsLocal) {
      return;
    }
    setActivePanel((current) => (current === panel ? "none" : panel));
  };

  return (
    <Portal>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Trình phát toàn màn hình"
        aria-hidden={!dialogPresence.isVisible || undefined}
        className={`np-immersive apple-transition-sheet fixed inset-0 z-40 hidden flex-col overflow-hidden bg-[#141416] text-white min-[900px]:flex ${
          dialogPresence.isVisible
            ? "translate-y-0 scale-100 opacity-100"
            : "pointer-events-none translate-y-4 scale-[0.985] opacity-0"
        }`}
      >
        <NowPlayingBackdrop track={currentTrack} />

        <div className="relative z-10 flex h-full w-full flex-col">
          {/* Top bar: clear glass Close (left) & Volume pill (right) */}
          <header className="flex shrink-0 items-center justify-between gap-4 px-6 pb-3 pt-5">
            <button
              ref={closeButtonRef}
              type="button"
              onClick={closeNowPlaying}
              aria-label="Đóng trình phát toàn màn hình"
              className="apple-glass-clear apple-press flex h-10 w-10 min-h-[28px] min-w-[28px] cursor-pointer items-center justify-center rounded-full text-white hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/85"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>

            <div className="apple-glass-clear flex items-center gap-2 rounded-full px-3 py-1.5">
              <MuteToggleButton
                isMuted={isMuted}
                volume={volume}
                onClick={toggleMute}
                sizeClass="h-8 w-8 min-h-[28px] min-w-[28px]"
                theme="immersive"
              />
              <VolumeSlider
                value={isMuted ? 0 : volume}
                onChange={setVolume}
                theme="immersive"
                size="compact"
                className="w-24"
              />
              <span className="w-9 text-right text-[11px] font-medium tabular-nums text-white/85">
                {displayVolumePercent}%
              </span>
            </div>
          </header>

          {/* Main 2-column Apple Music stage */}
          <div className="flex min-h-0 flex-1 items-center justify-center px-6 pb-20 pt-2 min-[1100px]:px-10">
            <div className="mx-auto flex h-full w-full max-w-6xl items-center justify-center">
              {/* Left column: Hero artwork + Metadata + Actions + Waveform + Transport */}
              <div className="flex w-full min-w-0 max-w-[440px] flex-1 flex-col items-stretch justify-center gap-5">
                <div className="flex justify-center">
                  <div
                    className={`aspect-square w-[min(380px,42dvh,100%)] rounded-3xl shadow-[0_24px_64px_rgba(0,0,0,0.52)] transition-transform duration-300 ease-[var(--ease-apple)] motion-reduce:transition-none ${
                      isPlaying ? "scale-100" : "scale-[0.92]"
                    }`}
                  >
                    <TrackArtwork
                      track={currentTrack}
                      isPlaying={isPlaying}
                      sizeClass="h-full w-full"
                      iconSizeClass="h-20 w-20"
                      roundedClass="rounded-3xl"
                    />
                  </div>
                </div>

                {/* Metadata + Actions */}
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <h2 className="truncate text-[22px] font-bold tracking-tight text-white">
                      {currentTrack ? currentTrack.title : "Chưa phát bài hát nào"}
                    </h2>
                    <p className="mt-0.5 truncate text-[15px] text-white/80">
                      {currentTrack
                        ? `${currentTrack.artist}${playbackMode === "youtube_iframe" ? " · Dự phòng YouTube" : ""}`
                        : "Chọn một bài hát từ thư viện để bắt đầu"}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    <LikeButton
                      track={currentTrack}
                      variant="desktop-bar"
                      theme="immersive"
                    />
                    {currentTrack ? (
                      <OfflineDownloadButton track={currentTrack} theme="immersive" />
                    ) : null}
                    {currentTrack && !currentIsLocal ? (
                      <PlaylistPickerButton
                        trackId={currentTrack.id}
                        trackTitle={currentTrack.title}
                        theme="immersive"
                      />
                    ) : null}
                  </div>
                </div>

                {playbackError ? (
                  <div
                    role="alert"
                    className="flex items-center gap-2 rounded-xl border border-[#ff8a9a]/40 bg-[#3a141a]/90 px-3 py-2.5 text-[13px] text-[#ffb0be]"
                  >
                    <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{playbackError}</span>
                  </div>
                ) : null}

                {/* Waveform Scrubber with elapsed + remaining time */}
                <WaveformScrubber
                  trackId={currentTrack?.id}
                  currentTime={currentTime}
                  duration={effectiveDuration}
                  onSeek={seekTo}
                  disabled={!currentTrack || effectiveDuration <= 0}
                  theme="immersive"
                  timeDisplay="remaining"
                  timeLayout="stacked"
                  size="comfortable"
                  barCount={64}
                />

                {/* Spacious transport controls */}
                <div className="flex items-center justify-center gap-5">
                  <ShuffleToggleButton
                    isShuffled={isShuffled}
                    onClick={toggleShuffle}
                    sizeClass="h-10 w-10 min-h-[28px] min-w-[28px]"
                    theme="immersive"
                  />

                  <button
                    type="button"
                    onClick={prevTrack}
                    disabled={!hasQueueControls}
                    aria-label="Bài trước"
                    className="apple-press flex h-11 w-11 min-h-[28px] min-w-[28px] cursor-pointer items-center justify-center rounded-full text-white hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/85 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <SkipBack className="h-6 w-6 fill-current" aria-hidden="true" />
                  </button>

                  <button
                    type="button"
                    onClick={togglePlayPause}
                    disabled={!currentTrack}
                    aria-label={isPlaying ? "Tạm dừng" : "Phát nhạc"}
                    className="apple-press flex h-16 w-16 min-h-[28px] min-w-[28px] cursor-pointer items-center justify-center rounded-full bg-white text-[#141416] shadow-[0_8px_24px_rgba(0,0,0,0.35)] hover:scale-[1.04] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white/85 disabled:cursor-not-allowed disabled:opacity-40"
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
                    className="apple-press flex h-11 w-11 min-h-[28px] min-w-[28px] cursor-pointer items-center justify-center rounded-full text-white hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/85 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <SkipForward className="h-6 w-6 fill-current" aria-hidden="true" />
                  </button>

                  <RepeatCycleButton
                    repeatMode={repeatMode}
                    onClick={cycleRepeatMode}
                    sizeClass="h-10 w-10 min-h-[28px] min-w-[28px]"
                    theme="immersive"
                  />
                </div>
              </div>

              {/* Right column: Switchable Queue / SyncedLyrics dark panel */}
              {panelPresence.shouldRender ? (
                <div
                  aria-hidden={!panelPresence.isVisible || undefined}
                  className={`flex h-full min-h-0 min-w-0 flex-1 items-center overflow-hidden ${
                    panelPresence.isVisible ? "" : "pointer-events-none"
                  }`}
                  style={{
                    maxWidth: panelPresence.isVisible ? "440px" : "0px",
                    marginLeft: panelPresence.isVisible ? "2rem" : "0px",
                    opacity: panelPresence.isVisible ? 1 : 0,
                    transform: panelPresence.isVisible ? "translateX(0)" : "translateX(20px)",
                    transitionProperty: "max-width, margin-left, opacity, transform",
                    transitionDuration: "var(--duration-normal)",
                    transitionTimingFunction: "var(--ease-apple)",
                  }}
                >
                  <section
                    aria-label={
                      renderedPanel === "queue" ? "Hàng đợi phát" : "Lời bài hát"
                    }
                    className="flex h-full max-h-[min(640px,calc(100dvh-10rem))] w-full max-w-[440px] min-w-[320px] flex-col overflow-hidden rounded-3xl border border-white/10 bg-[rgba(10,10,12,0.38)]"
                  >
                    <header className="flex shrink-0 items-center justify-between gap-3 border-b border-white/10 px-5 py-3.5">
                      <div className="min-w-0 flex-1">
                        <h3 className="text-[15px] font-semibold text-white">
                          {renderedPanel === "queue" ? "Hàng đợi phát" : "Lời bài hát"}
                        </h3>
                        {renderedPanel === "lyrics" && currentTrack ? (
                          <p className="truncate text-[12px] text-white/80">
                            {currentTrack.title} · {currentTrack.artist}
                          </p>
                        ) : null}
                      </div>
                    </header>

                    {renderedPanel === "queue" ? (
                      <QueueListContent
                        variant="desktop"
                        theme="immersive"
                        hideCurrent
                      />
                    ) : (
                      <LyricsContent
                        variant="desktop"
                        theme="immersive"
                        active={isNowPlayingOpen && activePanel === "lyrics"}
                      />
                    )}
                  </section>
                </div>
              ) : null}
            </div>
          </div>

          {/* Bottom-right floating clear-glass panel toggles */}
          <div className="apple-glass-clear absolute bottom-5 right-6 z-20 flex items-center gap-1 rounded-full p-1">
            <button
              type="button"
              disabled={currentIsLocal}
              onClick={() => togglePanel("lyrics")}
              aria-pressed={!currentIsLocal && activePanel === "lyrics"}
              aria-label={
                currentIsLocal
                  ? "Lời bài hát không khả dụng cho nhạc trên máy"
                  : activePanel === "lyrics"
                    ? "Ẩn lời bài hát"
                    : "Hiện lời bài hát"
              }
              title={
                currentIsLocal
                  ? "Lời bài hát không khả dụng cho nhạc trên máy"
                  : "Lời bài hát"
              }
              className={`apple-press flex h-9 min-h-[28px] min-w-[36px] cursor-pointer items-center justify-center gap-1.5 rounded-full px-3 text-[12px] font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/85 disabled:cursor-not-allowed disabled:opacity-40 ${
                !currentIsLocal && activePanel === "lyrics"
                  ? "bg-white text-[#141416]"
                  : "text-white/85 hover:bg-white/15 hover:text-white"
              }`}
            >
              <Quote className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Lời</span>
            </button>

            <button
              type="button"
              onClick={() => togglePanel("queue")}
              aria-pressed={activePanel === "queue"}
              aria-label={
                activePanel === "queue" ? "Ẩn hàng đợi phát" : "Hiện hàng đợi phát"
              }
              title="Hàng đợi phát"
              className={`apple-press flex h-9 min-h-[28px] min-w-[36px] cursor-pointer items-center justify-center gap-1.5 rounded-full px-3 text-[12px] font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/85 ${
                activePanel === "queue"
                  ? "bg-white text-[#141416]"
                  : "text-white/85 hover:bg-white/15 hover:text-white"
              }`}
            >
              <ListMusic className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Tiếp theo</span>
              {upcomingCount > 0 ? (
                <span className="tabular-nums text-[11px] font-bold">
                  {upcomingCount}
                </span>
              ) : null}
            </button>
          </div>
        </div>
      </div>
    </Portal>
  );
}
