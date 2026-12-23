"use client";

import {
  AlertCircle,
  Infinity as InfinityIcon,
  ListMusic,
  Quote,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume1,
  Volume2,
} from "lucide-react";
import {
  type CSSProperties,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useAnimatedPresence } from "../hooks/useAnimatedPresence";
import { useDialogA11y, useIsDesktopViewport } from "../hooks/useDialogA11y";
import { usePlayerDockTransition } from "../hooks/usePlayerDockTransition";
import { useSheetSwipeDismiss } from "../hooks/useSheetSwipeDismiss";
import { isLocalTrack } from "../lib/localLibrary";
import {
  type ArtworkMorphMetrics,
  computeArtworkMorphMetrics,
  measureLayoutBoxRelativeTo,
} from "../lib/mobilePlayerMorph";
import { usePlayerStore } from "../store/playerStore";
import { ArtworkHalo } from "./ArtworkHalo";
import { LyricsContent } from "./LyricsContent";
import { NowPlayingBackdrop } from "./NowPlayingBackdrop";
import {
  PlayPauseMorphIcon,
  getRepeatAriaLabel,
} from "./PlayerControlPrimitives";
import { PlayerMoreMenu } from "./PlayerMoreMenu";
import { QueueListContent } from "./QueueListContent";
import { TrackArtwork } from "./TrackArtwork";
import { VolumeSlider } from "./VolumeSlider";
import { WaveformScrubber } from "./WaveformScrubber";

type SheetTab = "now-playing" | "lyrics" | "queue";

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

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
  const sheetPresence = usePlayerDockTransition(isPlayerSheetOpen, "mobile");
  const subPanelPresence = useAnimatedPresence(activeTab !== "now-playing", {
    durationMs: 300,
  });
  const isDesktopViewport = useIsDesktopViewport();
  const dialogRef = useRef<HTMLElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const heroSlotRef = useRef<HTMLDivElement | null>(null);
  const miniSlotRef = useRef<HTMLSpanElement | null>(null);
  const [morphMetrics, setMorphMetrics] = useState<ArtworkMorphMetrics | null>(null);

  const measureMorph = useCallback(() => {
    const stage = stageRef.current;
    const hero = heroSlotRef.current;
    const mini = miniSlotRef.current;
    if (!stage || !hero || !mini) {
      return;
    }
    const heroBox = measureLayoutBoxRelativeTo(hero, stage);
    const miniBox = measureLayoutBoxRelativeTo(mini, stage);
    if (!heroBox || !miniBox) {
      return;
    }
    const next = computeArtworkMorphMetrics(heroBox, miniBox, 8);
    if (!next) {
      return;
    }
    setMorphMetrics((prev) => {
      if (
        prev &&
        prev.dx === next.dx &&
        prev.dy === next.dy &&
        prev.scale === next.scale &&
        prev.miniBorderRadiusPx === next.miniBorderRadiusPx
      ) {
        return prev;
      }
      return next;
    });
  }, []);

  useIsomorphicLayoutEffect(() => {
    if (!sheetPresence.shouldRender) {
      return;
    }
    measureMorph();

    const stage = stageRef.current;
    const observer =
      stage && typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => measureMorph())
        : null;
    if (observer && stage) {
      observer.observe(stage);
    }
    window.addEventListener("resize", measureMorph);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measureMorph);
    };
  }, [sheetPresence.shouldRender, measureMorph]);

  const currentIsLocal = isLocalTrack(currentTrack);
  const effectiveDuration = duration > 0 ? duration : currentTrack?.durationSec ?? 0;
  const hasQueueControls = queue.length > 0 || Boolean(currentTrack);
  const isSubView = activeTab !== "now-playing";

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
      if (isSubView) {
        setActiveTab("now-playing");
      } else {
        closePlayerSheet();
      }
    },
    containerRef: dialogRef,
    initialFocusRef: closeButtonRef,
  });

  useSheetSwipeDismiss({
    sheetRef: dialogRef,
    enabled: isDesktopViewport === false && sheetPresence.shouldRender,
    isVisible: sheetPresence.isVisible,
    onDismiss: closePlayerSheet,
  });

  if (!sheetPresence.shouldRender) {
    return null;
  }

  const openSubTab = (tab: "lyrics" | "queue") => {
    if ((tab === "lyrics" && currentIsLocal) || activeTab === tab) {
      return;
    }
    setSubTabSwapCount(activeTab !== "now-playing" ? (count) => count + 1 : 0);
    setActiveTab(tab);
  };

  const toggleBottomTab = (tab: "lyrics" | "queue") => {
    if (tab === "lyrics" && currentIsLocal) {
      return;
    }
    if (activeTab === tab) {
      setSubTabSwapCount(0);
      setActiveTab("now-playing");
      return;
    }
    openSubTab(tab);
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
      className="np-immersive apple-transition-dock fixed inset-0 z-40 flex flex-col overflow-hidden overscroll-y-contain bg-[#141416] text-white min-[900px]:hidden"
      style={
        {
          ...sheetPresence.dockStyle,
          paddingTop: "max(0.5rem, env(safe-area-inset-top))",
          paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))",
        } as CSSProperties
      }
    >
      <NowPlayingBackdrop
        track={currentTrack}
        active={sheetPresence.isSettled}
        subdued={isSubView}
      />

      <div className="relative z-10 flex min-h-0 flex-1 flex-col">
        {/* Top Apple Music grab handle */}
        <div className="relative z-20 flex shrink-0 justify-center pb-1 pt-0.5">
          <button
            ref={closeButtonRef}
            type="button"
            onClick={closePlayerSheet}
            aria-label="Thu nhỏ trình phát"
            title="Thu nhỏ trình phát"
            className="apple-press-subtle flex min-h-[32px] cursor-grab items-center justify-center rounded-full px-10 active:cursor-grabbing focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/85"
          >
            <span
              aria-hidden="true"
              className="h-1 w-10 rounded-full bg-white/35"
            />
          </button>
        </div>

        {/* Top / middle stage — no overflow-hidden so ArtworkHalo and menus bleed cleanly */}
        <div ref={stageRef} className="relative min-h-0 flex-1">
          {/* Layer 1: Now Playing stage with shared morphing artwork */}
          <div
            role="tabpanel"
            aria-label="Đang phát"
            className={`absolute inset-0 flex flex-col justify-between px-6 pb-3 pt-2 ${
              isSubView
                ? "pointer-events-none"
                : "pointer-events-auto [@media(max-height:680px)]:overflow-y-auto"
            }`}
          >
            {/* Large centered artwork slot (untransformed box for FLIP measurement) */}
            <div className="flex min-h-0 flex-1 items-center justify-center py-3">
              <div
                ref={heroSlotRef}
                className="relative aspect-square w-[min(316px,calc(100vw-72px),calc(38dvh-24px))]"
              >
                <div
                  aria-hidden={isSubView || undefined}
                  className={`apple-mobile-artwork-morph relative z-20 h-full w-full ${
                    isSubView ? "pointer-events-none" : ""
                  }`}
                  style={{
                    transform:
                      isSubView && morphMetrics
                        ? `translate3d(${morphMetrics.dx}px, ${morphMetrics.dy}px, 0) scale(${morphMetrics.scale})`
                        : `translate3d(0px, 0px, 0) scale(${isPlaying ? 1 : 0.82})`,
                  }}
                >
                  <ArtworkHalo
                    track={currentTrack}
                    active={sheetPresence.isSettled && activeTab === "now-playing"}
                  />
                  <div
                    className="relative z-10 h-full w-full overflow-hidden"
                    style={{
                      borderRadius:
                        isSubView && morphMetrics
                          ? `${morphMetrics.miniBorderRadiusPx}px`
                          : "16px",
                      boxShadow: isSubView
                        ? "0 8px 24px rgba(0, 0, 0, 0.36)"
                        : "0 24px 60px rgba(0, 0, 0, 0.58)",
                      transition:
                        "border-radius var(--duration-modal-enter) var(--ease-fluid-enter), box-shadow var(--duration-modal-enter) var(--ease-fluid-enter)",
                    }}
                  >
                    <TrackArtwork
                      track={currentTrack}
                      isPlaying={isPlaying}
                      sizeClass="h-full w-full"
                      iconSizeClass="h-20 w-20"
                      roundedClass="rounded-[inherit]"
                      quality="high"
                      priority
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Track metadata + Apple Music ••• Liquid Glass menu */}
            <div
              aria-hidden={isSubView || undefined}
              data-state={isSubView ? "closed" : "open"}
              className="apple-mobile-hero-meta relative z-30 shrink-0 space-y-2.5 pt-2"
            >
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <h2 className="truncate text-[20px] font-bold leading-tight tracking-tight text-white">
                    {currentTrack ? currentTrack.title : "Chưa phát bài hát nào"}
                  </h2>
                  <p className="mt-0.5 truncate text-[16px] leading-snug text-white/65">
                    {currentTrack
                      ? currentTrack.artist
                      : "Chọn một bài hát từ thư viện để bắt đầu"}
                  </p>
                </div>

                <PlayerMoreMenu
                  track={currentTrack}
                  align="up"
                  onOpenQueue={() => openSubTab("queue")}
                  onOpenLyrics={() => openSubTab("lyrics")}
                />
              </div>

              {playbackError ? (
                <div
                  role="alert"
                  className="flex items-center gap-2 rounded-xl border border-[#ff8a9a]/40 bg-[#3a141a]/90 px-3 py-2 text-[13px] text-[#ffb0be]"
                >
                  <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{playbackError}</span>
                </div>
              ) : null}
            </div>
          </div>

          {/* Layer 2: Persistent mini-header (always mounted for zero-jump FLIP measurement) */}
          <div
            aria-hidden={!isSubView || undefined}
            data-state={isSubView ? "open" : "closed"}
            className={`apple-mobile-mini-header absolute inset-x-0 top-0 px-5 pb-2 pt-1 ${
              isSubView ? "z-30" : "z-10"
            }`}
          >
            <div className="flex items-center gap-3">
              <button
                type="button"
                tabIndex={isSubView ? 0 : -1}
                onClick={() => setActiveTab("now-playing")}
                aria-label="Quay lại giao diện đang phát"
                className="apple-press-subtle flex min-h-[48px] min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-xl text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/85"
              >
                <span
                  ref={miniSlotRef}
                  aria-hidden="true"
                  className="h-12 w-12 shrink-0 rounded-lg"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[15px] font-semibold text-white">
                    {currentTrack ? currentTrack.title : "Chưa phát bài hát nào"}
                  </p>
                  <p className="truncate text-[13px] text-white/65">
                    {currentTrack
                      ? currentTrack.artist
                      : "Chọn một bài hát để bắt đầu"}
                  </p>
                </div>
              </button>

              {subPanelPresence.shouldRender ? (
                <PlayerMoreMenu
                  track={currentTrack}
                  align="down"
                  onOpenQueue={
                    activeTab === "queue" ? undefined : () => openSubTab("queue")
                  }
                  onOpenLyrics={
                    activeTab === "lyrics" ? undefined : () => openSubTab("lyrics")
                  }
                />
              ) : (
                <span aria-hidden="true" className="h-8 w-8 shrink-0" />
              )}
            </div>
          </div>

          {/* Layer 3: Sliding Queue / Lyrics tray clipped right above WaveformScrubber */}
          {subPanelPresence.shouldRender ? (
            <div
              aria-hidden={!subPanelPresence.isVisible || undefined}
              className={`absolute inset-x-0 bottom-0 top-[60px] z-10 overflow-hidden ${
                subPanelPresence.isVisible ? "pointer-events-auto" : "pointer-events-none"
              }`}
            >
              <div
                data-state={subPanelPresence.isVisible ? "open" : "closed"}
                className="apple-mobile-tray-rise flex h-full flex-col"
              >
                <div
                  role="tabpanel"
                  aria-label={renderedSubTab === "lyrics" ? "Lời bài hát" : "Hàng đợi"}
                  className="flex min-h-0 flex-1 flex-col"
                >
                  <div
                    key={renderedSubTab}
                    className={`${subTabSwapCount > 0 ? "apple-panel-swap " : ""}flex min-h-0 flex-1 flex-col`}
                  >
                    {renderedSubTab === "queue" ? (
                      <>
                        {/* 3 translucent pill toggles (Shuffle / Repeat / Autoplay) — Queue only */}
                        <div className="grid shrink-0 grid-cols-3 gap-2 px-5 pb-3 pt-2">
                          <button
                            type="button"
                            onClick={toggleShuffle}
                            aria-pressed={isShuffled}
                            aria-label={
                              isShuffled ? "Tắt phát ngẫu nhiên" : "Bật phát ngẫu nhiên"
                            }
                            className={`apple-press inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-1.5 rounded-full px-3 text-[12px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/85 ${
                              isShuffled
                                ? "bg-white/25 text-white"
                                : "bg-white/10 text-white/80 hover:bg-white/16"
                            }`}
                          >
                            <Shuffle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            <span className="truncate">Ngẫu nhiên</span>
                          </button>

                          <button
                            type="button"
                            onClick={cycleRepeatMode}
                            aria-pressed={repeatMode !== "off"}
                            aria-label={getRepeatAriaLabel(repeatMode)}
                            className={`apple-press inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-1.5 rounded-full px-3 text-[12px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/85 ${
                              repeatMode !== "off"
                                ? "bg-white/25 text-white"
                                : "bg-white/10 text-white/80 hover:bg-white/16"
                            }`}
                          >
                            {repeatMode === "one" ? (
                              <Repeat1 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            ) : (
                              <Repeat className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            )}
                            <span className="truncate">{repeatLabel}</span>
                          </button>

                          <button
                            type="button"
                            onClick={toggleAutoplay}
                            aria-pressed={autoplayEnabled}
                            aria-label="Tự động phát tiếp (Autoplay)"
                            className={`apple-press inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-1.5 rounded-full px-3 text-[12px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/85 ${
                              autoplayEnabled
                                ? "bg-white/25 text-white"
                                : "bg-white/10 text-white/80 hover:bg-white/16"
                            }`}
                          >
                            <InfinityIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            <span className="truncate">Autoplay</span>
                          </button>
                        </div>

                        <QueueListContent
                          variant="mobile"
                          theme="immersive"
                          hideCurrent
                          hideAutoplay
                        />
                      </>
                    ) : (
                      <LyricsContent
                        variant="mobile"
                        theme="immersive"
                        active={isPlayerSheetOpen && activeTab === "lyrics"}
                      />
                    )}
                  </div>
                </div>
              </div>
            </div>
          ) : null}
        </div>

        {/* Persistent Apple Music bottom chrome (never remounts or shifts between tabs) */}
        <div className="relative z-20 shrink-0 space-y-4 px-6 pb-1 pt-2">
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

          {/* Pure-white Apple Music transport row */}
          <div className="flex items-center justify-center gap-9">
            <button
              type="button"
              onClick={prevTrack}
              disabled={!hasQueueControls}
              aria-label="Bài trước"
              className="apple-press flex h-12 w-12 min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-full text-white hover:bg-white/12 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/85 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <SkipBack className="h-8 w-8 fill-current" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={togglePlayPause}
              disabled={!currentTrack}
              aria-label={isPlaying ? "Tạm dừng" : "Phát nhạc"}
              className="apple-play-btn flex h-16 w-16 min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-full text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white/85 disabled:cursor-not-allowed disabled:opacity-40"
              style={{ backgroundColor: "var(--accent-fill)" }}
            >
              <PlayPauseMorphIcon isPlaying={isPlaying} iconClassName="h-8 w-8" />
            </button>

            <button
              type="button"
              onClick={() => nextTrack()}
              disabled={!hasQueueControls}
              aria-label="Bài tiếp theo"
              className="apple-press flex h-12 w-12 min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-full text-white hover:bg-white/12 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/85 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <SkipForward className="h-8 w-8 fill-current" aria-hidden="true" />
            </button>
          </div>

          {/* Persistent Volume bar */}
          <div className="flex items-center gap-2.5">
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
              size="comfortable"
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

          {/* Bottom 3-icon utility bar (Lyrics / Autoplay / Queue) */}
          <footer className="flex items-center justify-around pt-0.5">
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
              title={
                currentIsLocal
                  ? "Lời bài hát không khả dụng cho nhạc trên máy"
                  : "Lời bài hát"
              }
              className={`apple-press flex h-11 w-11 min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/85 disabled:cursor-not-allowed disabled:opacity-35 ${
                !currentIsLocal && activeTab === "lyrics"
                  ? "bg-white/22 text-white"
                  : "text-white/65 hover:bg-white/10 hover:text-white"
              }`}
            >
              <Quote className="h-5 w-5" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={toggleAutoplay}
              aria-pressed={autoplayEnabled}
              aria-label="Tự động phát tiếp (Autoplay)"
              title="Tự động phát tiếp"
              className={`apple-press flex h-11 w-11 min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/85 ${
                autoplayEnabled
                  ? "bg-white/22 text-white"
                  : "text-white/65 hover:bg-white/10 hover:text-white"
              }`}
            >
              <InfinityIcon className="h-5 w-5" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => toggleBottomTab("queue")}
              aria-pressed={activeTab === "queue"}
              aria-label={
                activeTab === "queue" ? "Quay lại đang phát" : "Mở hàng đợi phát"
              }
              title="Hàng đợi phát"
              className={`apple-press flex h-11 w-11 min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/85 ${
                activeTab === "queue"
                  ? "bg-white/22 text-white"
                  : "text-white/65 hover:bg-white/10 hover:text-white"
              }`}
            >
              <ListMusic className="h-5 w-5" aria-hidden="true" />
            </button>
          </footer>
        </div>
      </div>
    </section>
  );
}
