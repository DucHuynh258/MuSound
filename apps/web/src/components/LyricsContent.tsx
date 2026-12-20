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

  const scrollToActiveLine = useCallback((index: number, behavior?: ScrollBehavior) => {
    const container = containerRef.current;
    const lineEl = lineRefs.current[index];
    if (!container || !lineEl) {
      return;
    }

    const scrollBehavior = behavior ?? (prefersReducedMotion() ? "auto" : "smooth");
    const targetTop =
      lineEl.offsetTop - container.clientHeight / 2 + lineEl.clientHeight / 2;

    container.scrollTo({
      top: Math.max(0, targetTop),
      behavior: scrollBehavior,
    });
  }, []);

  const pauseAutoScroll = useCallback(() => {
    setAutoScrollPaused(true);
    if (pauseTimerRef.current) {
      clearTimeout(pauseTimerRef.current);
    }
    pauseTimerRef.current = setTimeout(() => {
      setAutoScrollPaused(false);
      pauseTimerRef.current = null;
    }, MANUAL_SCROLL_PAUSE_MS);
  }, []);

  const resumeAutoScroll = useCallback(() => {
    if (pauseTimerRef.current) {
      clearTimeout(pauseTimerRef.current);
      pauseTimerRef.current = null;
    }
    setAutoScrollPaused(false);
    if (activeLineIndex >= 0) {
      scrollToActiveLine(activeLineIndex);
    }
  }, [activeLineIndex, scrollToActiveLine]);

  useEffect(() => {
    return () => {
      if (pauseTimerRef.current) {
        clearTimeout(pauseTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!active || !currentTrack || isLocalTrack(currentTrack)) {
      return;
    }
    setAutoScrollPaused(false);
    setManualSearchOpen(false);
    setHasSearchedManual(false);
    setManualQuery(currentTrack.title);
    setSyncPanelOpen(false);
    setPickSyncLineMode(false);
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
    if (currentTrack && !manualQuery.trim()) {
      setManualQuery(currentTrack.title);
    }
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
          Bài hát cục bộ phát trực tiếp từ ổ cứng và không gửi truy vấn tới máy chủ tra cứu lời.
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
            className="apple-press inline-flex min-h-[40px] shrink-0 cursor-pointer items-center gap-1.5 rounded-xl bg-[var(--accent-fill)] px-3.5 text-[13px] font-semibold text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {searching ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Search className="h-4 w-4" aria-hidden="true" />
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
              <span>Đang tìm trên LRCLIB...</span>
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
              className="flex w-full items-center justify-between gap-3 rounded-xl bg-[var(--fill-subtle)] px-3 py-2.5 text-left transition-opacity hover:opacity-90 disabled:opacity-50"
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
        className={`flex flex-1 flex-col items-center justify-center gap-3 px-6 py-12 text-center ${rootThemeClass}`.trim()}
      >
        <Loader2 className="h-6 w-6 animate-spin text-[var(--accent-text)]" aria-hidden="true" />
        <p className="text-[14px] text-[var(--label-2)]">Đang tìm lời bài hát...</p>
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
            className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-[var(--fill-subtle)] px-4 text-[13px] font-semibold text-[var(--accent-text)] transition-opacity hover:opacity-85"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            <span>Thử lại</span>
          </button>
          <button
            type="button"
            onClick={openManualSearch}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-[var(--fill-subtle)] px-4 text-[13px] font-semibold text-[var(--label)] transition-opacity hover:opacity-85"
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
            Hiện chưa có lời bài hát cho bản nhạc này trên LRCLIB.
          </p>
        </div>
        <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={() => void loadLyrics(currentTrack.id, { force: true })}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-[var(--fill-subtle)] px-4 text-[13px] font-semibold text-[var(--accent-text)] transition-opacity hover:opacity-85"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            <span>Thử lại</span>
          </button>
          <button
            type="button"
            onClick={openManualSearch}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-[var(--fill-subtle)] px-4 text-[13px] font-semibold text-[var(--label)] transition-opacity hover:opacity-85"
          >
            <Search className="h-4 w-4" aria-hidden="true" />
            <span>Tìm lời thủ công</span>
          </button>
        </div>
      </div>
    );
  }

  const switchLyricsAction = (
    <button
      type="button"
      onClick={openManualSearch}
      className="apple-press inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full bg-[var(--fill-subtle)] px-2.5 py-1 text-[11px] font-semibold text-[var(--label-2)] hover:text-[var(--label)]"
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
        <p className="text-[15px] font-semibold text-[var(--label)]">Nhạc không lời</p>
        <p className="text-[13px] text-[var(--label-2)]">
          Bản nhạc này là nhạc cụ và không có lời hát.
        </p>
        <div className="mt-1">{switchLyricsAction}</div>
      </div>
    );
  }

  if (lyrics.status === "plain") {
    return (
      <div className={`min-h-0 flex-1 overflow-y-auto ${paddingClass} ${rootThemeClass}`.trim()}>
        <div className="mb-3 flex items-center justify-between gap-2 rounded-xl bg-[var(--fill-subtle)] px-3 py-2">
          <p className="text-[12px] text-[var(--label-2)]">
            Lời bài hát chưa có mốc thời gian đồng bộ.
          </p>
          {switchLyricsAction}
        </div>
        <div
          className={`whitespace-pre-line font-medium leading-relaxed text-[var(--label)] ${
            variant === "mobile" ? "text-[17px]" : "text-[15px]"
          }`}
        >
          {lyrics.plainLyrics}
        </div>
      </div>
    );
  }

  const currentOffsetSec = lyrics.offsetSec ?? 0;
  const hasNonMusicSegments = (lyrics.nonMusicSegments?.length ?? 0) > 0;
  const touchBtnHeight = variant === "mobile" ? "min-h-[44px]" : "min-h-[32px]";

  return (
    <div className={`relative flex min-h-0 flex-1 flex-col ${rootThemeClass}`.trim()}>
      <div
        className={`flex flex-wrap items-center justify-between gap-2 ${
          variant === "mobile" ? "px-6 pt-3" : "px-4 pt-3"
        }`}
      >
        <div className="flex flex-wrap items-center gap-1.5">
          {hasNonMusicSegments && (
            <span
              className={`inline-flex items-center rounded-full px-2.5 py-1 text-[11px] font-semibold ${accentBadgeClass}`}
            >
              Đã trừ intro/outro
            </span>
          )}
        </div>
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
            className={`apple-press inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold motion-reduce:transition-none ${
              syncPanelOpen || Math.abs(currentOffsetSec) >= 0.0005
                ? accentBadgeClass
                : "bg-[var(--fill-subtle)] text-[var(--label-2)] hover:text-[var(--label)]"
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
          className={`mt-2 space-y-2 ${variant === "mobile" ? "mx-6" : "mx-4"} rounded-2xl bg-[var(--fill-subtle)] p-2.5`}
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
            <p className="text-[11px] text-[var(--label-2)]">Đang lưu độ lệch...</p>
          )}
          {offsetError && (
            <p className="text-[11px] text-[var(--danger-text)]">{offsetError}</p>
          )}
        </div>
      )}

      <div
        ref={containerRef}
        onWheel={pauseAutoScroll}
        onTouchMove={pauseAutoScroll}
        onPointerDown={pauseAutoScroll}
        onKeyDown={(event) => {
          if (isScrollIntentKey(event.key)) {
            pauseAutoScroll();
          }
        }}
        aria-label="Lời bài hát đồng bộ"
        className={`min-h-0 flex-1 overflow-y-auto ${paddingClass} space-y-1.5`}
      >
        <div className="py-6">
          {lyrics.lines.map((line, index) => {
            const isActive = index === activeLineIndex;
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
                    if (pauseTimerRef.current) {
                      clearTimeout(pauseTimerRef.current);
                      pauseTimerRef.current = null;
                    }
                    setAutoScrollPaused(false);
                    return;
                  }
                  seekToLine(index);
                  if (pauseTimerRef.current) {
                    clearTimeout(pauseTimerRef.current);
                    pauseTimerRef.current = null;
                  }
                  setAutoScrollPaused(false);
                }}
                className={`block w-full cursor-pointer rounded-xl px-3 py-2 text-left transition-all motion-reduce:transition-none hover:bg-[var(--fill-subtle)] ${
                  variant === "mobile" ? "min-h-[44px]" : "min-h-[36px]"
                } ${
                  pickSyncLineMode
                    ? "border border-dashed border-[var(--accent)]/50"
                    : ""
                } ${
                  isActive
                    ? isImmersive
                      ? "bg-white/15 font-bold text-white"
                      : "bg-[var(--fill-subtle)] font-bold text-[var(--label)]"
                    : isImmersive
                      ? "font-semibold text-[var(--label-2)] hover:text-white"
                      : "font-semibold text-[var(--label-2)] opacity-75 hover:opacity-100"
                } ${
                  variant === "mobile"
                    ? isActive
                      ? "text-[21px] leading-snug"
                      : "text-[18px] leading-snug"
                    : isActive
                      ? "text-[17px] leading-snug"
                      : "text-[15px] leading-snug"
                }`}
                style={
                  isActive
                    ? { borderLeft: "3px solid var(--accent)" }
                    : { borderLeft: "3px solid transparent" }
                }
              >
                {line.text}
              </button>
            );
          })}
        </div>
      </div>

      {autoScrollPaused && activeLineIndex >= 0 && (
        <button
          type="button"
          onClick={resumeAutoScroll}
          className="apple-press absolute bottom-3 left-1/2 inline-flex min-h-[36px] -translate-x-1/2 cursor-pointer items-center gap-1.5 rounded-full bg-[var(--accent-fill)] px-3.5 text-[12px] font-semibold text-white shadow-lg hover:opacity-90"
        >
          <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Quay lại câu đang hát</span>
        </button>
      )}
    </div>
  );
}
