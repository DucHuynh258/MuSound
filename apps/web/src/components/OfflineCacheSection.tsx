"use client";

import {
  AlertCircle,
  Check,
  Disc3,
  Download,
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
import { type OfflineTrackRecord, toOfflineTrack } from "../lib/offlineCache";
import { paginate } from "../lib/pagination";
import { useOfflineStore } from "../store/offlineStore";
import { usePlayerStore } from "../store/playerStore";
import { useToastStore } from "../store/toastStore";
import { Pager } from "./Pager";
import { PlayingEqualizer } from "./PlayingEqualizer";
import { TrackArtwork } from "./TrackArtwork";

const OFFLINE_PAGE_SIZE = 20;

export function OfflineCacheSection() {
  const records = useOfflineStore((state) => state.tracks);
  const statusesById = useOfflineStore((state) => state.statusesById);
  const progressById = useOfflineStore((state) => state.progressById);
  const errorsById = useOfflineStore((state) => state.errorsById);
  const pendingTracksById = useOfflineStore((state) => state.pendingTracksById);
  const totalSizeBytes = useOfflineStore((state) => state.totalSizeBytes);
  const loaded = useOfflineStore((state) => state.loaded);
  const loading = useOfflineStore((state) => state.loading);
  const clearing = useOfflineStore((state) => state.clearing);
  const error = useOfflineStore((state) => state.error);
  const loadOfflineCache = useOfflineStore((state) => state.loadOfflineCache);
  const saveTrackOffline = useOfflineStore((state) => state.saveTrackOffline);
  const deleteOfflineTrack = useOfflineStore((state) => state.deleteOfflineTrack);
  const clearAllOfflineCache = useOfflineStore((state) => state.clearAllOfflineCache);

  const currentTrack = usePlayerStore((state) => state.currentTrack);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const playNow = usePlayerStore((state) => state.playNow);
  const togglePlayPause = usePlayerStore((state) => state.togglePlayPause);
  const playNext = usePlayerStore((state) => state.playNext);
  const enqueue = usePlayerStore((state) => state.enqueue);

  const [confirmingClear, setConfirmingClear] = useState(false);
  const [freedNotice, setFreedNotice] = useState<string | null>(null);
  const [queuedFeedback, setQueuedFeedback] = useState<{
    trackId: string;
    kind: "next" | "end";
  } | null>(null);
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!loaded && !loading) {
      void loadOfflineCache();
    }
  }, [loaded, loading, loadOfflineCache]);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current) {
        clearTimeout(feedbackTimerRef.current);
      }
    };
  }, []);

  const offlineTracks = useMemo(() => records.map(toOfflineTrack), [records]);
  const paging = usePagination(records.length, OFFLINE_PAGE_SIZE);
  const pagedRecords = useMemo(
    () => paginate(records, paging.page, OFFLINE_PAGE_SIZE),
    [records, paging.page]
  );
  const pendingItems = useMemo(
    () =>
      Object.entries(pendingTracksById).filter(([trackId]) => {
        const status = statusesById[trackId];
        return status === "downloading" || status === "error";
      }),
    [pendingTracksById, statusesById]
  );

  function flashQueuedFeedback(trackId: string, kind: "next" | "end") {
    setQueuedFeedback({ trackId, kind });
    if (feedbackTimerRef.current) {
      clearTimeout(feedbackTimerRef.current);
    }
    feedbackTimerRef.current = setTimeout(() => {
      setQueuedFeedback(null);
    }, 1500);
  }

  function handleTrackAction(record: OfflineTrackRecord) {
    const target = offlineTracks.find((item) => item.id === record.trackId);
    if (!target) {
      return;
    }
    if (currentTrack?.id === target.id) {
      togglePlayPause();
    } else {
      playNow(target, offlineTracks);
    }
  }

  async function handleConfirmClear() {
    const freedBytes = await clearAllOfflineCache();
    setConfirmingClear(false);
    const label = formatFileSize(freedBytes) ?? "0 KB";
    setFreedNotice(`Đã giải phóng ${label} dung lượng bộ nhớ đệm offline.`);
  }

  const totalSizeLabel = formatFileSize(totalSizeBytes) ?? "0 KB";

  return (
    <section
      ref={paging.containerRef}
      aria-label="Đã tải về (Offline)"
      className="rounded-2xl border border-[var(--separator)] bg-[var(--bg-cell)]"
    >
      <div className="flex flex-col gap-3 border-b border-[var(--separator)] px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--fill-subtle)] text-[var(--accent-text)]">
            <Download className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <h2 className="text-[17px] font-semibold text-[var(--label)]">Đã tải về (Offline)</h2>
            <p className="mt-0.5 text-[13px] text-[var(--label-2)]">
              {records.length > 0
                ? `${records.length} bài hát · Đang dùng ${totalSizeLabel}`
                : "Lưu bài hát hoặc cả playlist để nghe trên Desktop ngay cả khi mất mạng"}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={loading || clearing}
            onClick={() => {
              setFreedNotice(null);
              void loadOfflineCache();
            }}
            aria-label="Làm mới danh sách nhạc offline"
            className="apple-press flex h-9 w-9 min-h-[32px] min-w-[32px] items-center justify-center rounded-xl border border-[var(--separator)] bg-[var(--bg-grouped)] text-[var(--label-2)] hover:bg-[var(--fill-subtle)] hover:text-[var(--label)] disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
          </button>

          <button
            type="button"
            disabled={clearing || records.length === 0}
            onClick={() => {
              setFreedNotice(null);
              setConfirmingClear(true);
            }}
            className="apple-press inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[var(--separator)] bg-[var(--bg-grouped)] px-3 text-[13px] font-medium text-[var(--danger-text)] hover:bg-[var(--fill-subtle)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Xóa tất cả</span>
          </button>
        </div>
      </div>

      {confirmingClear ? (
        <div
          role="alertdialog"
          aria-label="Xác nhận dọn bộ nhớ đệm offline"
          className="mx-5 mt-4 flex flex-col justify-between gap-3 rounded-xl border p-4 sm:flex-row sm:items-center"
          style={{
            backgroundColor: "var(--danger-bg)",
            borderColor: "var(--danger-border)",
            color: "var(--danger-text)",
          }}
        >
          <div>
            <p className="text-[14px] font-semibold">
              Xóa toàn bộ {records.length} bài hát đã tải ({totalSizeLabel})?
            </p>
            <p className="mt-0.5 text-[13px]">
              Tất cả tệp âm thanh offline trên máy sẽ bị xóa để giải phóng dung lượng.
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              disabled={clearing}
              onClick={() => setConfirmingClear(false)}
              className="apple-press min-h-[36px] rounded-xl bg-[var(--bg-cell)] px-3.5 text-[13px] font-semibold text-[var(--label)] hover:opacity-85"
            >
              Hủy
            </button>
            <button
              type="button"
              disabled={clearing}
              onClick={() => void handleConfirmClear()}
              className="apple-press min-h-[36px] rounded-xl px-3.5 text-[13px] font-semibold text-white hover:opacity-90 disabled:opacity-60"
              style={{ backgroundColor: "var(--accent-fill)" }}
            >
              {clearing ? "Đang dọn..." : "Xác nhận xóa"}
            </button>
          </div>
        </div>
      ) : null}

      {freedNotice ? (
        <div className="mx-5 mt-4 rounded-xl border border-[var(--separator)] bg-[var(--bg-grouped)] px-3.5 py-2.5 text-[13px] font-medium text-[var(--label)]">
          {freedNotice}
        </div>
      ) : null}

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

      {pendingItems.length > 0 ? (
        <div className="border-b border-[var(--separator)] px-5 py-3.5">
          <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--label-2)]">
            Tiến trình tải ({pendingItems.length})
          </p>
          <ul className="space-y-2">
            {pendingItems.map(([trackId, track]) => {
              const status = statusesById[trackId];
              const pct = Math.max(0, Math.min(100, Math.round(progressById[trackId] ?? 0)));
              const errMsg = errorsById[trackId];
              return (
                <li
                  key={trackId}
                  className="rounded-xl border border-[var(--separator)] bg-[var(--bg-grouped)] px-3.5 py-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[14px] font-semibold text-[var(--label)]">
                        {track.title}
                      </p>
                      <p className="truncate text-[12px] text-[var(--label-2)]">
                        {status === "error"
                          ? errMsg || "Tải thất bại"
                          : `Đang tải về... ${pct}%`}
                      </p>
                    </div>
                    {status === "error" ? (
                      <button
                        type="button"
                        onClick={() => void saveTrackOffline(track)}
                        className="apple-press shrink-0 rounded-lg bg-[var(--fill-subtle)] px-2.5 py-1.5 text-[12px] font-semibold text-[var(--accent-text)] hover:opacity-85"
                      >
                        Thử lại
                      </button>
                    ) : null}
                  </div>
                  {status === "downloading" ? (
                    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[var(--fill-subtle)]">
                      <div
                        className="h-full rounded-full transition-all"
                        style={{ width: `${pct}%`, backgroundColor: "var(--accent-fill)" }}
                      />
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      {loading && records.length === 0 ? (
        <div className="flex items-center gap-3 px-5 py-8 text-[14px] text-[var(--label-2)]">
          <Disc3 className="h-4 w-4 animate-spin" aria-hidden="true" />
          <span>Đang đọc danh sách bài hát đã tải...</span>
        </div>
      ) : records.length === 0 ? (
        <div className="px-5 py-10 text-center">
          <Download className="mx-auto h-8 w-8 text-[var(--label-2)]" aria-hidden="true" />
          <p className="mt-2.5 text-[15px] font-medium text-[var(--label)]">
            Chưa có bài hát nào được lưu offline
          </p>
          <p className="mx-auto mt-1 max-w-md text-[14px] text-[var(--label-2)]">
            Bấm biểu tượng tải xuống trên từng bài hát hoặc nút &ldquo;Tải cả playlist&rdquo; trong
            trang chi tiết playlist để nghe khi không có mạng.
          </p>
        </div>
      ) : (
        <ul className="divide-y divide-[var(--separator)]">
          {pagedRecords.pageItems.map((record) => {
            const track = toOfflineTrack(record);
            const isCurrent = currentTrack?.id === record.trackId;
            const isRowPlaying = isCurrent && isPlaying;
            const sizeLabel = formatFileSize(record.fileSizeBytes);
            const durationLabel = record.durationSec > 0 ? formatDuration(record.durationSec) : null;
            const nextAdded =
              queuedFeedback?.trackId === record.trackId && queuedFeedback.kind === "next";
            const endAdded =
              queuedFeedback?.trackId === record.trackId && queuedFeedback.kind === "end";

            return (
              <li
                key={record.trackId}
                onClick={() => handleTrackAction(record)}
                className="apple-row group flex items-center justify-between gap-2 px-4 py-3 sm:px-5"
              >
                <div
                  role="button"
                  tabIndex={0}
                  aria-label={isRowPlaying ? `Tạm dừng ${record.title}` : `Phát ${record.title}`}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      handleTrackAction(record);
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
                        {record.title}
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
                      {record.artist}
                      {sizeLabel ? ` · ${sizeLabel}` : ""}
                      {" · Offline"}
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
                      flashQueuedFeedback(record.trackId, "next");
                    }}
                    title="Phát tiếp theo"
                    aria-label={`Phát tiếp theo ${record.title}`}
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
                      flashQueuedFeedback(record.trackId, "end");
                    }}
                    title="Thêm vào hàng đợi"
                    aria-label={`Thêm ${record.title} vào hàng đợi`}
                    className="apple-press flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-[var(--label-2)] hover:bg-[var(--fill-subtle)] hover:text-[var(--label)] min-[900px]:h-8 min-[900px]:w-8 min-[900px]:min-h-[28px] min-[900px]:min-w-[28px]"
                    style={{ color: endAdded ? "var(--accent-text)" : undefined }}
                  >
                    {endAdded ? (
                      <Check className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <ListEnd className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      void deleteOfflineTrack(record.trackId);
                    }}
                    title="Xóa khỏi bộ nhớ đệm offline"
                    aria-label={`Xóa ${record.title} khỏi danh sách offline`}
                    className="apple-press flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-[var(--label-2)] hover:bg-[var(--fill-subtle)] hover:text-[var(--danger-text)] min-[900px]:h-8 min-[900px]:w-8 min-[900px]:min-h-[28px] min-[900px]:min-w-[28px]"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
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
      {!error && pagedRecords.pageItems.length > 0 && pagedRecords.totalPages > 1 ? (
        <div className="border-t border-[var(--separator)] px-5 pb-4 pt-2">
          <Pager
            page={pagedRecords.page}
            totalPages={pagedRecords.totalPages}
            onPageChange={paging.setPage}
            ariaLabel="Phân trang danh sách offline"
          />
        </div>
      ) : null}
    </section>
  );
}
