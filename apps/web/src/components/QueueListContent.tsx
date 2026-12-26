"use client";

import type { DiscoveryMode } from "@musound/shared";
import {
  ChevronDown,
  ChevronUp,
  ListMusic,
  Loader2,
  MoreHorizontal,
  Play,
  Radio,
  RefreshCw,
  ThumbsDown,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useLongPress } from "../hooks/useLongPress";
import { formatDuration } from "../lib/format";
import { type PlayableTrack, isLocalTrack } from "../lib/localLibrary";
import { usePlayerStore } from "../store/playerStore";
import { usePreferencesStore } from "../store/preferencesStore";
import { useToastStore } from "../store/toastStore";
import { OfflineDownloadButton } from "./OfflineDownloadButton";
import { TrackArtwork } from "./TrackArtwork";

const DISCOVERY_MODE_OPTIONS: readonly { id: DiscoveryMode; label: string }[] = [
  { id: "discover", label: "Khám phá" },
  { id: "balanced", label: "Cân bằng" },
  { id: "familiar", label: "Quen thuộc" },
];

interface QueueListContentProps {
  variant: "desktop" | "mobile";
  theme?: "adaptive" | "immersive";
  hideCurrent?: boolean;
  hideAutoplay?: boolean;
  onPlayTrackFromQueue?: () => void;
}

interface QueueTrackRowProps {
  track: PlayableTrack;
  index: number;
  queueLength: number;
  isSuggested: boolean;
  reasonLabel?: string;
  isMenuOpen: boolean;
  variant: "desktop" | "mobile";
  theme: "adaptive" | "immersive";
  iconBtnSize: string;
  dragFromIndex: number | null;
  onDragStart: () => void;
  onDragEnd: () => void;
  onDropRow: () => void;
  onPlay: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onToggleMenu: () => void;
  onOpenMenu: () => void;
  onStartRadio: () => void;
  onNotInterested: () => void;
  onRemove: () => void;
}

function QueueTrackRow({
  track,
  index,
  queueLength,
  isSuggested,
  reasonLabel,
  isMenuOpen,
  variant,
  theme,
  iconBtnSize,
  dragFromIndex,
  onDragStart,
  onDragEnd,
  onDropRow,
  onPlay,
  onMoveUp,
  onMoveDown,
  onToggleMenu,
  onOpenMenu,
  onStartRadio,
  onNotInterested,
  onRemove,
}: QueueTrackRowProps) {
  const canMoveUp = index > 1;
  const canMoveDown = index < queueLength - 1;
  const canStartRadio = !isLocalTrack(track);
  const canSuggestLess = isSuggested && !isLocalTrack(track);
  const hasMenu = canStartRadio || canSuggestLess;
  const longPressHandlers = useLongPress({
    enabled: hasMenu,
    onLongPress: onOpenMenu,
  });

  return (
    <li
      {...longPressHandlers}
      draggable
      onDragStart={onDragStart}
      onDragOver={(event) => {
        if (dragFromIndex !== null && dragFromIndex >= 1) {
          event.preventDefault();
        }
      }}
      onDrop={onDropRow}
      onDragEnd={onDragEnd}
      className="apple-row relative flex items-center justify-between gap-2 rounded-xl px-2 py-2"
    >
      <button
        type="button"
        onClick={onPlay}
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
          {reasonLabel ? (
            <p className="mt-0.5 truncate text-[11px] text-[var(--label-3)]">
              {reasonLabel}
            </p>
          ) : null}
        </div>
      </button>

      <div className="flex shrink-0 items-center gap-0.5">
        <OfflineDownloadButton track={track} theme={theme} />
        <button
          type="button"
          disabled={!canMoveUp}
          onClick={onMoveUp}
          aria-label={`Đưa ${track.title} lên`}
          className={`apple-press flex cursor-pointer items-center justify-center rounded-lg text-[var(--label-2)] hover:bg-[var(--fill-subtle)] hover:text-[var(--label)] disabled:cursor-not-allowed disabled:opacity-30 ${iconBtnSize}`}
        >
          <ChevronUp className="h-4 w-4" aria-hidden="true" />
        </button>

        <button
          type="button"
          disabled={!canMoveDown}
          onClick={onMoveDown}
          aria-label={`Đưa ${track.title} xuống`}
          className={`apple-press flex cursor-pointer items-center justify-center rounded-lg text-[var(--label-2)] hover:bg-[var(--fill-subtle)] hover:text-[var(--label)] disabled:cursor-not-allowed disabled:opacity-30 ${iconBtnSize}`}
        >
          <ChevronDown className="h-4 w-4" aria-hidden="true" />
        </button>

        {hasMenu ? (
          <div className="relative" data-queue-row-menu>
            <button
              type="button"
              aria-label={`Tùy chọn cho ${track.title}`}
              aria-haspopup="menu"
              aria-expanded={isMenuOpen}
              onClick={onToggleMenu}
              className={`apple-press flex cursor-pointer items-center justify-center rounded-lg text-[var(--label-2)] hover:bg-[var(--fill-subtle)] hover:text-[var(--label)] ${iconBtnSize}`}
            >
              <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
            </button>
            {isMenuOpen ? (
              <div
                role="menu"
                className="apple-glass absolute right-0 top-full z-20 mt-1 min-w-[196px] overflow-hidden rounded-xl border border-[var(--separator)] p-1 shadow-lg"
              >
                {canStartRadio ? (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={onStartRadio}
                    className={`flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 text-left text-[13px] font-medium text-[var(--label)] hover:bg-[var(--fill-subtle)] ${
                      variant === "mobile" ? "min-h-[44px]" : "min-h-[34px]"
                    }`}
                  >
                    <Radio className="h-4 w-4 shrink-0 text-[var(--label-2)]" aria-hidden="true" />
                    <span>Tạo Radio từ bài này</span>
                  </button>
                ) : null}
                {canSuggestLess ? (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={onNotInterested}
                    className={`flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 text-left text-[13px] font-medium text-[var(--label)] hover:bg-[var(--fill-subtle)] ${
                      variant === "mobile" ? "min-h-[44px]" : "min-h-[34px]"
                    }`}
                  >
                    <ThumbsDown className="h-4 w-4 shrink-0 text-[var(--label-2)]" aria-hidden="true" />
                    <span>Đề xuất ít hơn</span>
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}

        <button
          type="button"
          onClick={onRemove}
          aria-label={`Xóa ${track.title} khỏi hàng đợi`}
          className={`apple-press flex cursor-pointer items-center justify-center rounded-lg text-[var(--label-2)] hover:bg-[var(--fill-subtle)] hover:text-[var(--danger-text)] ${iconBtnSize}`}
        >
          <Trash2 className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </li>
  );
}

export function QueueListContent({
  variant,
  theme = "adaptive",
  hideCurrent = false,
  hideAutoplay = false,
  onPlayTrackFromQueue,
}: QueueListContentProps) {
  const queue = usePlayerStore((state) => state.queue);
  const currentTrack = usePlayerStore((state) => state.currentTrack);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const suggestedTrackIds = usePlayerStore((state) => state.suggestedTrackIds);
  const suggestionReasons = usePlayerStore((state) => state.suggestionReasons);
  const suggestionReasonLabels = usePlayerStore((state) => state.suggestionReasonLabels);
  const radioSeedTrack = usePlayerStore((state) => state.radioSeedTrack);
  const startRadio = usePlayerStore((state) => state.startRadio);
  const clearRadioSeed = usePlayerStore((state) => state.clearRadioSeed);
  const discoveryMode = usePreferencesStore((state) => state.discoveryMode);
  const setDiscoveryMode = usePreferencesStore((state) => state.setDiscoveryMode);
  const playQueueIndex = usePlayerStore((state) => state.playQueueIndex);
  const removeFromQueue = usePlayerStore((state) => state.removeFromQueue);
  const reorderQueue = usePlayerStore((state) => state.reorderQueue);
  const clearUpcoming = usePlayerStore((state) => state.clearUpcoming);
  const refreshAutoplay = usePlayerStore((state) => state.refreshAutoplay);
  const markNotInterested = usePlayerStore((state) => state.markNotInterested);
  const autoplayEnabled = usePlayerStore((state) => state.autoplayEnabled);
  const isFetchingAutoplay = usePlayerStore((state) => state.isFetchingAutoplay);
  const toggleAutoplay = usePlayerStore((state) => state.toggleAutoplay);
  const showToast = useToastStore((state) => state.showToast);

  const [confirmingClear, setConfirmingClear] = useState(false);
  const [dragFromIndex, setDragFromIndex] = useState<number | null>(null);
  const [openMenuTrackId, setOpenMenuTrackId] = useState<string | null>(null);

  const isImmersive = theme === "immersive";
  const rootThemeClass = isImmersive ? "np-immersive" : "";

  const activeTrack = queue[0] ?? currentTrack ?? null;
  const upcomingEntries = queue.slice(1).map((track, idx) => ({
    track,
    queueIndex: idx + 1,
    isSuggested: suggestedTrackIds.includes(track.id),
  }));
  const userUpcomingEntries = upcomingEntries.filter((entry) => !entry.isSuggested);
  const autoUpcomingEntries = upcomingEntries.filter((entry) => entry.isSuggested);
  const isCurrentPlaying = Boolean(activeTrack && currentTrack?.id === activeTrack.id && isPlaying);

  useEffect(() => {
    if (upcomingEntries.length === 0 && confirmingClear) {
      setConfirmingClear(false);
    }
  }, [upcomingEntries.length, confirmingClear]);

  useEffect(() => {
    if (!openMenuTrackId) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpenMenuTrackId(null);
      }
    };
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target?.closest("[data-queue-row-menu]")) {
        setOpenMenuTrackId(null);
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("pointerdown", handlePointerDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("pointerdown", handlePointerDown);
    };
  }, [openMenuTrackId]);

  const iconBtnSize =
    variant === "mobile"
      ? "h-11 w-11 min-h-[44px] min-w-[44px]"
      : "h-8 w-8 min-h-[28px] min-w-[28px]";
  const actionBtnMinH = variant === "mobile" ? "min-h-[44px]" : "min-h-[32px]";

  function handleRemove(index: number) {
    const result = removeFromQueue(index);
    if (result?.wasSuggested && index > 0) {
      showToast("Đã xóa khỏi hàng đợi", {
        action: {
          label: "Hoàn tác",
          onAction: result.undo,
        },
      });
    }
  }

  function handleNotInterested(track: PlayableTrack) {
    setOpenMenuTrackId(null);
    const result = markNotInterested(track.id);
    showToast("Đã ẩn khỏi gợi ý", {
      action: {
        label: "Hoàn tác",
        onAction: result.undo,
      },
    });
  }

  function handleStartRadio(track: PlayableTrack) {
    setOpenMenuTrackId(null);
    if (isLocalTrack(track)) {
      return;
    }
    startRadio(track);
    showToast(`Đã tạo Radio theo ${track.title}`, { tone: "success" });
  }

  function renderQueueRow(track: PlayableTrack, index: number, isSuggested: boolean) {
    const rowMenuKey = `${track.id}-${index}`;
    const richLabel = isSuggested ? suggestionReasonLabels[track.id] : undefined;
    const fallbackReason = isSuggested && suggestionReasons[track.id]
      ? `Vì bạn nghe ${suggestionReasons[track.id]}`
      : undefined;
    return (
      <QueueTrackRow
        key={rowMenuKey}
        track={track}
        index={index}
        queueLength={queue.length}
        isSuggested={isSuggested}
        reasonLabel={richLabel ?? fallbackReason}
        isMenuOpen={openMenuTrackId === rowMenuKey}
        variant={variant}
        theme={theme}
        iconBtnSize={iconBtnSize}
        dragFromIndex={dragFromIndex}
        onDragStart={() => setDragFromIndex(index)}
        onDragEnd={() => setDragFromIndex(null)}
        onDropRow={() => {
          if (dragFromIndex !== null && dragFromIndex >= 1 && dragFromIndex !== index) {
            reorderQueue(dragFromIndex, index);
          }
          setDragFromIndex(null);
        }}
        onPlay={() => {
          playQueueIndex(index);
          onPlayTrackFromQueue?.();
        }}
        onMoveUp={() => reorderQueue(index, index - 1)}
        onMoveDown={() => reorderQueue(index, index + 1)}
        onToggleMenu={() =>
          setOpenMenuTrackId((prev) => (prev === rowMenuKey ? null : rowMenuKey))
        }
        onOpenMenu={() => setOpenMenuTrackId(rowMenuKey)}
        onStartRadio={() => handleStartRadio(track)}
        onNotInterested={() => handleNotInterested(track)}
        onRemove={() => handleRemove(index)}
      />
    );
  }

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
        className={`apple-press relative inline-flex shrink-0 cursor-pointer items-center rounded-full p-0.5 transition-colors duration-200 ease-[var(--ease-apple)] ${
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
          className={`pointer-events-none inline-block rounded-full bg-white shadow-sm transition-transform duration-200 ease-[var(--ease-apple)] ${
            variant === "mobile" ? "h-6 w-6" : "h-5 w-5"
          } ${autoplayEnabled ? "translate-x-5" : "translate-x-0"}`}
        />
      </button>
    </div>
  );

  if (queue.length === 0) {
    return (
      <div className={`flex min-h-0 flex-1 flex-col ${rootThemeClass}`.trim()}>
        <div className="flex flex-1 flex-col items-center justify-center px-5 py-10 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--fill-subtle)] text-[var(--label-2)]">
            <ListMusic className="h-6 w-6" aria-hidden="true" />
          </div>
          <p className="mt-3 text-[15px] font-semibold text-[var(--label)]">Hàng đợi đang trống</p>
          <p className="mt-1 max-w-xs text-[13px] text-[var(--label-2)]">
            Chọn một bài hát hoặc nhấn nút thêm vào hàng đợi từ danh sách nhạc để sắp xếp phiên nghe.
          </p>
        </div>
        {!hideAutoplay ? autoplayControl : null}
      </div>
    );
  }

  return (
    <div className={`flex min-h-0 flex-1 flex-col ${rootThemeClass}`.trim()}>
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
                <OfflineDownloadButton track={activeTrack} theme={theme} />
              </div>
            </div>
          </section>
        ) : null}

        {/* User Upcoming Zone */}
        {userUpcomingEntries.length > 0 || (autoUpcomingEntries.length === 0 && !isFetchingAutoplay) ? (
          <section aria-label="Tiếp theo của bạn">
            <div className="flex items-center justify-between gap-2 px-2 pb-1.5">
              <h3 className="text-[11px] font-semibold uppercase tracking-wide text-[var(--label-2)]">
                {userUpcomingEntries.length > 0
                  ? `Tiếp theo của bạn · ${userUpcomingEntries.length} bài`
                  : "Tiếp theo của bạn"}
              </h3>

              {upcomingEntries.length > 0 ? (
                confirmingClear ? (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        clearUpcoming();
                        setConfirmingClear(false);
                      }}
                      className={`apple-press ${actionBtnMinH} cursor-pointer rounded-lg px-2.5 text-[12px] font-semibold text-white hover:opacity-90`}
                      style={{ backgroundColor: "var(--accent-fill)" }}
                    >
                      Xóa
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmingClear(false)}
                      className={`apple-press ${actionBtnMinH} cursor-pointer rounded-lg bg-[var(--fill-subtle)] px-2.5 text-[12px] font-medium text-[var(--label)] hover:opacity-80`}
                    >
                      Hủy
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmingClear(true)}
                    className={`apple-press ${actionBtnMinH} cursor-pointer rounded-lg px-2.5 text-[12px] font-semibold text-[var(--accent-text)] hover:bg-[var(--fill-subtle)]`}
                  >
                    Xóa tiếp theo
                  </button>
                )
              ) : null}
            </div>

            {userUpcomingEntries.length === 0 ? (
              <div className="rounded-xl px-3 py-6 text-center">
                <p className="text-[13px] font-medium text-[var(--label)]">Chưa có bài tiếp theo</p>
                <p className="mt-1 text-[12px] text-[var(--label-2)]">
                  Thêm bài hát vào hàng đợi hoặc bật Tự động phát tiếp.
                </p>
              </div>
            ) : (
              <ul className="divide-y divide-[var(--separator)]">
                {userUpcomingEntries.map((entry) =>
                  renderQueueRow(entry.track, entry.queueIndex, false)
                )}
              </ul>
            )}
          </section>
        ) : null}

        {/* Autoplay Suggestion Zone */}
        {autoUpcomingEntries.length > 0 || isFetchingAutoplay ? (
          <section
            aria-label="Tự động phát"
            className={userUpcomingEntries.length > 0 ? "mt-4" : ""}
          >
            <div className="space-y-2 px-2 pb-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-[11px] font-semibold uppercase tracking-wide text-[var(--label-2)]">
                  {autoUpcomingEntries.length > 0
                    ? `Tự động phát · ${autoUpcomingEntries.length} bài`
                    : "Tự động phát"}
                </h3>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={isFetchingAutoplay}
                    onClick={refreshAutoplay}
                    aria-label="Làm mới gợi ý tự động phát"
                    className={`apple-press inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 text-[12px] font-semibold text-[var(--accent-text)] hover:bg-[var(--fill-subtle)] disabled:opacity-50 ${actionBtnMinH}`}
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${isFetchingAutoplay ? "animate-spin" : ""}`}
                      aria-hidden="true"
                    />
                    <span>Làm mới</span>
                  </button>

                  {userUpcomingEntries.length === 0 && autoUpcomingEntries.length > 0 ? (
                    confirmingClear ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            clearUpcoming();
                            setConfirmingClear(false);
                          }}
                          className={`apple-press ${actionBtnMinH} cursor-pointer rounded-lg px-2.5 text-[12px] font-semibold text-white hover:opacity-90`}
                          style={{ backgroundColor: "var(--accent-fill)" }}
                        >
                          Xóa
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmingClear(false)}
                          className={`apple-press ${actionBtnMinH} cursor-pointer rounded-lg bg-[var(--fill-subtle)] px-2.5 text-[12px] font-medium text-[var(--label)] hover:opacity-80`}
                        >
                          Hủy
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmingClear(true)}
                        className={`apple-press ${actionBtnMinH} cursor-pointer rounded-lg px-2 text-[12px] font-semibold text-[var(--label-2)] hover:bg-[var(--fill-subtle)] hover:text-[var(--label)]`}
                      >
                        Xóa
                      </button>
                    )
                  ) : null}
                </div>
              </div>

              {radioSeedTrack ? (
                <div className="flex items-center justify-between gap-2 rounded-xl bg-[var(--fill-subtle)] px-2.5 py-1.5 text-[12px]">
                  <span className="flex min-w-0 items-center gap-1.5 font-medium text-[var(--accent-text)]">
                    <Radio className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span className="truncate">Radio: {radioSeedTrack.title}</span>
                  </span>
                  <button
                    type="button"
                    onClick={clearRadioSeed}
                    aria-label="Thoát chế độ Radio"
                    className="apple-press flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-[var(--label-2)] hover:bg-[var(--bg-cell)] hover:text-[var(--label)]"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              ) : (
                <div
                  role="radiogroup"
                  aria-label="Chế độ khám phá"
                  className="grid grid-cols-3 gap-1 rounded-lg bg-[var(--fill-subtle)] p-0.5"
                >
                  {DISCOVERY_MODE_OPTIONS.map((option) => {
                    const isActive = discoveryMode === option.id;
                    return (
                      <button
                        key={option.id}
                        type="button"
                        role="radio"
                        aria-checked={isActive}
                        onClick={() => {
                          if (discoveryMode !== option.id) {
                            setDiscoveryMode(option.id);
                            refreshAutoplay();
                          }
                        }}
                        className={`apple-press-subtle cursor-pointer rounded-md px-1.5 py-1 text-[11px] transition-colors ${
                          variant === "mobile" ? "min-h-[34px]" : "min-h-[26px]"
                        }`}
                        style={{
                          backgroundColor: isActive ? "var(--bg-cell)" : "transparent",
                          color: isActive ? "var(--label)" : "var(--label-2)",
                          fontWeight: isActive ? 600 : 500,
                        }}
                      >
                        {option.label}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {autoUpcomingEntries.length > 0 ? (
              <ul className="divide-y divide-[var(--separator)]">
                {autoUpcomingEntries.map((entry) =>
                  renderQueueRow(entry.track, entry.queueIndex, true)
                )}
              </ul>
            ) : (
              <div className="flex items-center justify-center gap-2 rounded-xl px-3 py-5 text-[12px] text-[var(--label-2)]">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Đang chọn bài gợi ý cho bạn...</span>
              </div>
            )}
          </section>
        ) : null}
      </div>
      {!hideAutoplay ? autoplayControl : null}
    </div>
  );
}
