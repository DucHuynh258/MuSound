"use client";

import type { LyricsSearchCandidate } from "@musound/shared";
import {
  AlertCircle,
  ArrowDown,
  Crosshair,
  Loader2,
  Music2,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { isLocalTrack } from "../lib/localLibrary";
import { useLyricsStore } from "../store/lyricsStore";
import { usePlayerStore } from "../store/playerStore";

const MANUAL_SCROLL_PAUSE_MS = 4_000;
const LYRICS_FOCAL_RATIO = 0.42;

interface LyricsContentProps {
  variant: "desktop" | "mobile";
  active?: boolean;
  theme?: "adaptive" | "immersive";
}

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function isScrollIntentKey(key: string): boolean {
  return (
    key === "ArrowUp" ||
    key === "ArrowDown" ||
    key === "PageUp" ||
    key === "PageDown" ||
    key === "Home" ||
    key === "End"
  );
}

function formatDuration(sec: number): string {
  const safe = Math.max(0, Math.round(sec));
  const mins = Math.floor(safe / 60);
  const rem = safe % 60;
  return `${mins}:${String(rem).padStart(2, "0")}`;
}

function formatOffsetSec(offsetSec: number): string {
  const safe = Math.abs(offsetSec) < 0.0005 ? 0 : offsetSec;
  const fixed = safe.toFixed(1);
  return safe > 0 ? `+${fixed}s` : `${fixed}s`;
}

function getStatusBadgeLabel(status: LyricsSearchCandidate["status"]): string {
  if (status === "synced") return "Đồng bộ";
  if (status === "plain") return "Lời thường";
  if (status === "instrumental") return "Không lời";
  return "";
}

export function LyricsContent({
  variant,
  active = true,
  theme = "adaptive",
}: LyricsContentProps) {
  const currentTrack = usePlayerStore((state) => state.currentTrack);
  const currentTime = usePlayerStore((state) => state.currentTime);

  const trackId = useLyricsStore((state) => state.trackId);
  const lyrics = useLyricsStore((state) => state.lyrics);
  const loading = useLyricsStore((state) => state.loading);
  const error = useLyricsStore((state) => state.error);
  const activeLineIndex = useLyricsStore((state) => state.activeLineIndex);
  const searchResults = useLyricsStore((state) => state.searchResults);
  const searching = useLyricsStore((state) => state.searching);
  const searchError = useLyricsStore((state) => state.searchError);
  const applyingSelection = useLyricsStore((state) => state.applyingSelection);
  const savingOffset = useLyricsStore((state) => state.savingOffset);
  const offsetError = useLyricsStore((state) => state.offsetError);

  const loadLyrics = useLyricsStore((state) => state.loadLyrics);
  const searchManualLyrics = useLyricsStore((state) => state.searchManualLyrics);
  const applyManualLyrics = useLyricsStore((state) => state.applyManualLyrics);
  const clearManualSearch = useLyricsStore((state) => state.clearManualSearch);
  const setOffset = useLyricsStore((state) => state.setOffset);
  const nudgeOffset = useLyricsStore((state) => state.nudgeOffset);
  const syncLineToCurrentTime = useLyricsStore((state) => state.syncLineToCurrentTime);
  const syncTime = useLyricsStore((state) => state.syncTime);
  const seekToLine = useLyricsStore((state) => state.seekToLine);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const lineRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const pauseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [autoScrollPaused, setAutoScrollPaused] = useState(false);
  const [manualSearchOpen, setManualSearchOpen] = useState(false);
  const [manualQuery, setManualQuery] = useState("");
  const [hasSearchedManual, setHasSearchedManual] = useState(false);
  const [syncPanelOpen, setSyncPanelOpen] = useState(false);
  const [pickSyncLineMode, setPickSyncLineMode] = useState(false);
  const [isHoveringList, setIsHoveringList] = useState(false);
  const [isAtTop, setIsAtTop] = useState(true);

  const scrollToActiveLine = useCallback((index: number, behavior?: ScrollBehavior) => {
    const container = containerRef.current;
    const lineEl = lineRefs.current[index];
    if (!container || !lineEl) {
      return;
    }

    const scrollBehavior = behavior ?? (prefersReducedMotion() ? "auto" : "smooth");
    const containerRect = container.getBoundingClientRect();
    const lineRect = lineEl.getBoundingClientRect();
    const focalOffset = container.clientHeight * LYRICS_FOCAL_RATIO;
    const targetTop =
      containerRect.height > 0
        ? container.scrollTop +
          (lineRect.top - containerRect.top) -
          focalOffset +
          lineRect.height / 2
        : lineEl.offsetTop - focalOffset + lineEl.clientHeight / 2;

    container.scrollTo({
      top: Math.max(0, targetTop),
      behavior: scrollBehavior,
    });
  }, []);

  const clearPauseTimer = useCallback(() => {
    if (pauseTimerRef.current) {
      clearTimeout(pauseTimerRef.current);
      pauseTimerRef.current = null;
    }
  }, []);

  const pauseAutoScroll = useCallback(() => {
    setAutoScrollPaused(true);
    clearPauseTimer();
    pauseTimerRef.current = setTimeout(() => {
      setAutoScrollPaused(false);
      pauseTimerRef.current = null;
    }, MANUAL_SCROLL_PAUSE_MS);
  }, [clearPauseTimer]);

  const resumeAutoScroll = useCallback(() => {
    clearPauseTimer();
    setAutoScrollPaused(false);
    if (activeLineIndex >= 0) {
      scrollToActiveLine(activeLineIndex);
    }
  }, [activeLineIndex, clearPauseTimer, scrollToActiveLine]);

  useEffect(() => clearPauseTimer, [clearPauseTimer]);

  useEffect(() => {
    if (!active || !currentTrack || isLocalTrack(currentTrack)) {
      return;
    }
    setAutoScrollPaused(false);
    setManualSearchOpen(false);
    setHasSearchedManual(false);
    setManualQuery("");
    setSyncPanelOpen(false);
    setPickSyncLineMode(false);
    setIsAtTop(true);
    containerRef.current?.scrollTo({ top: 0, behavior: "auto" });
    lineRefs.current = [];
    void loadLyrics(currentTrack.id);
  }, [active, currentTrack?.id, currentTrack?.sourceType, loadLyrics]);

  useEffect(() => {
    if (!active) {
      return;
    }
    syncTime(currentTime);
  }, [active, currentTime, lyrics, syncTime]);

  useEffect(() => {
    if (
      !active ||
      autoScrollPaused ||
      manualSearchOpen ||
      pickSyncLineMode ||
      lyrics?.status !== "synced" ||
      trackId !== currentTrack?.id ||
      activeLineIndex < 0
    ) {
      return;
    }
    scrollToActiveLine(activeLineIndex);
  }, [
    active,
    activeLineIndex,
    autoScrollPaused,
    currentTrack?.id,
    lyrics?.status,
    manualSearchOpen,
    pickSyncLineMode,
    scrollToActiveLine,
    trackId,
  ]);

  const handleManualSearchSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!currentTrack || isLocalTrack(currentTrack)) {
      return;
    }
    setHasSearchedManual(true);
    void searchManualLyrics(currentTrack.id, manualQuery);
  };

  const handleApplyCandidate = async (candidate: LyricsSearchCandidate) => {
    if (!currentTrack || isLocalTrack(currentTrack)) {
      return;
    }
    await applyManualLyrics(currentTrack.id, candidate);
    setManualSearchOpen(false);
    setHasSearchedManual(false);
  };

  const openManualSearch = () => {
    setManualQuery("");
    setManualSearchOpen(true);
  };

  const closeManualSearch = () => {
    setManualSearchOpen(false);
    setHasSearchedManual(false);
    clearManualSearch();
  };

  const isImmersive = theme === "immersive";
  const rootThemeClass = isImmersive ? "np-immersive" : "";
  const paddingClass = variant === "mobile" ? "px-6 py-4" : "px-4 py-4";
  const accentBadgeClass = isImmersive
    ? "bg-[#ff375f]/25 text-[#ff99ac]"
    : "bg-[var(--accent)]/15 text-[var(--accent-text)]";
  const syncControlSurfaceClass = isImmersive
    ? "bg-white/15 hover:bg-white/25"
    : "bg-black/5 hover:opacity-80 dark:bg-white/10";

  if (!currentTrack) {
    return (
      <div
        className={`flex flex-1 flex-col items-center justify-center gap-2 px-6 py-12 text-center ${rootThemeClass}`.trim()}
      >
        <Music2 className="h-8 w-8 text-[var(--label-2)] opacity-60" aria-hidden="true" />
        <p className="text-[15px] font-semibold text-[var(--label)]">Chưa phát bài hát nào</p>
        <p className="text-[13px] text-[var(--label-2)]">
          Chọn một bài hát để xem lời bài hát đồng bộ.
        </p>
      </div>
    );
  }

  if (isLocalTrack(currentTrack)) {
    return (
      <div
        className={`flex flex-1 flex-col items-center justify-center gap-2 px-6 py-12 text-center ${rootThemeClass}`.trim()}
      >
        <Music2 className="h-8 w-8 text-[var(--label-2)] opacity-60" aria-hidden="true" />
        <p className="text-[15px] font-semibold text-[var(--label)]">
          Không hỗ trợ lời bài hát cho nhạc trên máy
        </p>
        <p className="text-[13px] text-[var(--label-2)]">
          Lời bài hát hiện chưa hỗ trợ cho nhạc từ thiết bị.
        </p>
      </div>
    );
  }

  if (manualSearchOpen) {
    return (
      <div className={`flex min-h-0 flex-1 flex-col gap-3 ${paddingClass} ${rootThemeClass}`.trim()}>
        <div className="flex items-center justify-between gap-2">
          <p className="text-[14px] font-semibold text-[var(--label)]">Tìm lời thủ công</p>
          <button
            type="button"
            onClick={closeManualSearch}
            className="apple-press inline-flex min-h-[36px] cursor-pointer items-center gap-1 rounded-full bg-[var(--fill-subtle)] px-3 text-[12px] font-semibold text-[var(--label-2)] hover:text-[var(--label)]"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Đóng</span>
          </button>
        </div>

        <form onSubmit={handleManualSearchSubmit} className="flex items-center gap-2">
          <input
            type="search"
            value={manualQuery}
            onChange={(event) => setManualQuery(event.target.value)}
            placeholder="Nhập tên bài hát hoặc nghệ sĩ..."
            aria-label="Từ khóa tìm lời bài hát"
            className={`min-h-[40px] min-w-0 flex-1 rounded-xl bg-[var(--fill-subtle)] px-3 text-[13px] text-[var(--label)] placeholder:text-[var(--label-2)] focus:outline-none focus:ring-2 ${
              isImmersive ? "focus:ring-white/80" : "focus:ring-[var(--accent)]"
            }`}
          />
          <button
            type="submit"
            disabled={searching || applyingSelection}
            className="apple-press inline-flex min-h-[40px] shrink-0 cursor-pointer items-center gap-1 rounded-xl bg-[var(--accent-fill)] px-2.5 text-[12px] font-semibold text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {searching ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Search className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>Tìm</span>
          </button>
        </form>

        {searchError && (
          <p className="rounded-xl bg-[var(--fill-subtle)] px-3 py-2 text-[12px] text-[var(--danger-text)]">
            {searchError}
          </p>
        )}

        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto">
          {searching && (
            <div className="flex items-center justify-center gap-2 py-8 text-[13px] text-[var(--label-2)]">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>Đang tìm lời bài hát...</span>
            </div>
          )}

          {!searching && hasSearchedManual && searchResults.length === 0 && !searchError && (
            <p className="py-8 text-center text-[13px] text-[var(--label-2)]">
              Không tìm thấy kết quả phù hợp. Thử rút gọn tên bài hát.
            </p>
          )}

          {searchResults.map((candidate) => (
            <button
              key={candidate.id}
              type="button"
              disabled={applyingSelection}
              onClick={() => void handleApplyCandidate(candidate)}
              className="apple-press flex w-full items-center justify-between gap-3 rounded-xl bg-[var(--fill-subtle)] px-3 py-2.5 text-left hover:opacity-90 disabled:opacity-50"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] font-semibold text-[var(--label)]">
                  {candidate.trackName || "(Không rõ tên bài)"}
                </p>
                <p className="truncate text-[12px] text-[var(--label-2)]">
                  {candidate.artistName || "Nghệ sĩ chưa rõ"} · {formatDuration(candidate.durationSec)}
                </p>
              </div>
              <span
                className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                  candidate.status === "synced"
                    ? accentBadgeClass
                    : isImmersive
                      ? "bg-white/15 text-[var(--label-2)]"
                      : "bg-white/10 text-[var(--label-2)]"
                }`}
              >
                {getStatusBadgeLabel(candidate.status)}
              </span>
            </button>
          ))}
        </div>
      </div>
    );
  }

  const isCurrentTrackLoading = loading || (trackId !== currentTrack.id && !error);
  if (isCurrentTrackLoading) {
    return (
      <div
        role="status"
        aria-live="polite"
        className={`flex flex-1 flex-col justify-center gap-4 ${paddingClass} ${rootThemeClass}`.trim()}
      >
        <span className="sr-only">Đang tìm lời bài hát...</span>
        <div
          aria-hidden="true"
          className={`space-y-4 ${isImmersive ? "pr-6" : "pr-3"}`}
        >
          {["w-[78%]", "w-[92%]", "w-[64%]"].map((widthClass, idx) => (
            <div
              key={widthClass}
              className={`animate-pulse rounded-xl motion-reduce:animate-none ${
                isImmersive
                  ? idx === 1
                    ? "h-8 bg-white/25"
                    : "h-7 bg-white/14"
                  : idx === 1
                    ? "h-6 bg-[var(--fill-subtle)]"
                    : "h-5 bg-[var(--fill-subtle)] opacity-70"
              } ${widthClass}`}
            />
          ))}
        </div>
        <p className="text-[13px] font-medium text-[var(--label-2)]">
          Đang tìm lời bài hát...
        </p>
      </div>
    );
  }

  if (error) {
    return (
      <div
        className={`flex flex-1 flex-col items-center justify-center gap-3 px-6 py-12 text-center ${rootThemeClass}`.trim()}
      >
        <AlertCircle className="h-7 w-7 text-[var(--danger-text)]" aria-hidden="true" />
        <div className="space-y-1">
          <p className="text-[15px] font-semibold text-[var(--label)]">
            Không thể tải lời bài hát
          </p>
          <p className="text-[13px] text-[var(--label-2)]">{error}</p>
        </div>
        <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={() => void loadLyrics(currentTrack.id, { force: true })}
            className="apple-press inline-flex min-h-[44px] items-center gap-2 rounded-full bg-[var(--fill-subtle)] px-4 text-[13px] font-semibold text-[var(--accent-text)] hover:opacity-85"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            <span>Thử lại</span>
          </button>
          <button
            type="button"
            onClick={openManualSearch}
            className="apple-press inline-flex min-h-[44px] items-center gap-2 rounded-full bg-[var(--fill-subtle)] px-4 text-[13px] font-semibold text-[var(--label)] hover:opacity-85"
          >
            <Search className="h-4 w-4" aria-hidden="true" />
            <span>Tìm lời thủ công</span>
          </button>
        </div>
      </div>
    );
  }

  if (!lyrics || lyrics.status === "not_found") {
    return (
      <div
        className={`flex flex-1 flex-col items-center justify-center gap-3 px-6 py-12 text-center ${rootThemeClass}`.trim()}
      >
        <Music2 className="h-8 w-8 text-[var(--label-2)] opacity-60" aria-hidden="true" />
        <div className="space-y-1">
          <p className="text-[15px] font-semibold text-[var(--label)]">
            Chưa tìm thấy lời bài hát
          </p>
          <p className="text-[13px] text-[var(--label-2)]">
            Hiện chưa có lời bài hát cho bản nhạc này.
          </p>
        </div>
        <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={() => void loadLyrics(currentTrack.id, { force: true })}
            className="apple-press inline-flex min-h-[44px] items-center gap-2 rounded-full bg-[var(--fill-subtle)] px-4 text-[13px] font-semibold text-[var(--accent-text)] hover:opacity-85"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            <span>Thử lại</span>
          </button>
          <button
            type="button"
            onClick={openManualSearch}
            className="apple-press inline-flex min-h-[44px] items-center gap-2 rounded-full bg-[var(--fill-subtle)] px-4 text-[13px] font-semibold text-[var(--label)] hover:opacity-85"
          >
            <Search className="h-4 w-4" aria-hidden="true" />
            <span>Tìm lời thủ công</span>
          </button>
        </div>
      </div>
    );
  }

  const toolbarPillClass = isImmersive
    ? "border border-white/[0.12] bg-white/[0.10] text-white/85 backdrop-blur-md hover:bg-white/[0.18] hover:text-white"
    : "bg-[var(--fill-subtle)] text-[var(--label-2)] hover:text-[var(--label)]";

  const switchLyricsAction = (
    <button
      type="button"
      onClick={openManualSearch}
      className={`apple-press inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 ${
        isImmersive ? "focus-visible:outline-white/80" : "focus-visible:outline-[var(--accent)]"
      } ${toolbarPillClass}`}
    >
      <Search className="h-3 w-3" aria-hidden="true" />
      <span>Đổi lời</span>
    </button>
  );

  if (lyrics.status === "instrumental") {
    return (
      <div
        className={`flex flex-1 flex-col items-center justify-center gap-3 px-6 py-12 text-center ${rootThemeClass}`.trim()}
      >
        <Music2 className="h-8 w-8 text-[var(--accent-text)]" aria-hidden="true" />
        <p
          className={`font-bold tracking-tight text-[var(--label)] ${
            isImmersive ? "text-[22px]" : "text-[16px]"
          }`}
        >
          Nhạc không lời
        </p>
        <p className="text-[13px] text-[var(--label-2)]">
          Bản nhạc này là nhạc cụ và không có lời hát.
        </p>
        <div className="mt-1">{switchLyricsAction}</div>
      </div>
    );
  }

  if (lyrics.status === "plain") {
    return (
      <div className={`relative flex min-h-0 flex-1 flex-col ${rootThemeClass}`.trim()}>
        <div
          className={`flex shrink-0 items-center justify-between gap-2 pb-1 pt-2 opacity-75 transition-opacity hover:opacity-100 focus-within:opacity-100 ${
            variant === "mobile" ? "px-6" : isImmersive ? "px-3" : "px-4"
          }`}
        >
          <p className="text-[12px] font-medium text-[var(--label-2)]">
            Lời thường · chưa đồng bộ
          </p>
          {switchLyricsAction}
        </div>
        <div
          className={`apple-lyrics-mask apple-lyrics-scroll min-h-0 flex-1 overflow-y-auto overflow-x-hidden ${
            variant === "mobile" ? "px-6" : isImmersive ? "px-3 pr-5" : "px-4 pr-5"
          }`}
        >
          <div aria-hidden="true" className="h-8" />
          <div
            className={`whitespace-pre-line tracking-[-0.01em] text-[var(--label)] ${
              isImmersive
                ? "text-[20px] font-semibold leading-[1.65]"
                : variant === "mobile"
                  ? "text-[17px] font-medium leading-relaxed"
                  : "text-[15px] font-medium leading-relaxed"
            }`}
          >
            {lyrics.plainLyrics}
          </div>
          <div aria-hidden="true" className="h-12" />
        </div>
      </div>
    );
  }

  const currentOffsetSec = lyrics.offsetSec ?? 0;
  const touchBtnHeight = variant === "mobile" ? "min-h-[44px]" : "min-h-[32px]";
  const flatReadMode = autoScrollPaused || isHoveringList || pickSyncLineMode;
  const hasToolbarEmphasis =
    syncPanelOpen || pickSyncLineMode || Math.abs(currentOffsetSec) >= 0.0005;

  return (
    <div className={`relative flex min-h-0 flex-1 flex-col ${rootThemeClass}`.trim()}>
      <div
        className={`flex shrink-0 flex-wrap items-center justify-end gap-2 transition-opacity duration-200 motion-reduce:transition-none ${
          hasToolbarEmphasis
            ? "opacity-100"
            : "opacity-65 hover:opacity-100 focus-within:opacity-100"
        } ${variant === "mobile" ? "px-6 pt-2" : isImmersive ? "px-3 pt-2" : "px-4 pt-2.5"}`}
      >
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            aria-expanded={syncPanelOpen}
            onClick={() => {
              setSyncPanelOpen((prev) => {
                if (prev) {
                  setPickSyncLineMode(false);
                }
                return !prev;
              });
            }}
            className={`apple-press inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 ${
              isImmersive
                ? "focus-visible:outline-white/80"
                : "focus-visible:outline-[var(--accent)]"
            } ${
              syncPanelOpen || Math.abs(currentOffsetSec) >= 0.0005
                ? accentBadgeClass
                : toolbarPillClass
            }`}
          >
            <SlidersHorizontal className="h-3 w-3" aria-hidden="true" />
            <span>
              {Math.abs(currentOffsetSec) >= 0.0005
                ? `Căn chỉnh (${formatOffsetSec(currentOffsetSec)})`
                : "Căn chỉnh"}
            </span>
          </button>
          {switchLyricsAction}
        </div>
      </div>

      {syncPanelOpen && (
        <div
          className={`mt-2 space-y-2 rounded-2xl p-2.5 ${
            variant === "mobile" ? "mx-6" : isImmersive ? "mx-3" : "mx-4"
          } ${
            isImmersive
              ? "border border-white/[0.14] bg-white/[0.10] backdrop-blur-xl"
              : "bg-[var(--fill-subtle)]"
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                aria-label="Lùi lời 0.5 giây"
                onClick={() => void nudgeOffset(currentTrack.id, -0.5)}
                className={`apple-press inline-flex ${touchBtnHeight} cursor-pointer items-center rounded-xl px-2.5 text-[12px] font-semibold text-[var(--label)] ${syncControlSurfaceClass}`}
              >
                -0.5s
              </button>
              <span
                aria-live="polite"
                className="min-w-[56px] text-center font-mono text-[12px] font-semibold tabular-nums text-[var(--label)]"
              >
                {formatOffsetSec(currentOffsetSec)}
              </span>
              <button
                type="button"
                aria-label="Tua lời tới 0.5 giây"
                onClick={() => void nudgeOffset(currentTrack.id, 0.5)}
                className={`apple-press inline-flex ${touchBtnHeight} cursor-pointer items-center rounded-xl px-2.5 text-[12px] font-semibold text-[var(--label)] ${syncControlSurfaceClass}`}
              >
                +0.5s
              </button>
              <button
                type="button"
                disabled={Math.abs(currentOffsetSec) < 0.0005}
                onClick={() => void setOffset(currentTrack.id, 0)}
                className={`apple-press inline-flex ${touchBtnHeight} cursor-pointer items-center gap-1 rounded-xl px-2.5 text-[12px] font-semibold text-[var(--label-2)] hover:text-[var(--label)] disabled:cursor-not-allowed disabled:opacity-40 ${syncControlSurfaceClass}`}
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Đặt lại</span>
              </button>
            </div>

            <button
              type="button"
              aria-pressed={pickSyncLineMode}
              onClick={() => setPickSyncLineMode((prev) => !prev)}
              className={`apple-press inline-flex ${touchBtnHeight} cursor-pointer items-center gap-1.5 rounded-xl px-3 text-[12px] font-semibold motion-reduce:transition-none ${
                pickSyncLineMode
                  ? "bg-[var(--accent-fill)] text-white"
                  : `text-[var(--label)] ${syncControlSurfaceClass}`
              }`}
            >
              <Crosshair className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Chọn câu đang hát</span>
            </button>
          </div>

          {pickSyncLineMode && (
            <p className="text-[12px] font-medium text-[var(--accent-text)]">
              Bấm vào câu ca sĩ đang hát để khớp ngay
            </p>
          )}
          {savingOffset && (
            <p className="text-[11px] text-[var(--label-2)]">Đang lưu...</p>
          )}
          {offsetError && (
            <p className="text-[11px] text-[var(--danger-text)]">{offsetError}</p>
          )}
        </div>
      )}

      <div
        ref={containerRef}
        onScroll={(event) => {
          const nextAtTop = event.currentTarget.scrollTop <= 4;
          setIsAtTop((prev) => (prev === nextAtTop ? prev : nextAtTop));
        }}
        onWheel={pauseAutoScroll}
        onTouchMove={pauseAutoScroll}
        onPointerDown={pauseAutoScroll}
        onMouseEnter={() => setIsHoveringList(true)}
        onMouseLeave={() => setIsHoveringList(false)}
        onKeyDown={(event) => {
          if (isScrollIntentKey(event.key)) {
            pauseAutoScroll();
          }
        }}
        aria-label="Lời bài hát đồng bộ"
        className={`${
          isAtTop ? "apple-lyrics-mask-bottom" : "apple-lyrics-mask"
        } apple-lyrics-scroll relative min-h-0 flex-1 overflow-y-auto overflow-x-hidden ${
          variant === "mobile"
            ? "px-6 pr-8"
            : isImmersive
              ? "px-3 pr-5"
              : "px-4 pr-5"
        }`}
      >
        <div aria-hidden="true" className="h-4 shrink-0" />
        <div className={isImmersive ? "space-y-4" : "space-y-2"}>
          {lyrics.lines.map((line, index) => {
            const isActive = index === activeLineIndex;
            const isPast = activeLineIndex >= 0 && index < activeLineIndex;
            const dist = activeLineIndex < 0 ? 1 : Math.abs(index - activeLineIndex);

            const lineOpacity = isActive
              ? 1
              : flatReadMode
                ? isImmersive
                  ? 0.62
                  : 0.72
                : dist === 1
                  ? isPast
                    ? 0.4
                    : 0.62
                  : dist === 2
                    ? isPast
                      ? 0.26
                      : 0.42
                    : isPast
                      ? 0.16
                      : 0.26;
            const lineFilter =
              !isActive && isImmersive && !flatReadMode
                ? dist === 2
                  ? "blur(0.6px)"
                  : dist >= 3
                    ? "blur(1.4px)"
                    : "none"
                : "none";
            const lineScale = isActive
              ? isImmersive
                ? "scale(1.03)"
                : "scale(1.02)"
              : "scale(1)";

            return (
              <button
                key={`${line.timeSec}-${index}`}
                ref={(el) => {
                  lineRefs.current[index] = el;
                }}
                type="button"
                aria-current={isActive ? "true" : undefined}
                onClick={() => {
                  if (pickSyncLineMode) {
                    void syncLineToCurrentTime(currentTrack.id, index);
                    setPickSyncLineMode(false);
                    clearPauseTimer();
                    setAutoScrollPaused(false);
                    return;
                  }
                  seekToLine(index);
                  clearPauseTimer();
                  setAutoScrollPaused(false);
                }}
                className={`apple-lyric-line apple-press-subtle block w-full cursor-pointer rounded-xl px-2 text-left font-bold tracking-[-0.02em] leading-[1.3] focus-visible:outline-2 focus-visible:outline-offset-2 ${
                  variant === "mobile" ? "min-h-[44px] py-1.5" : "min-h-[36px] py-1"
                } ${
                  isImmersive
                    ? "text-[24px] min-[900px]:text-[26px] focus-visible:outline-white/85"
                    : "text-[16px] focus-visible:outline-[var(--accent)]"
                } ${
                  pickSyncLineMode
                    ? isImmersive
                      ? "border border-dashed border-white/35"
                      : "border border-dashed border-[var(--accent)]/50"
                    : ""
                } ${
                  isActive
                    ? isImmersive
                      ? "apple-lyric-active-immersive"
                      : "text-[var(--label)]"
                    : isImmersive
                      ? "text-white hover:!opacity-90 hover:![filter:none] hover:bg-white/[0.06]"
                      : "text-[var(--label)] hover:!opacity-90 hover:bg-[var(--fill-subtle)]"
                }`}
                style={{
                  opacity: lineOpacity,
                  filter: lineFilter,
                  transform: lineScale,
                }}
              >
                {line.text}
              </button>
            );
          })}
        </div>
        <div aria-hidden="true" className="h-[52%] min-h-[28px]" />
      </div>

      {autoScrollPaused && activeLineIndex >= 0 && (
        <button
          type="button"
          onClick={resumeAutoScroll}
          className={`apple-press absolute bottom-3 left-1/2 inline-flex min-h-[36px] -translate-x-1/2 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-[12px] font-semibold shadow-lg backdrop-blur-md focus-visible:outline-2 focus-visible:outline-offset-2 ${
            isImmersive
              ? "border border-white/20 bg-black/55 text-white hover:bg-black/70 focus-visible:outline-white/85"
              : "bg-[var(--accent-fill)] text-white hover:opacity-90 focus-visible:outline-[var(--accent)]"
          }`}
        >
          <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Quay lại câu đang hát</span>
        </button>
      )}
    </div>
  );
}
