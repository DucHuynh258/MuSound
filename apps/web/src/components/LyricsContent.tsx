"use client";

import type { LyricsSearchCandidate } from "@musound/shared";
import { AlertCircle, ArrowDown, Loader2, Music2, RefreshCw, Search, X } from "lucide-react";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { isLocalTrack } from "../lib/localLibrary";
import { useLyricsStore } from "../store/lyricsStore";
import { usePlayerStore } from "../store/playerStore";

const MANUAL_SCROLL_PAUSE_MS = 4_000;

interface LyricsContentProps {
  variant: "desktop" | "mobile";
  active?: boolean;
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

function getStatusBadgeLabel(status: LyricsSearchCandidate["status"]): string {
  if (status === "synced") return "Đồng bộ";
  if (status === "plain") return "Lời thường";
  if (status === "instrumental") return "Không lời";
  return "";
}

export function LyricsContent({ variant, active = true }: LyricsContentProps) {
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

  const loadLyrics = useLyricsStore((state) => state.loadLyrics);
  const searchManualLyrics = useLyricsStore((state) => state.searchManualLyrics);
  const applyManualLyrics = useLyricsStore((state) => state.applyManualLyrics);
  const clearManualSearch = useLyricsStore((state) => state.clearManualSearch);
  const syncTime = useLyricsStore((state) => state.syncTime);
  const seekToLine = useLyricsStore((state) => state.seekToLine);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const lineRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const pauseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [autoScrollPaused, setAutoScrollPaused] = useState(false);
  const [manualSearchOpen, setManualSearchOpen] = useState(false);
  const [manualQuery, setManualQuery] = useState("");
  const [hasSearchedManual, setHasSearchedManual] = useState(false);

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

  const paddingClass = variant === "mobile" ? "px-6 py-4" : "px-4 py-4";

  if (!currentTrack) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 py-12 text-center">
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
      <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 py-12 text-center">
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
      <div className={`flex min-h-0 flex-1 flex-col gap-3 ${paddingClass}`}>
        <div className="flex items-center justify-between gap-2">
          <p className="text-[14px] font-semibold text-[var(--label)]">Tìm lời thủ công</p>
          <button
            type="button"
            onClick={closeManualSearch}
            className="inline-flex min-h-[36px] items-center gap-1 rounded-full bg-[var(--fill-subtle)] px-3 text-[12px] font-semibold text-[var(--label-2)] hover:text-[var(--label)]"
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
            className="min-h-[40px] min-w-0 flex-1 rounded-xl bg-[var(--fill-subtle)] px-3 text-[13px] text-[var(--label)] placeholder:text-[var(--label-2)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
          />
          <button
            type="submit"
            disabled={searching || applyingSelection}
            className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 text-[13px] font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-60"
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
                    ? "bg-[var(--accent)]/15 text-[var(--accent-text)]"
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
        className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-12 text-center"
      >
        <Loader2 className="h-6 w-6 animate-spin text-[var(--accent-text)]" aria-hidden="true" />
        <p className="text-[14px] text-[var(--label-2)]">Đang tìm lời bài hát...</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-12 text-center">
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
      <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-12 text-center">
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
      className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--fill-subtle)] px-2.5 py-1 text-[11px] font-semibold text-[var(--label-2)] transition-opacity hover:text-[var(--label)]"
    >
      <Search className="h-3 w-3" aria-hidden="true" />
      <span>Đổi lời</span>
    </button>
  );

  if (lyrics.status === "instrumental") {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-12 text-center">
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
      <div className={`min-h-0 flex-1 overflow-y-auto ${paddingClass}`}>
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

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div className={`flex items-center justify-end ${variant === "mobile" ? "px-6 pt-3" : "px-4 pt-3"}`}>
        {switchLyricsAction}
      </div>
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
                  seekToLine(index);
                  if (pauseTimerRef.current) {
                    clearTimeout(pauseTimerRef.current);
                    pauseTimerRef.current = null;
                  }
                  setAutoScrollPaused(false);
                }}
                className={`block w-full rounded-xl px-3 py-2 text-left transition-all motion-reduce:transition-none hover:bg-[var(--fill-subtle)] ${
                  variant === "mobile" ? "min-h-[44px]" : "min-h-[36px]"
                } ${
                  isActive
                    ? "bg-[var(--fill-subtle)] font-bold text-[var(--label)]"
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
          className="absolute bottom-3 left-1/2 inline-flex min-h-[36px] -translate-x-1/2 items-center gap-1.5 rounded-full bg-[var(--accent)] px-3.5 text-[12px] font-semibold text-white shadow-lg transition-opacity hover:opacity-90"
        >
          <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Quay lại câu đang hát</span>
        </button>
      )}
    </div>
  );
}
