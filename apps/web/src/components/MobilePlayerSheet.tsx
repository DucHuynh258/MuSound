"use client";

import {
  AlertCircle,
  ChevronDown,
  ChevronLeft,
  Infinity as InfinityIcon,
  ListMusic,
  Quote,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
} from "lucide-react";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { useAnimatedPresence } from "../hooks/useAnimatedPresence";
import { useDialogA11y, useIsDesktopViewport } from "../hooks/useDialogA11y";
import { usePlayerDockTransition } from "../hooks/usePlayerDockTransition";
import { isLocalTrack } from "../lib/localLibrary";
import { usePlayerStore } from "../store/playerStore";
import { ArtworkHalo } from "./ArtworkHalo";
import { LikeButton } from "./LikeButton";
import { LyricsContent } from "./LyricsContent";
import { NowPlayingBackdrop } from "./NowPlayingBackdrop";
import { OfflineDownloadButton } from "./OfflineDownloadButton";
import {
  getRepeatAriaLabel,
  MuteToggleButton,
  PlayPauseMorphIcon,
  RepeatCycleButton,
  ShuffleToggleButton,
  VolumeLevelIcon,
} from "./PlayerControlPrimitives";
import { PlaylistPickerButton } from "./PlaylistPickerButton";
import { QueueListContent } from "./QueueListContent";
import { TrackArtwork } from "./TrackArtwork";
import { VolumeSlider } from "./VolumeSlider";
import { WaveformScrubber } from "./WaveformScrubber";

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
  const autoplayEnabled = usePlayerStore((state) => state.autoplayEnabled);
  const volume = usePlayerStore((state) => state.volume);
  const isMuted = usePlayerStore((state) => state.isMuted);

  const togglePlayPause = usePlayerStore((state) => state.togglePlayPause);
  const prevTrack = usePlayerStore((state) => state.prevTrack);
  const nextTrack = usePlayerStore((state) => state.nextTrack);
  const seekTo = usePlayerStore((state) => state.seekTo);
  const toggleShuffle = usePlayerStore((state) => state.toggleShuffle);
  const cycleRepeatMode = usePlayerStore((state) => state.cycleRepeatMode);
  const toggleAutoplay = usePlayerStore((state) => state.toggleAutoplay);
  const setVolume = usePlayerStore((state) => state.setVolume);
  const toggleMute = usePlayerStore((state) => state.toggleMute);

  const [activeTab, setActiveTab] = useState<SheetTab>("now-playing");
  const [renderedSubTab, setRenderedSubTab] = useState<"lyrics" | "queue">("queue");
  const [subTabSwapCount, setSubTabSwapCount] = useState(0);
  const [isVolumeOpen, setIsVolumeOpen] = useState(false);
  const sheetPresence = usePlayerDockTransition(isPlayerSheetOpen, "mobile");
  const subPanelPresence = useAnimatedPresence(activeTab !== "now-playing", { durationMs: 240 });
  const volumePopoverPresence = useAnimatedPresence(isVolumeOpen, { durationMs: 220 });
  const isDesktopViewport = useIsDesktopViewport();
  const dialogRef = useRef<HTMLElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const volumeContainerRef = useRef<HTMLDivElement | null>(null);
  const volumeTimerRef = useRef<number | null>(null);
  const volumeInteractingRef = useRef(false);

  const currentIsLocal = isLocalTrack(currentTrack);
  const effectiveDuration = duration > 0 ? duration : currentTrack?.durationSec ?? 0;
  const hasQueueControls = queue.length > 0 || Boolean(currentTrack);
  const upcomingCount = Math.max(0, queue.length - 1);
  const displayVolumePercent = Math.round((isMuted ? 0 : volume) * 100);
  const isSubView = activeTab !== "now-playing";
  const subViewTitle = activeTab === "lyrics" ? "Lời bài hát" : "Tiếp theo";

  useEffect(() => {
    if (!isPlayerSheetOpen || isSubView) {
      setIsVolumeOpen(false);
      volumeInteractingRef.current = false;
    }
  }, [isPlayerSheetOpen, isSubView]);

  useEffect(() => {
    if (!isVolumeOpen) {
      if (volumeTimerRef.current !== null) {
        window.clearTimeout(volumeTimerRef.current);
        volumeTimerRef.current = null;
      }
      return;
    }

    const scheduleAutoClose = () => {
      if (volumeTimerRef.current !== null) {
        window.clearTimeout(volumeTimerRef.current);
        volumeTimerRef.current = null;
      }
      if (!volumeInteractingRef.current) {
        volumeTimerRef.current = window.setTimeout(() => {
          volumeTimerRef.current = null;
          setIsVolumeOpen(false);
        }, 3500);
      }
    };

    const handleOutsidePointerDown = (event: PointerEvent) => {
      if (!volumeContainerRef.current?.contains(event.target as Node)) {
        volumeInteractingRef.current = false;
        setIsVolumeOpen(false);
      }
    };

    const handleGlobalPointerEnd = () => {
      if (volumeInteractingRef.current) {
        volumeInteractingRef.current = false;
        scheduleAutoClose();
      }
    };

    scheduleAutoClose();
    document.addEventListener("pointerdown", handleOutsidePointerDown);
    window.addEventListener("pointerup", handleGlobalPointerEnd);
    window.addEventListener("pointercancel", handleGlobalPointerEnd);

    return () => {
      if (volumeTimerRef.current !== null) {
        window.clearTimeout(volumeTimerRef.current);
        volumeTimerRef.current = null;
      }
      document.removeEventListener("pointerdown", handleOutsidePointerDown);
      window.removeEventListener("pointerup", handleGlobalPointerEnd);
      window.removeEventListener("pointercancel", handleGlobalPointerEnd);
    };
  }, [isVolumeOpen, volume, isMuted]);

  useEffect(() => {
    if (activeTab === "lyrics" || activeTab === "queue") {
      setRenderedSubTab(activeTab);
    }
  }, [activeTab]);

  useEffect(() => {
    if (currentIsLocal && activeTab === "lyrics") {
      setActiveTab("now-playing");
    }
  }, [currentIsLocal, activeTab]);

  useDialogA11y({
    open: isPlayerSheetOpen,
    enabled: isDesktopViewport === false,
    onClose: () => {
      if (isVolumeOpen) {
        setIsVolumeOpen(false);
      } else if (isSubView) {
        setActiveTab("now-playing");
      } else {
        closePlayerSheet();
      }
    },
    containerRef: dialogRef,
    initialFocusRef: closeButtonRef,
  });

  if (!sheetPresence.shouldRender) {
    return null;
  }

  const toggleBottomTab = (tab: "lyrics" | "queue") => {
    if (tab === "lyrics" && currentIsLocal) {
      return;
    }
    if (activeTab === tab) {
      setSubTabSwapCount(0);
      setActiveTab("now-playing");
      return;
    }
    if (activeTab !== "now-playing") {
      setSubTabSwapCount((count) => count + 1);
    } else {
      setSubTabSwapCount(0);
    }
    setActiveTab(tab);
  };

  const repeatLabel =
    repeatMode === "one" ? "Lặp 1 bài" : repeatMode === "all" ? "Lặp tất cả" : "Lặp lại";

  return (
    <section
      ref={dialogRef}
      role="dialog"
      tabIndex={-1}
      aria-modal="true"
      aria-label="Trình phát toàn màn hình"
      aria-hidden={!sheetPresence.isVisible || undefined}
      data-state={sheetPresence.isVisible ? "open" : "closed"}
      className="np-immersive apple-transition-dock fixed inset-0 z-40 flex flex-col overflow-hidden bg-[#141416] text-white min-[900px]:hidden"
      style={
        {
          ...sheetPresence.dockStyle,
          paddingTop: "max(0.75rem, env(safe-area-inset-top))",
          paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))",
        } as CSSProperties
      }
    >
      <NowPlayingBackdrop
        track={currentTrack}
        active={isPlayerSheetOpen}
        subdued={activeTab !== "now-playing"}
      />

      <div className="relative z-10 flex min-h-0 flex-1 flex-col">
        {/* Header row */}
        <div className="relative z-20 flex shrink-0 flex-col items-center px-4 pb-1">
          <div className="grid w-full grid-cols-[1fr_auto_1fr] items-center gap-2">
            {isSubView ? (
              <>
                <button
                  type="button"
                  onClick={() => setActiveTab("now-playing")}
                  aria-label="Quay lại đang phát"
                  className="apple-press inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center gap-1 justify-self-start rounded-full px-2.5 pr-3.5 text-[14px] font-semibold text-white/95 hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/85"
                >
                  <ChevronLeft className="h-5 w-5 shrink-0" aria-hidden="true" />
                  <span>Đang phát</span>
                </button>
                <span className="truncate justify-self-center text-[15px] font-semibold text-white">
                  {subViewTitle}
                </span>
                <button
                  ref={closeButtonRef}
                  type="button"
                  onClick={closePlayerSheet}
                  aria-label="Thu nhỏ trình phát"
                  title="Thu nhỏ trình phát"
                  className="apple-press flex h-11 w-11 min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center justify-self-end rounded-full text-white/85 hover:bg-white/15 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/85"
                >
                  <ChevronDown className="h-6 w-6" aria-hidden="true" />
                </button>
              </>
            ) : (
              <>
                <button
                  ref={closeButtonRef}
                  type="button"
                  onClick={closePlayerSheet}
                  aria-label="Thu nhỏ trình phát"
                  title="Thu nhỏ trình phát"
                  className="apple-press flex h-11 w-11 min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center justify-self-start rounded-full text-white hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/85"
                >
                  <ChevronDown className="h-6 w-6" aria-hidden="true" />
                </button>
                <div aria-hidden="true" />
                <div ref={volumeContainerRef} className="relative justify-self-end">
                  <button
                    type="button"
                    onClick={() => setIsVolumeOpen((prev) => !prev)}
                    aria-expanded={isVolumeOpen}
                    aria-controls="mobile-volume-popover"
                    aria-label={
                      isMuted
                        ? "Âm lượng: Đang tắt tiếng. Nhấn để chỉnh"
                        : `Âm lượng: ${displayVolumePercent}%. Nhấn để chỉnh`
                    }
                    className={`apple-press flex h-11 w-11 min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-full hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/85 ${
                      isVolumeOpen ? "bg-white/18 text-white" : "text-white/90"
                    }`}
                  >
                    <VolumeLevelIcon
                      isMuted={isMuted}
                      volume={volume}
                      iconClassName="h-5 w-5"
                    />
                  </button>

                  {volumePopoverPresence.shouldRender ? (
                    <div
                      id="mobile-volume-popover"
                      role="group"
                      aria-label="Chỉnh âm lượng"
                      aria-hidden={!volumePopoverPresence.isVisible || undefined}
                      data-state={volumePopoverPresence.isVisible ? "open" : "closed"}
                      onPointerDown={() => {
                        volumeInteractingRef.current = true;
                        if (volumeTimerRef.current !== null) {
                          window.clearTimeout(volumeTimerRef.current);
                          volumeTimerRef.current = null;
                        }
                      }}
                      className={`apple-glass-clear apple-transition-overlay absolute right-0 top-full z-30 mt-2 flex origin-top-right items-center gap-2 rounded-full py-1 pl-1 pr-3.5 ${
                        volumePopoverPresence.isVisible
                          ? "translate-y-0 scale-100 opacity-100 pointer-events-auto"
                          : "-translate-y-1.5 scale-[0.94] opacity-0 pointer-events-none"
                      }`}
                    >
                      <MuteToggleButton
                        isMuted={isMuted}
                        volume={volume}
                        onClick={toggleMute}
                        sizeClass="h-10 w-10 min-h-[40px] min-w-[40px]"
                        theme="immersive"
                      />
                      <VolumeSlider
                        value={isMuted ? 0 : volume}
                        onChange={setVolume}
                        theme="immersive"
                        size="comfortable"
                        className="w-36"
                      />
                      <span className="w-9 shrink-0 text-right text-[12px] font-medium tabular-nums text-white/85">
                        {displayVolumePercent}%
                      </span>
                    </div>
                  ) : null}
                </div>
              </>
            )}
          </div>
        </div>

        {/* No overflow-hidden so ArtworkHalo bleeds seamlessly behind header & footer */}
        <div className="relative min-h-0 flex-1">
          {/* Now Playing layer (stays mounted so transitions glide smoothly both ways) */}
          <div
            role="tabpanel"
            aria-label="Đang phát"
            aria-hidden={activeTab !== "now-playing" || undefined}
            data-state={activeTab === "now-playing" ? "open" : "closed"}
            className={`apple-transition-sheet absolute inset-0 flex flex-col ${
              activeTab === "now-playing"
                ? "translate-y-0 scale-100 opacity-100 pointer-events-auto"
                : "-translate-y-3 scale-[0.94] opacity-0 pointer-events-none"
            }`}
          >
            <div className="flex min-h-0 flex-1 flex-col justify-between px-6 py-2 [@media(max-height:680px)]:overflow-y-auto">
            {/* Large Artwork */}
            <div className="flex flex-1 items-center justify-center py-4">
              <div
                className={`relative aspect-square w-[min(290px,36dvh,100%)] rounded-3xl shadow-[0_20px_52px_rgba(0,0,0,0.5)] transition-transform duration-300 ease-[var(--ease-apple)] motion-reduce:transition-none ${
                  isPlaying ? "scale-100" : "scale-[0.92]"
                }`}
              >
                <ArtworkHalo
                  track={currentTrack}
                  active={isPlayerSheetOpen && activeTab === "now-playing"}
                />
                <div className="relative z-10 h-full w-full">
                  <TrackArtwork
                    track={currentTrack}
                    isPlaying={isPlaying}
                    sizeClass="h-full w-full"
                    iconSizeClass="h-20 w-20"
                    roundedClass="rounded-3xl"
                    quality="high"
                    priority
                  />
                </div>
              </div>
            </div>

            {/* Track info + Scrubber + Transport + Volume */}
            <div className="space-y-4 pb-2">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <h2 className="truncate text-[21px] font-bold tracking-tight text-white">
                    {currentTrack ? currentTrack.title : "Chưa phát bài hát nào"}
                  </h2>
                  <p className="mt-0.5 truncate text-[15px] text-white/80">
                    {currentTrack
                      ? currentTrack.artist
                      : "Chọn một bài hát từ thư viện để bắt đầu"}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-0.5">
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
                  <LikeButton
                    track={currentTrack}
                    variant="mobile-sheet"
                    theme="immersive"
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

              {/* Scrubber */}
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
                barCount={44}
              />

              {/* Playback controls */}
              <div className="flex items-center justify-between gap-2">
                <ShuffleToggleButton
                  isShuffled={isShuffled}
                  onClick={toggleShuffle}
                  sizeClass="h-11 w-11 min-h-[44px] min-w-[44px]"
                  theme="immersive"
                />

                <button
                  type="button"
                  onClick={prevTrack}
                  disabled={!hasQueueControls}
                  aria-label="Bài trước"
                  className="apple-press flex h-11 w-11 min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-full text-white hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/85 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <SkipBack className="h-6 w-6 fill-current" aria-hidden="true" />
                </button>

                <button
                  type="button"
                  onClick={togglePlayPause}
                  disabled={!currentTrack}
                  aria-label={isPlaying ? "Tạm dừng" : "Phát nhạc"}
                  className="apple-play-btn flex h-16 w-16 min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-full bg-[var(--accent-fill)] text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white/85 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <PlayPauseMorphIcon isPlaying={isPlaying} iconClassName="h-7 w-7" />
                </button>

                <button
                  type="button"
                  onClick={() => nextTrack()}
                  disabled={!hasQueueControls}
                  aria-label="Bài tiếp theo"
                  className="apple-press flex h-11 w-11 min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-full text-white hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/85 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <SkipForward className="h-6 w-6 fill-current" aria-hidden="true" />
                </button>

                <RepeatCycleButton
                  repeatMode={repeatMode}
                  onClick={cycleRepeatMode}
                  sizeClass="h-11 w-11 min-h-[44px] min-w-[44px]"
                  theme="immersive"
                />
              </div>
            </div>
            </div>
          </div>

          {/* Queue / Lyrics sub-panel layer with smooth enter/exit */}
          {subPanelPresence.shouldRender ? (
            <div
              aria-hidden={!subPanelPresence.isVisible || undefined}
              data-state={subPanelPresence.isVisible ? "open" : "closed"}
              className={`apple-transition-sheet absolute inset-0 flex flex-col ${
                subPanelPresence.isVisible
                  ? "translate-y-0 opacity-100 pointer-events-auto"
                  : "translate-y-10 opacity-0 pointer-events-none"
              }`}
            >
              {/* Compact mini-header with artwork, title, Like, and Shuffle/Repeat/Autoplay pills */}
              <div className="shrink-0 space-y-3 border-b border-white/12 px-5 pb-3 pt-1">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setActiveTab("now-playing")}
                    aria-label="Quay lại giao diện đang phát"
                    className="apple-press-subtle flex min-h-[44px] min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-xl text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/85"
                  >
                    <TrackArtwork
                      track={currentTrack}
                      isPlaying={isPlaying}
                      sizeClass="h-11 w-11"
                      iconSizeClass="h-5 w-5"
                      roundedClass="rounded-lg"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[15px] font-semibold text-white">
                        {currentTrack ? currentTrack.title : "Chưa phát bài hát nào"}
                      </p>
                      <p className="truncate text-[13px] text-white/80">
                        {currentTrack
                          ? currentTrack.artist
                          : "Chọn một bài hát để bắt đầu"}
                      </p>
                    </div>
                  </button>
                  <LikeButton
                    track={currentTrack}
                    variant="mobile-sheet"
                    theme="immersive"
                  />
                </div>

                <div className="flex items-center gap-2 overflow-x-auto">
                  <button
                    type="button"
                    onClick={toggleShuffle}
                    aria-pressed={isShuffled}
                    aria-label={isShuffled ? "Tắt phát ngẫu nhiên" : "Bật phát ngẫu nhiên"}
                    className={`apple-press inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-[12px] font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/85 ${
                      isShuffled
                        ? "bg-white text-[#141416]"
                        : "bg-white/14 text-white/90 hover:bg-white/20"
                    }`}
                  >
                    <Shuffle className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Ngẫu nhiên</span>
                  </button>

                  <button
                    type="button"
                    onClick={cycleRepeatMode}
                    aria-pressed={repeatMode !== "off"}
                    aria-label={getRepeatAriaLabel(repeatMode)}
                    className={`apple-press inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-[12px] font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/85 ${
                      repeatMode !== "off"
                        ? "bg-white text-[#141416]"
                        : "bg-white/14 text-white/90 hover:bg-white/20"
                    }`}
                  >
                    {repeatMode === "one" ? (
                      <Repeat1 className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <Repeat className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>{repeatLabel}</span>
                  </button>

                  <button
                    type="button"
                    onClick={toggleAutoplay}
                    aria-pressed={autoplayEnabled}
                    aria-label="Tự động phát tiếp (Autoplay)"
                    className={`apple-press inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-[12px] font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/85 ${
                      autoplayEnabled
                        ? "bg-white text-[#141416]"
                        : "bg-white/14 text-white/90 hover:bg-white/20"
                    }`}
                  >
                    <InfinityIcon className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Autoplay</span>
                  </button>
                </div>
              </div>

              {/* Active panel content */}
              <div
                role="tabpanel"
                aria-label={renderedSubTab === "lyrics" ? "Lời bài hát" : "Hàng đợi"}
                className="flex min-h-0 flex-1 flex-col bg-[rgba(10,10,12,0.28)]"
              >
                <div
                  key={renderedSubTab}
                  className={`${subTabSwapCount > 0 ? "apple-panel-swap " : ""}flex min-h-0 flex-1 flex-col`}
                >
                  {renderedSubTab === "lyrics" ? (
                    <LyricsContent
                      variant="mobile"
                      theme="immersive"
                      active={isPlayerSheetOpen && activeTab === "lyrics"}
                    />
                  ) : (
                    <QueueListContent
                      variant="mobile"
                      theme="immersive"
                      hideCurrent
                      hideAutoplay
                    />
                  )}
                </div>
              </div>

              {/* Persistent compact scrubber & transport */}
              <div className="shrink-0 space-y-2 border-t border-white/12 px-5 pb-2 pt-3">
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
                  barCount={44}
                />

                <div className="flex items-center justify-center gap-6">
                  <button
                    type="button"
                    onClick={prevTrack}
                    disabled={!hasQueueControls}
                    aria-label="Bài trước"
                    className="apple-press flex h-11 w-11 min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-full text-white hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/85 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <SkipBack className="h-6 w-6 fill-current" aria-hidden="true" />
                  </button>

                  <button
                    type="button"
                    onClick={togglePlayPause}
                    disabled={!currentTrack}
                    aria-label={isPlaying ? "Tạm dừng" : "Phát nhạc"}
                    className="apple-play-btn apple-play-btn-compact flex h-12 w-12 min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-full bg-[var(--accent-fill)] text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/85 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <PlayPauseMorphIcon isPlaying={isPlaying} iconClassName="h-5 w-5" />
                  </button>

                  <button
                    type="button"
                    onClick={() => nextTrack()}
                    disabled={!hasQueueControls}
                    aria-label="Bài tiếp theo"
                    className="apple-press flex h-11 w-11 min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-full text-white hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/85 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <SkipForward className="h-6 w-6 fill-current" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </div>
          ) : null}
        </div>

        {/* Bottom bar: Lyrics & Queue toggles (no SharePlay emoji reaction bar) */}
        <footer className="relative z-20 flex shrink-0 items-center justify-center gap-6 px-6 pt-1">
          <button
            type="button"
            disabled={currentIsLocal}
            onClick={() => toggleBottomTab("lyrics")}
            aria-pressed={!currentIsLocal && activeTab === "lyrics"}
            aria-label={
              currentIsLocal
                ? "Lời bài hát không khả dụng cho nhạc trên máy"
                : activeTab === "lyrics"
                  ? "Quay lại đang phát"
                  : "Mở lời bài hát"
            }
            className={`apple-press flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center gap-2 rounded-full px-5 text-[13px] font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/85 disabled:cursor-not-allowed disabled:opacity-40 ${
              !currentIsLocal && activeTab === "lyrics"
                ? "bg-white text-[#141416]"
                : "text-white/85 hover:bg-white/15 hover:text-white"
            }`}
          >
            <Quote className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Lời bài hát</span>
          </button>

          <button
            type="button"
            onClick={() => toggleBottomTab("queue")}
            aria-pressed={activeTab === "queue"}
            aria-label={
              activeTab === "queue" ? "Quay lại đang phát" : "Mở hàng đợi phát"
            }
            className={`apple-press flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center gap-2 rounded-full px-5 text-[13px] font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/85 ${
              activeTab === "queue"
                ? "bg-white text-[#141416]"
                : "text-white/85 hover:bg-white/15 hover:text-white"
            }`}
          >
            <ListMusic className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Tiếp theo</span>
            {upcomingCount > 0 ? (
              <span className="tabular-nums text-[12px] font-bold">
                {upcomingCount}
              </span>
            ) : null}
          </button>
        </footer>
      </div>
    </section>
  );
}
