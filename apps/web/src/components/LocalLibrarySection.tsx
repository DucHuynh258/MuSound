"use client";

import {
  AlertCircle,
  Check,
  Disc3,
  Folder,
  FolderPlus,
  HardDrive,
  ListEnd,
  ListPlus,
  Pause,
  Play,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { usePagination } from "../hooks/usePagination";
import { formatDuration, formatFileSize } from "../lib/format";
import type { LocalTrack } from "../lib/localLibrary";
import { paginate } from "../lib/pagination";
import { useLocalLibraryStore } from "../store/localLibraryStore";
import { usePlayerStore } from "../store/playerStore";
import { useToastStore } from "../store/toastStore";
import { Pager } from "./Pager";
import { PlayingEqualizer } from "./PlayingEqualizer";
import { TrackArtwork } from "./TrackArtwork";

const LOCAL_LIBRARY_PAGE_SIZE = 20;

function folderDisplayName(folderPath: string): string {
  const cleaned = folderPath.replace(/[\\/]+$/, "");
  const segments = cleaned.split(/[\\/]/).filter(Boolean);
  return segments[segments.length - 1] ?? folderPath;
}

export function LocalLibrarySection() {
  const folders = useLocalLibraryStore((state) => state.folders);
  const tracks = useLocalLibraryStore((state) => state.tracks);
  const loading = useLocalLibraryStore((state) => state.loading);
  const scanning = useLocalLibraryStore((state) => state.scanning);
  const loaded = useLocalLibraryStore((state) => state.loaded);
  const error = useLocalLibraryStore((state) => state.error);
  const loadLibrary = useLocalLibraryStore((state) => state.loadLibrary);
  const pickAndAddFolder = useLocalLibraryStore((state) => state.pickAndAddFolder);
  const removeFolder = useLocalLibraryStore((state) => state.removeFolder);
  const rescanLibrary = useLocalLibraryStore((state) => state.rescanLibrary);

  const currentTrack = usePlayerStore((state) => state.currentTrack);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const playNow = usePlayerStore((state) => state.playNow);
  const togglePlayPause = usePlayerStore((state) => state.togglePlayPause);
  const playNext = usePlayerStore((state) => state.playNext);
  const enqueue = usePlayerStore((state) => state.enqueue);

  const [queuedFeedback, setQueuedFeedback] = useState<{
    trackId: string;
    kind: "next" | "end";
  } | null>(null);
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!loaded && !loading) {
      void loadLibrary();
    }
  }, [loaded, loading, loadLibrary]);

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

  function handleTrackAction(track: LocalTrack) {
    if (currentTrack?.id === track.id) {
      togglePlayPause();
    } else {
      playNow(track, tracks);
    }
  }

  const busy = loading || scanning;
  const paging = usePagination(tracks.length, LOCAL_LIBRARY_PAGE_SIZE);
  const pagedTracks = useMemo(
    () => paginate(tracks, paging.page, LOCAL_LIBRARY_PAGE_SIZE),
    [tracks, paging.page]
  );

  return (
    <section
      ref={paging.containerRef}
      aria-label="Nhạc trên máy"
      className="rounded-2xl border border-[var(--separator)] bg-[var(--bg-cell)]"
    >
      <div className="flex flex-col gap-3 border-b border-[var(--separator)] px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--fill-subtle)] text-[var(--accent-text)]">
            <HardDrive className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <h2 className="text-[17px] font-semibold text-[var(--label)]">Nhạc trên máy</h2>
            <p className="mt-0.5 text-[13px] text-[var(--label-2)]">
              {tracks.length > 0
                ? `${tracks.length} bài hát từ ${folders.length} thư mục cục bộ · Chỉ lưu trên thiết bị`
                : "Chọn thư mục .mp3, .m4a, .flac hoặc .wav trên ổ cứng để phát trực tiếp không cần tải lên"}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy || folders.length === 0}
            onClick={() => void rescanLibrary()}
            aria-label="Quét lại thư viện nhạc trên máy"
            className="apple-press inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[var(--separator)] bg-[var(--bg-grouped)] px-3 text-[13px] font-medium text-[var(--label)] hover:bg-[var(--fill-subtle)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${scanning ? "animate-spin" : ""}`} aria-hidden="true" />
            <span>Quét lại</span>
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => void pickAndAddFolder()}
            className="apple-press inline-flex min-h-[36px] items-center gap-1.5 rounded-xl px-3.5 text-[13px] font-semibold text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
            style={{ backgroundColor: "var(--accent-fill)" }}
          >
            <FolderPlus className="h-4 w-4" aria-hidden="true" />
            <span>Thêm thư mục</span>
          </button>
        </div>
      </div>

      {error ? (
        <div className="px-5 pt-4">
          <div
            role="alert"
            className="flex items-center gap-2 rounded-xl border px-3.5 py-3 text-[13px]"
            style={{
              backgroundColor: "var(--danger-bg)",
              borderColor: "var(--danger-border)",
              color: "var(--danger-text)",
            }}
          >
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        </div>
      ) : null}

      {folders.length > 0 ? (
        <div className="border-b border-[var(--separator)] px-5 py-3.5">
          <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--label-2)]">
            Thư mục đã thêm ({folders.length})
          </p>
          <ul className="space-y-1.5">
            {folders.map((folder) => (
              <li
                key={folder}
                className="flex items-center justify-between gap-2 rounded-xl border border-[var(--separator)] bg-[var(--bg-grouped)] px-3 py-2"
              >
                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                  <Folder className="h-4 w-4 shrink-0 text-[var(--label-2)]" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-semibold text-[var(--label)]">
                      {folderDisplayName(folder)}
                    </p>
                    <p className="truncate text-[12px] text-[var(--label-2)]" title={folder}>
                      {folder}
                    </p>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void rescanLibrary(folder)}
                    title="Quét lại thư mục này"
                    aria-label={`Quét lại thư mục ${folderDisplayName(folder)}`}
                    className="apple-press flex h-8 w-8 min-h-[28px] min-w-[28px] items-center justify-center rounded-lg text-[var(--label-2)] hover:bg-[var(--fill-subtle)] hover:text-[var(--label)] disabled:opacity-50"
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void removeFolder(folder)}
                    title="Gỡ khỏi MuSound (không xóa tệp trên ổ cứng)"
                    aria-label={`Xóa thư mục ${folderDisplayName(folder)}`}
                    className="apple-press flex h-8 w-8 min-h-[28px] min-w-[28px] items-center justify-center rounded-lg text-[var(--label-2)] hover:bg-[var(--fill-subtle)] hover:text-[var(--danger-text)] disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {loading && tracks.length === 0 ? (
        <div className="flex items-center gap-3 px-5 py-8 text-[14px] text-[var(--label-2)]">
          <Disc3 className="h-4 w-4 animate-spin" aria-hidden="true" />
          <span>Đang đọc thư viện nhạc trên máy...</span>
        </div>
      ) : folders.length === 0 ? (
        <div className="px-5 py-10 text-center">
          <p className="text-[15px] font-medium text-[var(--label)]">
            Chưa có thư mục nhạc cục bộ nào
          </p>
          <p className="mx-auto mt-1 max-w-md text-[14px] text-[var(--label-2)]">
            Thêm thư mục nhạc trên máy tính của bạn để MuSound quét metadata, ảnh bìa nhúng và phát
            trực tiếp mà không tải dữ liệu lên máy chủ.
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() => void pickAndAddFolder()}
            className="apple-press mt-4 inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-[var(--fill-subtle)] px-4 text-[14px] font-semibold text-[var(--accent-text)] hover:opacity-85 disabled:opacity-50"
          >
            <FolderPlus className="h-4 w-4" aria-hidden="true" />
            <span>Thêm thư mục đầu tiên</span>
          </button>
        </div>
      ) : tracks.length === 0 ? (
        <div className="px-5 py-8 text-center">
          <p className="text-[15px] font-medium text-[var(--label)]">
            Không tìm thấy tệp âm thanh được hỗ trợ
          </p>
          <p className="mt-1 text-[14px] text-[var(--label-2)]">
            Chỉ hỗ trợ các tệp .mp3, .m4a, .flac và .wav trong các thư mục đã thêm.
          </p>
        </div>
      ) : (
        <ul className="divide-y divide-[var(--separator)]">
          {pagedTracks.pageItems.map((track) => {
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
                  <div className="relative h-10 w-10 shrink-0 overflow-hidden rounded-xl border border-[var(--separator)]">
                    <TrackArtwork
                      track={track}
                      isPlaying={isRowPlaying}
                      sizeClass="h-10 w-10"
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
                      {" · Trên máy"}
                    </p>
                  </div>
                </div>

                <div
                  className="flex shrink-0 items-center gap-1"
                  onClick={(event) => event.stopPropagation()}
                >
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
      {!error && pagedTracks.pageItems.length > 0 && pagedTracks.totalPages > 1 ? (
        <div className="border-t border-[var(--separator)] px-5 pb-4 pt-2">
          <Pager
            page={pagedTracks.page}
            totalPages={pagedTracks.totalPages}
            onPageChange={paging.setPage}
            ariaLabel="Phân trang nhạc trên máy"
          />
        </div>
      ) : null}
    </section>
  );
}
