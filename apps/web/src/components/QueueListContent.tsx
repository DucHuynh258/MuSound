"use client";

import { ChevronDown, ChevronUp, ListMusic, Loader2, Play, Trash2 } from "lucide-react";
import { type CSSProperties, useEffect, useState } from "react";
import { formatDuration } from "../lib/format";
import { isLocalTrack } from "../lib/localLibrary";
import { usePlayerStore } from "../store/playerStore";
import { OfflineDownloadButton } from "./OfflineDownloadButton";
import { TrackArtwork } from "./TrackArtwork";

interface QueueListContentProps {
  variant: "desktop" | "mobile";
  theme?: "adaptive" | "immersive";
  hideCurrent?: boolean;
  onPlayTrackFromQueue?: () => void;
}

const IMMERSIVE_TOKENS: CSSProperties = {
  "--label": "#ffffff",
  "--label-2": "rgba(255, 255, 255, 0.72)",
  "--fill-subtle": "rgba(255, 255, 255, 0.12)",
  "--separator": "rgba(255, 255, 255, 0.14)",
  "--accent-text": "#ff5c77",
  "--accent-fill": "#d61a40",
  "--danger-text": "#ff8a9a",
} as CSSProperties;

export function QueueListContent({
  variant,
  theme = "adaptive",
  hideCurrent = false,
  onPlayTrackFromQueue,
}: QueueListContentProps) {
  const queue = usePlayerStore((state) => state.queue);
  const currentTrack = usePlayerStore((state) => state.currentTrack);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const playQueueIndex = usePlayerStore((state) => state.playQueueIndex);
  const removeFromQueue = usePlayerStore((state) => state.removeFromQueue);
  const reorderQueue = usePlayerStore((state) => state.reorderQueue);
  const clearUpcoming = usePlayerStore((state) => state.clearUpcoming);
  const autoplayEnabled = usePlayerStore((state) => state.autoplayEnabled);
  const isFetchingAutoplay = usePlayerStore((state) => state.isFetchingAutoplay);
  const toggleAutoplay = usePlayerStore((state) => state.toggleAutoplay);

  const [confirmingClear, setConfirmingClear] = useState(false);
  const [dragFromIndex, setDragFromIndex] = useState<number | null>(null);

  const isImmersive = theme === "immersive";
  const themeStyle = isImmersive ? IMMERSIVE_TOKENS : undefined;

  const activeTrack = queue[0] ?? currentTrack ?? null;
  const upcomingTracks = queue.slice(1);
  const isCurrentPlaying = Boolean(activeTrack && currentTrack?.id === activeTrack.id && isPlaying);

  useEffect(() => {
    if (upcomingTracks.length === 0 && confirmingClear) {
      setConfirmingClear(false);
    }
  }, [upcomingTracks.length, confirmingClear]);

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
        className={`relative inline-flex shrink-0 cursor-pointer items-center rounded-full p-0.5 transition-colors ${
          variant === "mobile" ? "h-7 w-12" : "h-6 w-11"
        }`}
        style={{
          backgroundColor: autoplayEnabled
            ? "var(--accent-fill)"
            : isImmersive
              ? "rgba(255, 255, 255, 0.22)"
              : "var(--fill-subtle)",
          boxShadow: autoplayEnabled
            ? undefined
            : isImmersive
              ? "inset 0 0 0 1px rgba(255, 255, 255, 0.18)"
              : "inset 0 0 0 1px var(--separator)",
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
      <div className="flex min-h-0 flex-1 flex-col" style={themeStyle}>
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
    <div className="flex min-h-0 flex-1 flex-col" style={themeStyle}>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {/* Current Track Section */}
        {!hideCurrent && activeTrack ? (
          <section aria-label="Đang phát" className="mb-3">
            <h3 className="px-2 pb-1.5 text-[11px] font-semibold uppercase tracking-wide text-[var(--label-2)]">
              Đang phát
            </h3>
            <div className="flex items-center justify-between gap-2 rounded-xl bg-[var(--fill-subtle)] px-2 py-2">
              <div className="flex min-w-0 flex-1 items-center gap-2.5 text-left">
                <TrackArtwork
                  track={activeTrack}
                  isPlaying={isCurrentPlaying}
                  sizeClass="h-10 w-10"
                  iconSizeClass="h-4 w-4"
                />

                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <p
                      className="truncate text-[14px] font-semibold"
                      style={{ color: "var(--accent-text)" }}
                    >
                      {activeTrack.title}
                    </p>
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-[var(--fill-subtle)] px-1.5 py-0.5 text-[11px] font-semibold text-[var(--accent-text)]">
                      <Play className="h-2.5 w-2.5 fill-current" aria-hidden="true" />
                      <span>{isCurrentPlaying ? "Đang phát" : "Đang chọn"}</span>
                    </span>
                  </div>
                  <p className="truncate text-[12px] text-[var(--label-2)]">
                    {activeTrack.artist}
                    {isLocalTrack(activeTrack) ? " · Trên máy" : ""}
                    {activeTrack.durationSec > 0 ? ` · ${formatDuration(activeTrack.durationSec)}` : ""}
                  </p>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-0.5">
                <OfflineDownloadButton track={activeTrack} />
              </div>
            </div>
          </section>
        ) : null}

        {/* Upcoming Tracks Section */}
        <section aria-label="Tiếp theo">
          <div className="flex items-center justify-between gap-2 px-2 pb-1.5">
            <h3 className="text-[11px] font-semibold uppercase tracking-wide text-[var(--label-2)]">
              {upcomingTracks.length > 0 ? `Tiếp theo · ${upcomingTracks.length} bài` : "Tiếp theo"}
            </h3>

            {upcomingTracks.length > 0 ? (
              confirmingClear ? (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      clearUpcoming();
                      setConfirmingClear(false);
                    }}
                    className={`${actionBtnMinH} cursor-pointer rounded-lg px-2.5 text-[12px] font-semibold text-white transition-opacity hover:opacity-90`}
                    style={{ backgroundColor: "var(--accent-fill)" }}
                  >
                    Xóa
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmingClear(false)}
                    className={`${actionBtnMinH} cursor-pointer rounded-lg bg-[var(--fill-subtle)] px-2.5 text-[12px] font-medium text-[var(--label)] transition-opacity hover:opacity-80`}
                  >
                    Hủy
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmingClear(true)}
                  className={`${actionBtnMinH} cursor-pointer rounded-lg px-2.5 text-[12px] font-semibold text-[var(--accent-text)] transition-colors hover:bg-[var(--fill-subtle)]`}
                >
                  Xóa tiếp theo
                </button>
              )
            ) : null}
          </div>

          {upcomingTracks.length === 0 ? (
            <div className="rounded-xl px-3 py-6 text-center">
              <p className="text-[13px] font-medium text-[var(--label)]">Chưa có bài tiếp theo</p>
              <p className="mt-1 text-[12px] text-[var(--label-2)]">
                Thêm bài hát vào hàng đợi hoặc bật Tự động phát tiếp.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-[var(--separator)]">
              {upcomingTracks.map((track, upcomingIdx) => {
                const index = upcomingIdx + 1;
                const canMoveUp = index > 1;
                const canMoveDown = index < queue.length - 1;

                return (
                  <li
                    key={`${track.id}-${index}`}
                    draggable
                    onDragStart={() => setDragFromIndex(index)}
                    onDragOver={(event) => {
                      if (dragFromIndex !== null && dragFromIndex >= 1) {
                        event.preventDefault();
                      }
                    }}
                    onDrop={() => {
                      if (dragFromIndex !== null && dragFromIndex >= 1 && dragFromIndex !== index) {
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
                      className={`flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left ${
                        variant === "mobile" ? "min-h-[44px]" : ""
                      }`}
                    >
                      <TrackArtwork
                        track={track}
                        isPlaying={false}
                        sizeClass="h-10 w-10"
                        iconSizeClass="h-4 w-4"
                      />

                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[14px] font-semibold text-[var(--label)]">
                          {track.title}
                        </p>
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
                        className={`flex cursor-pointer items-center justify-center rounded-lg text-[var(--label-2)] transition-colors hover:bg-[var(--fill-subtle)] hover:text-[var(--label)] disabled:cursor-not-allowed disabled:opacity-30 ${iconBtnSize}`}
                      >
                        <ChevronUp className="h-4 w-4" aria-hidden="true" />
                      </button>

                      <button
                        type="button"
                        disabled={!canMoveDown}
                        onClick={() => reorderQueue(index, index + 1)}
                        aria-label={`Đưa ${track.title} xuống`}
                        className={`flex cursor-pointer items-center justify-center rounded-lg text-[var(--label-2)] transition-colors hover:bg-[var(--fill-subtle)] hover:text-[var(--label)] disabled:cursor-not-allowed disabled:opacity-30 ${iconBtnSize}`}
                      >
                        <ChevronDown className="h-4 w-4" aria-hidden="true" />
                      </button>

                      <button
                        type="button"
                        onClick={() => removeFromQueue(index)}
                        aria-label={`Xóa ${track.title} khỏi hàng đợi`}
                        className={`flex cursor-pointer items-center justify-center rounded-lg text-[var(--label-2)] transition-colors hover:bg-[var(--fill-subtle)] hover:text-[var(--danger-text)] ${iconBtnSize}`}
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
      {autoplayControl}
    </div>
  );
}
