"use client";

import {
  AlertCircle,
  ListMusic,
  Quote,
  SkipBack,
  SkipForward,
  Volume1,
  Volume2,
  X,
} from "lucide-react";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useAnimatedPresence } from "../hooks/useAnimatedPresence";
import { useDialogA11y, useIsDesktopViewport } from "../hooks/useDialogA11y";
import { usePlayerDockTransition } from "../hooks/usePlayerDockTransition";
import { isLocalTrack } from "../lib/localLibrary";
import { measureLayoutBoxRelativeTo } from "../lib/mobilePlayerMorph";
import { scaleRectAroundCenter, translateRect } from "../lib/playerDockAnimation";
import { usePlayerStore } from "../store/playerStore";
import { ArtworkHalo } from "./ArtworkHalo";
import { LikeButton } from "./LikeButton";
import { LyricsContent } from "./LyricsContent";
import { NowPlayingBackdrop } from "./NowPlayingBackdrop";
import {
  PlayPauseMorphIcon,
  RepeatCycleButton,
  ShuffleToggleButton,
} from "./PlayerControlPrimitives";
import { PlayerArtworkFlight } from "./PlayerArtworkFlight";
import { PlayerMoreMenu } from "./PlayerMoreMenu";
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
  const [panelSwapCount, setPanelSwapCount] = useState(0);
  const panelPresence = useAnimatedPresence(activePanel !== "none", { durationMs: 220 });
  const isDesktopViewport = useIsDesktopViewport();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const heroArtworkSlotRef = useRef<HTMLDivElement | null>(null);
  const heroArtworkRef = useRef<HTMLDivElement | null>(null);

  const dialogPresence = usePlayerDockTransition(isNowPlayingOpen, "desktop", {
    getOpenArtworkRect: () => {
      const dialog = dialogRef.current;
      const slot = heroArtworkSlotRef.current;
      if (!dialog || !slot) {
        return null;
      }
      const box = measureLayoutBoxRelativeTo(slot, dialog);
      if (!box) {
        return null;
      }
      const shiftX =
        activePanel !== "none"
          ? -(Math.min(420, window.innerWidth * 0.38) + 32) / 2
          : 0;
      const shifted = translateRect(box, shiftX, 0);
      return scaleRectAroundCenter(shifted, isPlaying ? 1 : 0.86);
    },
    getLiveArtworkRect: () => heroArtworkRef.current?.getBoundingClientRect() ?? null,
    getArtworkRadius: () => 16,
    getLiveShellRect: () => {
      const dialog = dialogRef.current;
      if (!dialog) {
        return null;
      }
      return {
        rect: dialog.getBoundingClientRect(),
        borderRadius: 0,
      };
    },
  });

  const currentIsLocal = isLocalTrack(currentTrack);
  const effectiveDuration = duration > 0 ? duration : currentTrack?.durationSec ?? 0;
  const hasQueueControls = queue.length > 0 || Boolean(currentTrack);
  const upcomingCount = Math.max(0, queue.length - 1);

  useEffect(() => {
    if (isDesktopViewport === false && isNowPlayingOpen) {
      closeNowPlaying();
    }
  }, [isDesktopViewport, isNowPlayingOpen, closeNowPlaying]);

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

  useDialogA11y({
    open: isNowPlayingOpen,
    enabled: isDesktopViewport === true,
    onClose: closeNowPlaying,
    containerRef: dialogRef,
    initialFocusRef: closeButtonRef,
  });

  if (!dialogPresence.shouldRender) {
    return dialogPresence.artworkFlight ? (
      <PlayerArtworkFlight
        flight={dialogPresence.artworkFlight}
        track={currentTrack}
        isPlaying={isPlaying}
        onComplete={dialogPresence.handleArtworkFlightComplete}
      />
    ) : null;
  }

  const togglePanel = (panel: "queue" | "lyrics") => {
    if (panel === "lyrics" && currentIsLocal) {
      return;
    }
    if (activePanel === panel) {
      setPanelSwapCount(0);
      setActivePanel("none");
      return;
    }
    if (activePanel !== "none") {
      setPanelSwapCount((count) => count + 1);
    } else {
      setPanelSwapCount(0);
    }
    setActivePanel(panel);
  };

  const dialogContent = (
      <div
        ref={dialogRef}
        role="dialog"
        tabIndex={-1}
        aria-modal="true"
        aria-label="Trình phát toàn màn hình"
        aria-hidden={!dialogPresence.isVisible || undefined}
        data-state={dialogPresence.isVisible ? "open" : "closed"}
        data-motion={dialogPresence.motionPhase}
        data-shell-flight={dialogPresence.isShellFlightActive ? "true" : undefined}
        className="np-immersive apple-transition-dock apple-glass fixed inset-0 z-40 hidden flex-col overflow-hidden text-white min-[900px]:flex"
        style={dialogPresence.dockStyle}
      >
        <div className="apple-dock-backdrop pointer-events-none absolute inset-0 overflow-hidden">
          <NowPlayingBackdrop track={currentTrack} active={dialogPresence.isSettled} />
        </div>

        <div className="apple-dock-content relative z-10 flex h-full w-full flex-col">
          {/* Top bar: ultra-minimal clear glass Close button */}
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
          </header>

          {/* Main 2-column Apple Music stage (compositor-only GPU transforms) */}
          <div className="flex min-h-0 flex-1 items-center justify-center px-6 pb-20 pt-2 min-[1100px]:px-10">
            <div
              className="relative mx-auto flex h-full w-full max-w-6xl items-center justify-center"
              style={
                {
                  "--np-left-w": "min(440px, 44vw)",
                  "--np-panel-w": "min(420px, 38vw)",
                  "--np-panel-gap": "32px",
                  "--np-left-shift": "calc((var(--np-panel-w) + var(--np-panel-gap)) / -2)",
                  "--np-panel-x": "calc((var(--np-left-w) - var(--np-panel-w) + var(--np-panel-gap)) / 2)",
                } as CSSProperties
              }
            >
              {/* Left column: Hero artwork + Metadata + Actions + Waveform + Transport */}
              <div
                data-state={panelPresence.isVisible ? "open" : "closed"}
                className="apple-np-stage-shift flex w-[var(--np-left-w)] shrink-0 flex-col items-stretch justify-center gap-5"
                style={{
                  transform: panelPresence.isVisible
                    ? "translate3d(var(--np-left-shift), 0, 0)"
                    : "translate3d(0, 0, 0)",
                }}
              >
                <div className="flex justify-center">
                  <div
                    ref={heroArtworkSlotRef}
                    className={`relative aspect-square w-[min(380px,42dvh,100%)] rounded-2xl shadow-[0_24px_64px_rgba(0,0,0,0.56)] transition-transform duration-500 ease-[cubic-bezier(0.22,1.12,0.36,1)] motion-reduce:transition-none ${
                      isPlaying ? "scale-100" : "scale-[0.86]"
                    }`}
                  >
                    <ArtworkHalo track={currentTrack} active={dialogPresence.isSettled} />
                    <div
                      ref={heroArtworkRef}
                      data-shared-flying={dialogPresence.isArtworkFlying ? "true" : undefined}
                      className="relative z-10 h-full w-full"
                      style={{
                        opacity: dialogPresence.isArtworkFlying ? 0 : 1,
                        transition: dialogPresence.isArtworkFlying ? "none" : undefined,
                      }}
                    >
                      <TrackArtwork
                        track={currentTrack}
                        isPlaying={isPlaying}
                        sizeClass="h-full w-full"
                        iconSizeClass="h-20 w-20"
                        roundedClass="rounded-2xl"
                        quality="high"
                        priority
                      />
                    </div>
                  </div>
                </div>

                {/* Metadata + Actions */}
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <h2 className="truncate text-[22px] font-bold tracking-tight text-white">
                      {currentTrack ? currentTrack.title : "Chưa phát bài hát nào"}
                    </h2>
                    <p className="mt-0.5 truncate text-[16px] text-white/65">
                      {currentTrack
                        ? currentTrack.artist
                        : "Chọn một bài hát từ thư viện để bắt đầu"}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <LikeButton
                      track={currentTrack}
                      variant="desktop-bar"
                      theme="immersive"
                    />
                    <PlayerMoreMenu
                      track={currentTrack}
                      align="up"
                      onOpenQueue={() => {
                        if (activePanel !== "queue") {
                          togglePanel("queue");
                        }
                      }}
                      onOpenLyrics={() => {
                        if (!currentIsLocal && activePanel !== "lyrics") {
                          togglePanel("lyrics");
                        }
                      }}
                    />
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

                {/* Spacious pure-white Apple Music transport controls */}
                <div className="flex items-center justify-center gap-6">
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
                    className="apple-press flex h-12 w-12 min-h-[28px] min-w-[28px] cursor-pointer items-center justify-center rounded-full text-white hover:bg-white/12 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/85 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <SkipBack className="h-7 w-7 fill-current" aria-hidden="true" />
                  </button>

                  <button
                    type="button"
                    onClick={togglePlayPause}
                    disabled={!currentTrack}
                    aria-label={isPlaying ? "Tạm dừng" : "Phát nhạc"}
                    className="apple-play-glyph flex h-16 w-16 min-h-[28px] min-w-[28px] cursor-pointer items-center justify-center rounded-full text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white/85 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <PlayPauseMorphIcon isPlaying={isPlaying} iconClassName="h-9 w-9" />
                  </button>

                  <button
                    type="button"
                    onClick={() => nextTrack()}
                    disabled={!hasQueueControls}
                    aria-label="Bài tiếp theo"
                    className="apple-press flex h-12 w-12 min-h-[28px] min-w-[28px] cursor-pointer items-center justify-center rounded-full text-white hover:bg-white/12 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/85 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <SkipForward className="h-7 w-7 fill-current" aria-hidden="true" />
                  </button>

                  <RepeatCycleButton
                    repeatMode={repeatMode}
                    onClick={cycleRepeatMode}
                    sizeClass="h-10 w-10 min-h-[28px] min-w-[28px]"
                    theme="immersive"
                  />
                </div>

                {/* Persistent Apple Music volume bar */}
                <div className="flex items-center gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={toggleMute}
                    aria-label={isMuted ? "Bật tiếng" : "Tắt tiếng"}
                    className="apple-press flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-white/65 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/85"
                  >
                    <Volume1 className="h-4 w-4" aria-hidden="true" />
                  </button>

                  <VolumeSlider
                    value={isMuted ? 0 : volume}
                    onChange={setVolume}
                    theme="immersive"
                    size="compact"
                    className="min-w-0 flex-1"
                  />

                  <button
                    type="button"
                    onClick={() => {
                      if (isMuted) {
                        toggleMute();
                      }
                      setVolume(1);
                    }}
                    aria-label="Âm lượng tối đa"
                    className="apple-press flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-white/65 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/85"
                  >
                    <Volume2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </div>

              {/* Right column: Switchable Queue / SyncedLyrics dark panel (compositor-only GPU transform + opacity) */}
              {panelPresence.shouldRender ? (
                <div
                  aria-hidden={!panelPresence.isVisible || undefined}
                  data-state={panelPresence.isVisible ? "open" : "closed"}
                  className="apple-np-panel-fade absolute inset-y-0 left-1/2 flex items-center"
                  style={{
                    transform: "translate3d(var(--np-panel-x), 0, 0)",
                  }}
                >
                  <section
                    aria-label={
                      renderedPanel === "queue" ? "Hàng đợi phát" : "Lời bài hát"
                    }
                    className="flex h-full max-h-[min(640px,calc(100dvh-10rem))] w-[var(--np-panel-w)] min-w-[320px] flex-col overflow-hidden rounded-3xl border border-white/10 bg-[rgba(10,10,12,0.42)]"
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

                    <div
                      key={renderedPanel}
                      className={`${panelSwapCount > 0 ? "apple-panel-swap " : ""}flex min-h-0 flex-1 flex-col`}
                    >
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
                    </div>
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
  );

  return (
    <>
      {typeof document !== "undefined" ? createPortal(dialogContent, document.body) : null}
      <PlayerArtworkFlight
        flight={dialogPresence.artworkFlight}
        track={currentTrack}
        isPlaying={isPlaying}
        onComplete={dialogPresence.handleArtworkFlightComplete}
      />
    </>
  );
}
