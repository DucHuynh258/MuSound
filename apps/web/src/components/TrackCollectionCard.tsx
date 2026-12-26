"use client";

import type { Track } from "@musound/shared";
import {
  AlertCircle,
  Check,
  Disc3,
  ListEnd,
  ListPlus,
  Pause,
  Play,
  Radio,
  RefreshCw,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { usePagination } from "../hooks/usePagination";
import { formatDuration, formatFileSize } from "../lib/format";
import { paginate } from "../lib/pagination";
import { usePlayerStore } from "../store/playerStore";
import { useToastStore } from "../store/toastStore";
import { LikeButton } from "./LikeButton";
import { OfflineDownloadButton } from "./OfflineDownloadButton";
import { Pager } from "./Pager";
import { PlayingEqualizer } from "./PlayingEqualizer";
import { PlaylistPickerButton } from "./PlaylistPickerButton";
import { TrackArtwork } from "./TrackArtwork";

interface ServerPaginationConfig {
  page: number;
  totalPages: number;
  onPageChange: (page: number) => void;
  disabled?: boolean;
}

interface TrackCollectionCardProps {
  title: string;
  subtitle: string;
  ariaLabel: string;
  tracks: Track[];
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  refreshAriaLabel: string;
  loadingText: string;
  emptyTitle: string;
  emptyDescription: string;
  emptyActionLabel?: string;
  onEmptyAction?: () => void;
  maxItems?: number;
  pageSize?: number;
  serverPagination?: ServerPaginationConfig;
}

export function TrackCollectionCard({
  title,
  subtitle,
  ariaLabel,
  tracks,
  loading,
  error,
  onRefresh,
  refreshAriaLabel,
  loadingText,
  emptyTitle,
  emptyDescription,
  emptyActionLabel,
  onEmptyAction,
  maxItems,
  pageSize = 20,
  serverPagination,
}: TrackCollectionCardProps) {
  const currentTrack = usePlayerStore((state) => state.currentTrack);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const playNow = usePlayerStore((state) => state.playNow);
  const togglePlayPause = usePlayerStore((state) => state.togglePlayPause);
  const playNext = usePlayerStore((state) => state.playNext);
  const enqueue = usePlayerStore((state) => state.enqueue);
  const startRadio = usePlayerStore((state) => state.startRadio);

  const [queuedFeedback, setQueuedFeedback] = useState<{
    trackId: string;
    kind: "next" | "end";
  } | null>(null);
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current) {
        clearTimeout(feedbackTimerRef.current);
      }
    };
  }, []);

  function flashQueuedFeedback(trackId: string, kind: "next" | "end") {
    setQueuedFeedback({ trackId, kind });
    if (feedbackTimerRef.current) {
      clearTimeout(feedbackTimerRef.current);
    }
    feedbackTimerRef.current = setTimeout(() => {
      setQueuedFeedback(null);
    }, 1500);
  }

  const baseTracks = useMemo(
    () => (typeof maxItems === "number" ? tracks.slice(0, maxItems) : tracks),
    [tracks, maxItems]
  );
  const clientPaging = usePagination(baseTracks.length, pageSize);
  const paged = useMemo(
    () =>
      serverPagination
        ? { pageItems: baseTracks, page: serverPagination.page, totalPages: serverPagination.totalPages }
        : paginate(baseTracks, clientPaging.page, pageSize),
    [baseTracks, clientPaging.page, pageSize, serverPagination]
  );
  const visibleTracks = paged.pageItems;
  const activePage = serverPagination ? serverPagination.page : paged.page;
  const activeTotalPages = serverPagination ? serverPagination.totalPages : paged.totalPages;
  const handlePageChange = (nextPage: number) => {
    if (serverPagination) {
      serverPagination.onPageChange(nextPage);
      const el = clientPaging.containerRef.current;
      if (el && typeof el.scrollIntoView === "function") {
        const prefersReducedMotion =
          typeof window !== "undefined" &&
          typeof window.matchMedia === "function" &&
          window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        el.scrollIntoView({ block: "nearest", behavior: prefersReducedMotion ? "auto" : "smooth" });
      }
      return;
    }
    clientPaging.setPage(nextPage);
  };

  function handleTrackAction(track: Track) {
    if (currentTrack?.id === track.id) {
      togglePlayPause();
    } else {
      playNow(track, baseTracks);
    }
  }

  return (
    <section
      ref={clientPaging.containerRef}
      aria-label={ariaLabel}
      className="rounded-2xl border border-[var(--separator)] bg-[var(--bg-cell)]"
    >
      <div className="flex items-center justify-between border-b border-[var(--separator)] px-5 py-4">
        <div>
          <h2 className="text-[17px] font-semibold text-[var(--label)]">{title}</h2>
          <p className="mt-0.5 text-[13px] text-[var(--label-2)]">{subtitle}</p>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          aria-label={refreshAriaLabel}
          className="apple-press flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-[var(--label-2)] hover:bg-[var(--fill-subtle)] hover:text-[var(--label)] disabled:opacity-50 min-[900px]:h-8 min-[900px]:w-8 min-[900px]:min-h-[28px] min-[900px]:min-w-[28px]"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
        </button>
      </div>

      {error ? (
        <div className="p-5">
          <div
            role="alert"
            className="flex items-center justify-between gap-3 rounded-xl border px-3.5 py-3 text-[14px]"
            style={{
              backgroundColor: "var(--danger-bg)",
              borderColor: "var(--danger-border)",
              color: "var(--danger-text)",
            }}
          >
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
            <button
              type="button"
              onClick={onRefresh}
              className="apple-press min-h-[44px] shrink-0 rounded-lg px-3 text-[13px] font-semibold underline underline-offset-4 min-[900px]:min-h-[36px]"
            >
              Thử lại
            </button>
          </div>
        </div>
      ) : loading && visibleTracks.length === 0 ? (
        <div className="flex items-center gap-3 px-5 py-8 text-[14px] text-[var(--label-2)]">
          <Disc3 className="h-4 w-4 animate-spin" aria-hidden="true" />
          <span>{loadingText}</span>
        </div>
      ) : visibleTracks.length === 0 ? (
        <div className="px-5 py-8 text-center">
          <p className="text-[15px] font-medium text-[var(--label)]">{emptyTitle}</p>
          <p className="mt-1 text-[14px] text-[var(--label-2)]">{emptyDescription}</p>
          {emptyActionLabel && onEmptyAction ? (
            <button
              type="button"
              onClick={onEmptyAction}
              className="apple-press mt-4 inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[var(--fill-subtle)] px-4 text-[14px] font-semibold text-[var(--accent-text)] hover:opacity-85 min-[900px]:min-h-[36px]"
            >
              {emptyActionLabel}
            </button>
          ) : null}
        </div>
      ) : (
        <ul className="divide-y divide-[var(--separator)]">
          {visibleTracks.map((track) => {
            const isCurrent = currentTrack?.id === track.id;
            const isRowPlaying = isCurrent && isPlaying;
            const sizeLabel = formatFileSize(track.fileSizeBytes);
            const durationLabel = track.durationSec > 0 ? formatDuration(track.durationSec) : null;
            const nextAdded =
              queuedFeedback?.trackId === track.id && queuedFeedback.kind === "next";
            const endAdded =
              queuedFeedback?.trackId === track.id && queuedFeedback.kind === "end";

            return (
              <li
                key={track.id}
                onClick={() => handleTrackAction(track)}
                className="apple-row group flex items-center justify-between gap-2 px-4 py-3 sm:px-5"
              >
                <div
                  role="button"
                  tabIndex={0}
                  aria-label={isRowPlaying ? `Tạm dừng ${track.title}` : `Phát ${track.title}`}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      handleTrackAction(track);
                    }
                  }}
                  className="flex min-w-0 flex-1 items-center gap-3 rounded-xl text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
                >
                  <div className="relative h-11 w-11 shrink-0 overflow-hidden rounded-xl border border-[var(--separator)] min-[900px]:h-10 min-[900px]:w-10">
                    <TrackArtwork
                      track={track}
                      isPlaying={isRowPlaying}
                      sizeClass="h-11 w-11 min-[900px]:h-10 min-[900px]:w-10"
                      iconSizeClass="h-4 w-4"
                      roundedClass="rounded-xl"
                    />
                    <span
                      aria-hidden="true"
                      className={`apple-transition-fade absolute inset-0 flex items-center justify-center bg-black/50 text-white ${
                        isCurrent
                          ? "opacity-100"
                          : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"
                      }`}
                    >
                      {isRowPlaying ? (
                        <>
                          <PlayingEqualizer
                            isPlaying
                            theme="immersive"
                            className="group-hover:hidden group-focus-within:hidden"
                          />
                          <Pause className="hidden h-4 w-4 fill-current group-hover:block group-focus-within:block" />
                        </>
                      ) : (
                        <Play className="h-4 w-4 translate-x-[0.5px] fill-current" />
                      )}
                    </span>
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <p
                        className="truncate text-[15px] font-semibold"
                        style={{ color: isCurrent ? "var(--accent-text)" : "var(--label)" }}
                      >
                        {track.title}
                      </p>
                      {isCurrent ? (
                        <>
                          <PlayingEqualizer isPlaying={isRowPlaying} className="shrink-0" />
                          <span className="sr-only">
                            {isRowPlaying ? "Đang phát" : "Tạm dừng"}
                          </span>
                        </>
                      ) : null}
                    </div>
                    <p className="truncate text-[13px] text-[var(--label-2)]">
                      {track.artist}
                      {sizeLabel ? ` · ${sizeLabel}` : ""}
                      {track.sourceType === "upload" ? " · Tải lên" : " · YouTube"}
                    </p>
                  </div>
                </div>

                <div
                  className="flex shrink-0 items-center gap-1"
                  onClick={(event) => event.stopPropagation()}
                >
                  <LikeButton track={track} variant="row" />
                  <PlaylistPickerButton trackTitle={track.title} trackId={track.id} />
                  <OfflineDownloadButton track={track} />

                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      startRadio(track);
                      useToastStore
                        .getState()
                        .showToast(`Đã tạo Radio theo ${track.title}`, { tone: "success" });
                    }}
                    title="Tạo Radio từ bài này"
                    aria-label={`Tạo Radio từ bài ${track.title}`}
                    className="apple-press flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-[var(--label-2)] hover:bg-[var(--fill-subtle)] hover:text-[var(--label)] min-[900px]:h-8 min-[900px]:w-8 min-[900px]:min-h-[28px] min-[900px]:min-w-[28px]"
                  >
                    <Radio className="h-4 w-4" aria-hidden="true" />
                  </button>

                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      playNext(track);
                      useToastStore.getState().showToast("Đã thêm vào phát tiếp theo");
                      flashQueuedFeedback(track.id, "next");
                    }}
                    title="Phát tiếp theo"
                    aria-label={`Phát tiếp theo ${track.title}`}
                    className="apple-press flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-[var(--label-2)] hover:bg-[var(--fill-subtle)] hover:text-[var(--label)] min-[900px]:h-8 min-[900px]:w-8 min-[900px]:min-h-[28px] min-[900px]:min-w-[28px]"
                    style={{ color: nextAdded ? "var(--accent-text)" : undefined }}
                  >
                    {nextAdded ? (
                      <Check className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <ListPlus className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      enqueue(track);
                      useToastStore.getState().showToast("Đã thêm vào hàng đợi");
                      flashQueuedFeedback(track.id, "end");
                    }}
                    title="Thêm vào hàng đợi"
                    aria-label={`Thêm ${track.title} vào hàng đợi`}
                    className="apple-press flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-[var(--label-2)] hover:bg-[var(--fill-subtle)] hover:text-[var(--label)] min-[900px]:h-8 min-[900px]:w-8 min-[900px]:min-h-[28px] min-[900px]:min-w-[28px]"
                    style={{ color: endAdded ? "var(--accent-text)" : undefined }}
                  >
                    {endAdded ? (
                      <Check className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <ListEnd className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>
                </div>

                {durationLabel ? (
                  <span className="ml-1 hidden w-11 shrink-0 text-right text-[13px] tabular-nums text-[var(--label-2)] sm:inline-block">
                    {durationLabel}
                  </span>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      {!error && visibleTracks.length > 0 && activeTotalPages > 1 ? (
        <div className="border-t border-[var(--separator)] px-5 pb-4 pt-2">
          <Pager
            page={activePage}
            totalPages={activeTotalPages}
            onPageChange={handlePageChange}
            ariaLabel={`Phân trang ${ariaLabel}`}
            disabled={serverPagination?.disabled ?? loading}
          />
        </div>
      ) : null}
    </section>
  );
}
