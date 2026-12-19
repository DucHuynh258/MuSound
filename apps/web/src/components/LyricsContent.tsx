"use client";

import { AlertCircle, ArrowDown, Loader2, Music2, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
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

export function LyricsContent({ variant, active = true }: LyricsContentProps) {
  const currentTrack = usePlayerStore((state) => state.currentTrack);
  const currentTime = usePlayerStore((state) => state.currentTime);

  const trackId = useLyricsStore((state) => state.trackId);
  const lyrics = useLyricsStore((state) => state.lyrics);
  const loading = useLyricsStore((state) => state.loading);
  const error = useLyricsStore((state) => state.error);
  const activeLineIndex = useLyricsStore((state) => state.activeLineIndex);
  const loadLyrics = useLyricsStore((state) => state.loadLyrics);
  const syncTime = useLyricsStore((state) => state.syncTime);
  const seekToLine = useLyricsStore((state) => state.seekToLine);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const lineRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const pauseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const programmaticScrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isProgrammaticScrollRef = useRef(false);
  const [autoScrollPaused, setAutoScrollPaused] = useState(false);

  const scrollToActiveLine = useCallback((index: number, behavior?: ScrollBehavior) => {
    const container = containerRef.current;
    const lineEl = lineRefs.current[index];
    if (!container || !lineEl) {
      return;
    }

    const scrollBehavior = behavior ?? (prefersReducedMotion() ? "auto" : "smooth");
    const targetTop =
      lineEl.offsetTop - container.clientHeight / 2 + lineEl.clientHeight / 2;

    isProgrammaticScrollRef.current = true;
    if (programmaticScrollTimerRef.current) {
      clearTimeout(programmaticScrollTimerRef.current);
    }
    container.scrollTo({
      top: Math.max(0, targetTop),
      behavior: scrollBehavior,
    });
    programmaticScrollTimerRef.current = setTimeout(() => {
      isProgrammaticScrollRef.current = false;
      programmaticScrollTimerRef.current = null;
    }, scrollBehavior === "smooth" ? 600 : 80);
  }, []);

  const pauseAutoScroll = useCallback(() => {
    if (isProgrammaticScrollRef.current) {
      return;
    }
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
      if (programmaticScrollTimerRef.current) {
        clearTimeout(programmaticScrollTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!active || !currentTrack || isLocalTrack(currentTrack)) {
      return;
    }
    setAutoScrollPaused(false);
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
      lyrics?.status !== "synced" ||
      trackId !== currentTrack?.id ||
      activeLineIndex < 0
    ) {
      return;
    }
    scrollToActiveLine(activeLineIndex);
  }, [active, activeLineIndex, autoScrollPaused, currentTrack?.id, lyrics?.status, scrollToActiveLine, trackId]);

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
        <button
          type="button"
          onClick={() => void loadLyrics(currentTrack.id, { force: true })}
          className="mt-1 inline-flex min-h-[44px] items-center gap-2 rounded-full bg-[var(--fill-subtle)] px-4 text-[13px] font-semibold text-[var(--accent-text)] transition-opacity hover:opacity-85"
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          <span>Thử lại</span>
        </button>
      </div>
    );
  }

  if (!lyrics || lyrics.status === "not_found") {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 py-12 text-center">
        <Music2 className="h-8 w-8 text-[var(--label-2)] opacity-60" aria-hidden="true" />
        <p className="text-[15px] font-semibold text-[var(--label)]">
          Chưa tìm thấy lời bài hát
        </p>
        <p className="text-[13px] text-[var(--label-2)]">
          Hiện chưa có lời bài hát cho bản nhạc này trên LRCLIB.
        </p>
      </div>
    );
  }

  if (lyrics.status === "instrumental") {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 py-12 text-center">
        <Music2 className="h-8 w-8 text-[var(--accent-text)]" aria-hidden="true" />
        <p className="text-[15px] font-semibold text-[var(--label)]">Nhạc không lời</p>
        <p className="text-[13px] text-[var(--label-2)]">
          Bản nhạc này là nhạc cụ và không có lời hát.
        </p>
      </div>
    );
  }

  if (lyrics.status === "plain") {
    return (
      <div className={`min-h-0 flex-1 overflow-y-auto ${paddingClass}`}>
        <p className="mb-3 rounded-xl bg-[var(--fill-subtle)] px-3 py-2 text-[12px] text-[var(--label-2)]">
          Lời bài hát chưa có mốc thời gian đồng bộ.
        </p>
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
      <div
        ref={containerRef}
        onWheel={pauseAutoScroll}
        onTouchMove={pauseAutoScroll}
        onPointerDown={pauseAutoScroll}
        onScroll={pauseAutoScroll}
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
                className={`block w-full rounded-xl px-3 py-2 text-left transition-all hover:bg-[var(--fill-subtle)] ${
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

      {autoScrollPaused && activeLineIndex >= 0 ? (
        <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center">
          <button
            type="button"
            onClick={resumeAutoScroll}
            className="pointer-events-auto inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-[var(--separator)] bg-[var(--bg-cell)] px-3.5 text-[12px] font-semibold text-[var(--accent-text)] shadow-sm transition-opacity hover:opacity-90"
          >
            <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Quay lại câu đang hát</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}
