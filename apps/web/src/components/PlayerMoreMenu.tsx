"use client";

import {
  AlertCircle,
  CheckCircle2,
  Disc3,
  Download,
  Heart,
  ListMusic,
  ListPlus,
  Moon,
  MoreHorizontal,
  Quote,
  Radio,
  Share2,
  ThumbsDown,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAnimatedPresence } from "../hooks/useAnimatedPresence";
import { useDialogA11y } from "../hooks/useDialogA11y";
import { desktopBridge } from "../lib/desktopBridge";
import { type PlayableTrack, isLocalTrack } from "../lib/localLibrary";
import { formatSleepTimerRemaining } from "../lib/sleepTimer";
import { useLibraryStore } from "../store/libraryStore";
import { useOfflineStore } from "../store/offlineStore";
import { usePlayerStore } from "../store/playerStore";
import { useSleepTimerStore } from "../store/sleepTimerStore";
import { useToastStore } from "../store/toastStore";
import { PlaylistPickerButton } from "./PlaylistPickerButton";

interface PlayerMoreMenuProps {
  track: PlayableTrack | null;
  align?: "up" | "down";
  onOpenQueue?: () => void;
  onOpenLyrics?: () => void;
}

export function PlayerMoreMenu({
  track,
  align = "up",
  onOpenQueue,
  onOpenLyrics,
}: PlayerMoreMenuProps) {
  const [open, setOpen] = useState(false);
  const [playlistPickerOpen, setPlaylistPickerOpen] = useState(false);
  const [isDesktop, setIsDesktop] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const menuPresence = useAnimatedPresence(open, { durationMs: 180 });

  const likedIds = useLibraryStore((state) => state.likedIds);
  const pendingLikeIds = useLibraryStore((state) => state.pendingLikeIds);
  const toggleLike = useLibraryStore((state) => state.toggleLike);

  const trackId = track?.id ?? "";
  const offlineStatus = useOfflineStore((state) =>
    trackId ? (state.statusesById[trackId] ?? "idle") : "idle"
  );
  const offlineProgress = useOfflineStore((state) =>
    trackId ? (state.progressById[trackId] ?? 0) : 0
  );
  const saveTrackOffline = useOfflineStore((state) => state.saveTrackOffline);
  const deleteOfflineTrack = useOfflineStore((state) => state.deleteOfflineTrack);

  const markNotInterested = usePlayerStore((state) => state.markNotInterested);
  const startRadio = usePlayerStore((state) => state.startRadio);
  const nextTrack = usePlayerStore((state) => state.nextTrack);
  const currentTrack = usePlayerStore((state) => state.currentTrack);
  const queue = usePlayerStore((state) => state.queue);
  const sleepMode = useSleepTimerStore((state) => state.mode);
  const sleepRemainingMs = useSleepTimerStore((state) => state.remainingMs);
  const setSleepTimerOpen = useSleepTimerStore((state) => state.setOpen);

  const currentIsLocal = isLocalTrack(track);
  const isLiked = Boolean(track && !currentIsLocal && likedIds.has(track.id));
  const isLikePending = Boolean(track && !currentIsLocal && pendingLikeIds.has(track.id));
  const hasActionRows = true;

  useEffect(() => {
    setIsDesktop(desktopBridge.isDesktop());
  }, []);

  useEffect(() => {
    if (!track) {
      setOpen(false);
      setPlaylistPickerOpen(false);
    }
  }, [track]);

  const handleCloseMenu = useCallback(() => {
    setOpen(false);
  }, []);

  useDialogA11y({
    open,
    onClose: handleCloseMenu,
    containerRef,
  });

  useEffect(() => {
    if (!open) {
      return;
    }

    const handlePointerDown = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };

    document.addEventListener("pointerdown", handlePointerDown);

    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
    };
  }, [open]);

  const handleToggleLike = () => {
    if (!track || currentIsLocal || isLikePending) {
      return;
    }
    const nextLiked = !isLiked;
    setOpen(false);
    void toggleLike(track).then(() => {
      const afterState = useLibraryStore.getState();
      if (afterState.likesError && afterState.likedIds.has(track.id) !== nextLiked) {
        useToastStore
          .getState()
          .showToast("Không thể cập nhật Yêu thích", { tone: "error" });
        return;
      }
      const isNowLiked = afterState.likedIds.has(track.id);
      useToastStore
        .getState()
        .showToast(
          isNowLiked ? "Đã thêm vào Yêu thích" : "Đã bỏ yêu thích",
          isNowLiked ? { tone: "success" } : undefined
        );
    });
  };

  const handleShare = () => {
    if (!track) {
      return;
    }
    setOpen(false);
    const shareText = `${track.title} — ${track.artist}`;
    const shareUrl = typeof window !== "undefined" ? window.location.href : "";

    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      void navigator
        .share({ title: track.title, text: shareText, url: shareUrl || undefined })
        .catch(() => {
          // User cancelled native share sheet
        });
      return;
    }

    const clipboardText = shareUrl ? `${shareText}\n${shareUrl}` : shareText;
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      void navigator.clipboard
        .writeText(clipboardText)
        .then(() => {
          useToastStore
            .getState()
            .showToast("Đã sao chép thông tin bài hát", { tone: "success" });
        })
        .catch(() => {
          useToastStore
            .getState()
            .showToast("Không thể sao chép liên kết", { tone: "error" });
        });
      return;
    }

    useToastStore
      .getState()
      .showToast("Thiết bị không hỗ trợ chia sẻ hoặc sao chép", { tone: "error" });
  };

  const handleOfflineAction = () => {
    if (!track || currentIsLocal || offlineStatus === "downloading") {
      return;
    }
    setOpen(false);
    if (offlineStatus === "saved") {
      void deleteOfflineTrack(track.id).then(() => {
        const afterStatus = useOfflineStore.getState().statusesById[track.id];
        if (afterStatus !== "saved") {
          useToastStore.getState().showToast("Đã xóa bản offline");
        } else {
          useToastStore
            .getState()
            .showToast("Không thể xóa bản offline", { tone: "error" });
        }
      });
      return;
    }

    useToastStore.getState().showToast(`Đang tải offline "${track.title}"`);
    void saveTrackOffline(track).then((ok) => {
      if (ok) {
        useToastStore
          .getState()
          .showToast("Đã lưu nghe offline", { tone: "success" });
      } else if (useOfflineStore.getState().statusesById[track.id] === "error") {
        useToastStore
          .getState()
          .showToast("Lưu offline thất bại", { tone: "error" });
      }
    });
  };

  const handleStartRadio = () => {
    if (!track || currentIsLocal) {
      return;
    }
    setOpen(false);
    startRadio(track);
    useToastStore.getState().showToast(`Đã tạo Radio theo ${track.title}`, { tone: "success" });
  };

  const handleSuggestLess = () => {
    if (!track || currentIsLocal) {
      return;
    }
    setOpen(false);
    const result = markNotInterested(track.id);
    if (currentTrack?.id === track.id && queue.length > 1) {
      nextTrack();
    }
    useToastStore.getState().showToast("Sẽ đề xuất ít nội dung tương tự hơn", {
      action: {
        label: "Hoàn tác",
        onAction: result.undo,
      },
    });
  };

  const offlinePercent = Math.max(0, Math.min(100, Math.round(offlineProgress)));
  const positionClass =
    align === "up"
      ? "bottom-full right-0 mb-2 origin-bottom-right"
      : "top-full right-0 mt-2 origin-top-right";

  return (
    <>
      <div
        ref={containerRef}
        className={`relative shrink-0 ${open ? "z-30" : "z-10"}`}
      >
        <button
          type="button"
          disabled={!track}
          onClick={(event) => {
            event.stopPropagation();
            setOpen((prev) => !prev);
          }}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label="Thêm tùy chọn bài hát"
          title="Thêm tùy chọn"
          className={`apple-press relative flex h-8 w-8 min-h-[32px] min-w-[32px] cursor-pointer items-center justify-center rounded-full text-white after:absolute after:-inset-1.5 after:content-[''] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/85 disabled:cursor-not-allowed disabled:opacity-40 ${
            open ? "bg-white/24" : "bg-white/12 hover:bg-white/20"
          }`}
        >
          <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
        </button>

        {menuPresence.shouldRender && track ? (
          <div
            role="menu"
            aria-label={`Tùy chọn cho ${track.title}`}
            aria-hidden={!menuPresence.isVisible || undefined}
            data-state={menuPresence.isVisible ? "open" : "closed"}
            onClick={(event) => event.stopPropagation()}
            className={`apple-menu-zoom absolute ${positionClass} w-64 rounded-2xl border border-white/16 bg-[rgba(24,24,28,0.92)] p-2 text-white shadow-[0_20px_52px_rgba(0,0,0,0.62)] backdrop-blur-2xl`}
            style={{
              WebkitBackdropFilter: "blur(28px) saturate(180%)",
              backdropFilter: "blur(28px) saturate(180%)",
            }}
          >
            {/* Top 2-column quick actions (Apple Music style) */}
            <div
              className={`grid grid-cols-2 gap-1.5 ${
                hasActionRows ? "border-b border-white/12 pb-2" : ""
              }`}
            >
              <button
                type="button"
                role="menuitem"
                disabled={currentIsLocal || isLikePending}
                onClick={handleToggleLike}
                className="apple-press-subtle flex min-h-[54px] cursor-pointer flex-col items-center justify-center gap-1 rounded-xl bg-white/8 px-2 py-2 text-[12px] font-medium text-white hover:bg-white/14 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-white/80 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Heart
                  className={`h-[18px] w-[18px] ${
                    isLiked ? "fill-[#ff375f] text-[#ff375f]" : "text-white"
                  }`}
                  aria-hidden="true"
                />
                <span>{isLiked ? "Đã thích" : "Yêu thích"}</span>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={handleShare}
                className="apple-press-subtle flex min-h-[54px] cursor-pointer flex-col items-center justify-center gap-1 rounded-xl bg-white/8 px-2 py-2 text-[12px] font-medium text-white hover:bg-white/14 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-white/80"
              >
                <Share2 className="h-[18px] w-[18px]" aria-hidden="true" />
                <span>Chia sẻ</span>
              </button>
            </div>

            {/* Action rows */}
            {hasActionRows ? (
              <div className="mt-1.5 flex flex-col gap-0.5">
              {!currentIsLocal ? (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpen(false);
                    setPlaylistPickerOpen(true);
                  }}
                  className="apple-press-subtle flex min-h-[42px] w-full cursor-pointer items-center justify-between gap-3 rounded-xl px-3 py-2 text-left text-[14px] font-medium text-white hover:bg-white/12 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-white/80"
                >
                  <span>Thêm vào playlist</span>
                  <ListPlus className="h-4 w-4 shrink-0 text-white/80" aria-hidden="true" />
                </button>
              ) : null}

              {!currentIsLocal ? (
                <button
                  type="button"
                  role="menuitem"
                  onClick={handleStartRadio}
                  className="apple-press-subtle flex min-h-[42px] w-full cursor-pointer items-center justify-between gap-3 rounded-xl px-3 py-2 text-left text-[14px] font-medium text-white hover:bg-white/12 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-white/80"
                >
                  <span>Tạo Radio từ bài này</span>
                  <Radio className="h-4 w-4 shrink-0 text-white/80" aria-hidden="true" />
                </button>
              ) : null}

              {!currentIsLocal ? (
                <button
                  type="button"
                  role="menuitem"
                  onClick={handleSuggestLess}
                  className="apple-press-subtle flex min-h-[42px] w-full cursor-pointer items-center justify-between gap-3 rounded-xl px-3 py-2 text-left text-[14px] font-medium text-white hover:bg-white/12 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-white/80"
                >
                  <span>Đề xuất ít hơn</span>
                  <ThumbsDown className="h-4 w-4 shrink-0 text-white/80" aria-hidden="true" />
                </button>
              ) : null}

              {isDesktop && !currentIsLocal ? (
                <button
                  type="button"
                  role="menuitem"
                  disabled={offlineStatus === "downloading"}
                  onClick={handleOfflineAction}
                  className="apple-press-subtle flex min-h-[42px] w-full cursor-pointer items-center justify-between gap-3 rounded-xl px-3 py-2 text-left text-[14px] font-medium text-white hover:bg-white/12 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-white/80 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <span>
                    {offlineStatus === "downloading"
                      ? `Đang tải offline (${offlinePercent}%)`
                      : offlineStatus === "saved"
                        ? "Đã lưu offline"
                        : offlineStatus === "error"
                          ? "Thử lưu offline lại"
                          : "Lưu nghe offline"}
                  </span>
                  {offlineStatus === "downloading" ? (
                    <Disc3
                      className="h-4 w-4 shrink-0 animate-spin text-[var(--accent-text)]"
                      aria-hidden="true"
                    />
                  ) : offlineStatus === "saved" ? (
                    <CheckCircle2
                      className="h-4 w-4 shrink-0 text-[var(--accent-text)]"
                      aria-hidden="true"
                    />
                  ) : offlineStatus === "error" ? (
                    <AlertCircle
                      className="h-4 w-4 shrink-0 text-[#ffb0be]"
                      aria-hidden="true"
                    />
                  ) : (
                    <Download
                      className="h-4 w-4 shrink-0 text-white/80"
                      aria-hidden="true"
                    />
                  )}
                </button>
              ) : null}

              {onOpenQueue ? (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpen(false);
                    onOpenQueue();
                  }}
                  className="apple-press-subtle flex min-h-[42px] w-full cursor-pointer items-center justify-between gap-3 rounded-xl px-3 py-2 text-left text-[14px] font-medium text-white hover:bg-white/12 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-white/80"
                >
                  <span>Hàng đợi phát</span>
                  <ListMusic className="h-4 w-4 shrink-0 text-white/80" aria-hidden="true" />
                </button>
              ) : null}

              {onOpenLyrics ? (
                <button
                  type="button"
                  role="menuitem"
                  disabled={currentIsLocal}
                  onClick={() => {
                    setOpen(false);
                    onOpenLyrics();
                  }}
                  className="apple-press-subtle flex min-h-[42px] w-full cursor-pointer items-center justify-between gap-3 rounded-xl px-3 py-2 text-left text-[14px] font-medium text-white hover:bg-white/12 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-white/80 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <span>Lời bài hát</span>
                  <Quote className="h-4 w-4 shrink-0 text-white/80" aria-hidden="true" />
                </button>
              ) : null}

              <button
                type="button"
                role="menuitem"
                data-sleep-timer-trigger="true"
                onClick={() => {
                  setOpen(false);
                  setSleepTimerOpen(true);
                }}
                className="apple-press-subtle flex min-h-[42px] w-full cursor-pointer items-center justify-between gap-3 rounded-xl px-3 py-2 text-left text-[14px] font-medium text-white hover:bg-white/12 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-white/80"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span>Hẹn giờ ngủ</span>
                  {sleepMode !== "off" ? (
                    <span className="tabular-nums text-[12px] font-semibold text-[#ff8a9a]">
                      {sleepMode === "countdown"
                        ? formatSleepTimerRemaining(sleepRemainingMs)
                        : "Hết bài"}
                    </span>
                  ) : null}
                </span>
                <Moon
                  className={`h-4 w-4 shrink-0 ${
                    sleepMode !== "off" ? "text-[#ff8a9a]" : "text-white/80"
                  }`}
                  aria-hidden="true"
                />
              </button>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      {track && !currentIsLocal ? (
        <PlaylistPickerButton
          trackId={track.id}
          trackTitle={track.title}
          theme="immersive"
          hideTrigger
          controlledOpen={playlistPickerOpen}
          onControlledOpenChange={setPlaylistPickerOpen}
        />
      ) : null}
    </>
  );
}
