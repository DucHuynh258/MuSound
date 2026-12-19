"use client";

import { ChevronDown, ChevronUp, ListMusic, Loader2, Play, Trash2 } from "lucide-react";
import { useState } from "react";
import { formatDuration } from "../lib/format";
import { isLocalTrack } from "../lib/localLibrary";
import { usePlayerStore } from "../store/playerStore";
import { OfflineDownloadButton } from "./OfflineDownloadButton";
import { TrackArtwork } from "./TrackArtwork";

interface QueueListContentProps {
  variant: "desktop" | "mobile";
  onPlayTrackFromQueue?: () => void;
}

export function QueueListContent({ variant, onPlayTrackFromQueue }: QueueListContentProps) {
  const queue = usePlayerStore((state) => state.queue);
  const queueIndex = usePlayerStore((state) => state.queueIndex);
  const currentTrack = usePlayerStore((state) => state.currentTrack);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const playQueueIndex = usePlayerStore((state) => state.playQueueIndex);
  const removeFromQueue = usePlayerStore((state) => state.removeFromQueue);
  const reorderQueue = usePlayerStore((state) => state.reorderQueue);
  const clearQueue = usePlayerStore((state) => state.clearQueue);
  const autoplayEnabled = usePlayerStore((state) => state.autoplayEnabled);
  const isFetchingAutoplay = usePlayerStore((state) => state.isFetchingAutoplay);
  const toggleAutoplay = usePlayerStore((state) => state.toggleAutoplay);

  const [confirmingClear, setConfirmingClear] = useState(false);
  const [dragFromIndex, setDragFromIndex] = useState<number | null>(null);

  const iconBtnSize =
    variant === "mobile"
      ? "h-11 w-11 min-h-[44px] min-w-[44px]"
      : "h-8 w-8 min-h-[28px] min-w-[28px]";
  const actionBtnMinH = variant === "mobile" ? "min-h-[44px]" : "min-h-[32px]";

  const autoplayControl = (
    <div
      className={`flex items-center justify-between gap-3 border-t border-[var(--separator)] px-4 py-2.5 ${
        variant === "mobile" ? "min-h-[52px]" : "min-h-[44px]"
      }`}
    >
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] font-medium text-[var(--label)]">
          Tự động phát tiếp (Autoplay)
        </p>
        {isFetchingAutoplay ? (
          <p
            role="status"
            aria-live="polite"
            className="mt-0.5 flex items-center gap-1.5 text-[11px] text-[var(--label-2)]"
          >
            <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
            <span>Đang tải gợi ý...</span>
          </p>
        ) : null}
      </div>

      <button
        type="button"
        role="switch"
        aria-checked={autoplayEnabled}
        aria-label="Tự động phát tiếp (Autoplay)"
        onClick={toggleAutoplay}
        className={`relative inline-flex shrink-0 items-center rounded-full p-0.5 transition-colors ${
          variant === "mobile" ? "h-7 w-12" : "h-6 w-11"
        }`}
        style={{
          backgroundColor: autoplayEnabled ? "var(--accent-fill)" : "var(--fill-subtle)",
          boxShadow: autoplayEnabled ? undefined : "inset 0 0 0 1px var(--separator)",
        }}
      >
        <span
          aria-hidden="true"
          className={`pointer-events-none inline-block rounded-full bg-white shadow-sm transition-transform ${
            variant === "mobile" ? "h-6 w-6" : "h-5 w-5"
          } ${autoplayEnabled ? "translate-x-5" : "translate-x-0"}`}
        />
      </button>
    </div>
  );

  if (queue.length === 0) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex flex-1 flex-col items-center justify-center px-5 py-10 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--fill-subtle)] text-[var(--label-2)]">
            <ListMusic className="h-6 w-6" aria-hidden="true" />
          </div>
          <p className="mt-3 text-[15px] font-semibold text-[var(--label)]">Hàng đợi đang trống</p>
          <p className="mt-1 max-w-xs text-[13px] text-[var(--label-2)]">
            Chọn một bài hát hoặc nhấn nút thêm vào hàng đợi từ danh sách nhạc để sắp xếp phiên nghe.
          </p>
        </div>
        {autoplayControl}
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-between border-b border-[var(--separator)] px-4 py-2.5">
        <p className="text-[13px] font-medium text-[var(--label-2)]">
          {queue.length} bài trong hàng đợi
        </p>

        {confirmingClear ? (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                clearQueue();
                setConfirmingClear(false);
              }}
              className={`${actionBtnMinH} rounded-lg px-2.5 text-[12px] font-semibold text-white transition-opacity hover:opacity-90`}
              style={{ backgroundColor: "var(--accent-fill)" }}
            >
              Xóa tất cả
            </button>
            <button
              type="button"
              onClick={() => setConfirmingClear(false)}
              className={`${actionBtnMinH} rounded-lg bg-[var(--fill-subtle)] px-2.5 text-[12px] font-medium text-[var(--label)] transition-opacity hover:opacity-80`}
            >
              Hủy
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setConfirmingClear(true)}
            className={`${actionBtnMinH} rounded-lg px-2.5 text-[12px] font-semibold text-[var(--accent-text)] transition-colors hover:bg-[var(--fill-subtle)]`}
          >
            Xóa hàng đợi
          </button>
        )}
      </div>

      <ul className="min-h-0 flex-1 divide-y divide-[var(--separator)] overflow-y-auto px-2 py-1">
        {queue.map((track, index) => {
          const isCurrent = index === queueIndex && currentTrack?.id === track.id;
          const isRowPlaying = isCurrent && isPlaying;
          const canMoveUp = index > 0;
          const canMoveDown = index < queue.length - 1;

          return (
            <li
              key={`${track.id}-${index}`}
              draggable
              onDragStart={() => setDragFromIndex(index)}
              onDragOver={(event) => {
                if (dragFromIndex !== null) {
                  event.preventDefault();
                }
              }}
              onDrop={() => {
                if (dragFromIndex !== null && dragFromIndex !== index) {
                  reorderQueue(dragFromIndex, index);
                }
                setDragFromIndex(null);
              }}
              onDragEnd={() => setDragFromIndex(null)}
              className="flex items-center justify-between gap-2 rounded-xl px-2 py-2 transition-colors hover:bg-[var(--fill-subtle)]"
            >
              <button
                type="button"
                onClick={() => {
                  playQueueIndex(index);
                  onPlayTrackFromQueue?.();
                }}
                aria-label={`Phát ${track.title} trong hàng đợi`}
                className={`flex min-w-0 flex-1 items-center gap-2.5 text-left ${
                  variant === "mobile" ? "min-h-[44px]" : ""
                }`}
              >
                <TrackArtwork
                  track={track}
                  isPlaying={isRowPlaying}
                  sizeClass="h-10 w-10"
                  iconSizeClass="h-4 w-4"
                />

                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <p
                      className="truncate text-[14px] font-semibold"
                      style={{ color: isCurrent ? "var(--accent-text)" : "var(--label)" }}
                    >
                      {track.title}
                    </p>
                    {isCurrent ? (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-[var(--fill-subtle)] px-1.5 py-0.5 text-[11px] font-semibold text-[var(--accent-text)]">
                        <Play className="h-2.5 w-2.5 fill-current" aria-hidden="true" />
                        <span>{isRowPlaying ? "Đang phát" : "Đang chọn"}</span>
                      </span>
                    ) : null}
                  </div>
                  <p className="truncate text-[12px] text-[var(--label-2)]">
                    {track.artist}
                    {isLocalTrack(track) ? " · Trên máy" : ""}
                    {track.durationSec > 0 ? ` · ${formatDuration(track.durationSec)}` : ""}
                  </p>
                </div>
              </button>

              <div className="flex shrink-0 items-center gap-0.5">
                <OfflineDownloadButton track={track} />
                <button
                  type="button"
                  disabled={!canMoveUp}
                  onClick={() => reorderQueue(index, index - 1)}
                  aria-label={`Đưa ${track.title} lên`}
                  className={`flex items-center justify-center rounded-lg text-[var(--label-2)] transition-colors hover:bg-[var(--fill-subtle)] hover:text-[var(--label)] disabled:cursor-not-allowed disabled:opacity-30 ${iconBtnSize}`}
                >
                  <ChevronUp className="h-4 w-4" aria-hidden="true" />
                </button>

                <button
                  type="button"
                  disabled={!canMoveDown}
                  onClick={() => reorderQueue(index, index + 1)}
                  aria-label={`Đưa ${track.title} xuống`}
                  className={`flex items-center justify-center rounded-lg text-[var(--label-2)] transition-colors hover:bg-[var(--fill-subtle)] hover:text-[var(--label)] disabled:cursor-not-allowed disabled:opacity-30 ${iconBtnSize}`}
                >
                  <ChevronDown className="h-4 w-4" aria-hidden="true" />
                </button>

                <button
                  type="button"
                  onClick={() => removeFromQueue(index)}
                  aria-label={`Xóa ${track.title} khỏi hàng đợi`}
                  className={`flex items-center justify-center rounded-lg text-[var(--label-2)] transition-colors hover:bg-[var(--fill-subtle)] hover:text-[var(--danger-text)] ${iconBtnSize}`}
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      {autoplayControl}
    </div>
  );
}
