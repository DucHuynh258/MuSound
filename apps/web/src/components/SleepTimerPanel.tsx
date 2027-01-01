"use client";

import { Check, Disc3, Moon, Plus, X } from "lucide-react";
import { useCallback, useEffect, useId, useRef } from "react";
import { useAnimatedPresence } from "../hooks/useAnimatedPresence";
import { useDialogA11y, useIsDesktopViewport } from "../hooks/useDialogA11y";
import {
  SLEEP_TIMER_EXTEND_MINUTES,
  SLEEP_TIMER_PRESET_MINUTES,
  computeSleepProgress,
  formatSleepTimerRemaining,
  formatTrackRemainingSec,
} from "../lib/sleepTimer";
import { usePlayerStore } from "../store/playerStore";
import { useSleepTimerStore } from "../store/sleepTimerStore";
import { useToastStore } from "../store/toastStore";
import { Portal } from "./Portal";

const RING_SIZE = 160;
const RING_STROKE = 5;
const RING_RADIUS = 70;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

interface SleepTimerContentProps {
  theme: "adaptive" | "immersive";
  onClose: () => void;
  closeButtonRef?: React.RefObject<HTMLButtonElement | null>;
}

function SleepTimerContent({ theme, onClose, closeButtonRef }: SleepTimerContentProps) {
  const gradientId = useId();
  const mode = useSleepTimerStore((state) => state.mode);
  const remainingMs = useSleepTimerStore((state) => state.remainingMs);
  const totalDurationMs = useSleepTimerStore((state) => state.totalDurationMs);
  const fadeGain = useSleepTimerStore((state) => state.fadeGain);
  const setCountdownMinutes = useSleepTimerStore((state) => state.setCountdownMinutes);
  const extendCountdownMinutes = useSleepTimerStore((state) => state.extendCountdownMinutes);
  const setEndOfTrack = useSleepTimerStore((state) => state.setEndOfTrack);
  const cancel = useSleepTimerStore((state) => state.cancel);

  const currentTrack = usePlayerStore((state) => state.currentTrack);
  const currentTime = usePlayerStore((state) => state.currentTime);
  const duration = usePlayerStore((state) => state.duration);
  const hasCurrentTrack = Boolean(currentTrack);

  const effectiveDurationSec =
    duration > 0 ? duration : currentTrack?.durationSec ?? 0;
  const trackRemainingSec =
    effectiveDurationSec > 0 ? Math.max(0, effectiveDurationSec - Math.max(0, currentTime)) : 0;
  const trackRemainingLabel = formatTrackRemainingSec(currentTime, effectiveDurationSec);

  const isImmersive = theme === "immersive";
  const textPrimary = isImmersive ? "text-white" : "text-[var(--label)]";
  const textSecondary = isImmersive ? "text-white/65" : "text-[var(--label-2)]";
  const borderCls = isImmersive ? "border-white/12" : "border-[var(--separator)]";
  const chipCls = isImmersive
    ? "border-white/14 bg-white/[0.07] text-white hover:bg-white/[0.14]"
    : "border-[var(--separator)] bg-[var(--fill-subtle)] text-[var(--label)] hover:border-[var(--accent)]/35";
  const pillSubtleCls = isImmersive
    ? "border-white/14 bg-white/10 text-white hover:bg-white/18"
    : "border-[var(--separator)] bg-[var(--fill-subtle)] text-[var(--label)] hover:bg-[var(--fill-subtle)]/80";
  const dangerPillCls = isImmersive
    ? "border-[#ff375f]/30 bg-[#ff375f]/16 text-[#ff7a91] hover:bg-[#ff375f]/26"
    : "border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-text)] hover:opacity-90";
  const accentText = isImmersive ? "text-[#ff6b81]" : "text-[var(--accent-text)]";
  const outlineFocus = isImmersive
    ? "focus-visible:outline-white/85"
    : "focus-visible:outline-[var(--accent)]";
  const trackStroke = isImmersive ? "rgba(255,255,255,0.12)" : "rgba(120,120,128,0.2)";

  const headerSubtitle =
    mode === "countdown"
      ? fadeGain < 1
        ? "Đang giảm âm lượng êm ái..."
        : "Đang đếm ngược"
      : mode === "end_of_track"
        ? "Đang chờ hết bài hiện tại"
        : "Tự động tạm dừng êm ái";

  const ringProgress =
    mode === "countdown"
      ? computeSleepProgress(remainingMs, totalDurationMs)
      : mode === "end_of_track"
        ? effectiveDurationSec > 0
          ? computeSleepProgress(trackRemainingSec * 1000, effectiveDurationSec * 1000)
          : 1
        : 0;
  const ringDashOffset = RING_CIRCUMFERENCE * (1 - ringProgress);

  const handleSelectPreset = (minutes: number) => {
    setCountdownMinutes(minutes);
    onClose();
    useToastStore.getState().showToast(`Đã đặt hẹn giờ ngủ: ${minutes} phút`, { tone: "success" });
  };

  const handleExtend = () => {
    extendCountdownMinutes(SLEEP_TIMER_EXTEND_MINUTES);
    useToastStore
      .getState()
      .showToast(`Đã cộng thêm ${SLEEP_TIMER_EXTEND_MINUTES} phút`, { tone: "success" });
  };

  const handleCancel = () => {
    cancel();
    useToastStore.getState().showToast("Đã tắt hẹn giờ ngủ");
  };

  const handleEndOfTrack = () => {
    if (!hasCurrentTrack) {
      return;
    }
    setEndOfTrack();
    onClose();
    useToastStore
      .getState()
      .showToast("Nhạc sẽ dừng sau khi hết bài hiện tại", { tone: "success" });
  };

  return (
    <>
      <header className={`flex items-center justify-between gap-3 border-b ${borderCls} px-4 pb-3 pt-3.5`}>
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${
              mode !== "off"
                ? isImmersive
                  ? "bg-gradient-to-br from-[#ff375f]/30 to-[#818cf8]/30 text-[#ff8a9a]"
                  : "bg-[var(--accent)]/14 text-[var(--accent-text)]"
                : isImmersive
                  ? "bg-white/10 text-white/85"
                  : "bg-[var(--fill-subtle)] text-[var(--label)]"
            }`}
          >
            <Moon className="h-4 w-4" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h2 className={`truncate text-[15px] font-semibold leading-tight ${textPrimary}`}>
              Hẹn giờ ngủ
            </h2>
            <p className={`truncate text-[12px] leading-tight ${textSecondary}`}>
              {headerSubtitle}
            </p>
          </div>
        </div>
        <button
          ref={closeButtonRef}
          type="button"
          onClick={onClose}
          aria-label="Đóng hẹn giờ ngủ"
          className={`apple-press flex h-8 w-8 min-h-[32px] min-w-[32px] shrink-0 cursor-pointer items-center justify-center rounded-full ${textSecondary} ${
            isImmersive ? "hover:bg-white/12 hover:text-white" : "hover:bg-[var(--fill-subtle)] hover:text-[var(--label)]"
          } focus-visible:outline-2 focus-visible:outline-offset-2 ${outlineFocus}`}
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </header>

      <div className="flex flex-col gap-3 p-4">
        {mode !== "off" ? (
          <div className="flex flex-col items-center pb-1">
            <div className="relative flex h-[160px] w-[160px] items-center justify-center">
              <svg
                width={RING_SIZE}
                height={RING_SIZE}
                viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`}
                className="-rotate-90"
                aria-hidden="true"
              >
                <defs>
                  <linearGradient id={gradientId} x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stopColor="#ff375f" />
                    <stop offset="100%" stopColor="#818cf8" />
                  </linearGradient>
                </defs>
                <circle
                  cx={RING_SIZE / 2}
                  cy={RING_SIZE / 2}
                  r={RING_RADIUS}
                  fill="none"
                  stroke={trackStroke}
                  strokeWidth={RING_STROKE}
                />
                <circle
                  cx={RING_SIZE / 2}
                  cy={RING_SIZE / 2}
                  r={RING_RADIUS}
                  fill="none"
                  stroke={`url(#${gradientId})`}
                  strokeWidth={RING_STROKE}
                  strokeLinecap="round"
                  strokeDasharray={RING_CIRCUMFERENCE}
                  strokeDashoffset={ringDashOffset}
                  className="transition-[stroke-dashoffset] duration-300 ease-out motion-reduce:transition-none"
                />
              </svg>

              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-3 text-center">
                <span className={`text-[11px] font-medium ${textSecondary}`}>
                  {mode === "countdown"
                    ? fadeGain < 1
                      ? "Đang giảm âm..."
                      : "Còn lại"
                    : "Hết bài này"}
                </span>
                <span className={`mt-0.5 tabular-nums text-[30px] font-bold leading-none tracking-tight ${textPrimary}`}>
                  {mode === "countdown"
                    ? formatSleepTimerRemaining(remainingMs)
                    : trackRemainingLabel ?? "Hết bài"}
                </span>
              </div>
            </div>

            <div className="mt-3 flex w-full items-center gap-2">
              {mode === "countdown" ? (
                <button
                  type="button"
                  onClick={handleExtend}
                  className={`apple-press inline-flex min-h-[40px] flex-1 cursor-pointer items-center justify-center gap-1 rounded-full border px-3 text-[13px] font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 ${outlineFocus} ${pillSubtleCls}`}
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{SLEEP_TIMER_EXTEND_MINUTES} phút</span>
                </button>
              ) : null}
              <button
                type="button"
                onClick={handleCancel}
                className={`apple-press inline-flex min-h-[40px] flex-1 cursor-pointer items-center justify-center rounded-full border px-3 text-[13px] font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 ${outlineFocus} ${dangerPillCls}`}
              >
                Tắt hẹn giờ
              </button>
            </div>
          </div>
        ) : null}

        {/* 2x3 Liquid Glass preset chips */}
        <div className="grid grid-cols-3 gap-2">
          {SLEEP_TIMER_PRESET_MINUTES.map((minutes) => (
            <button
              key={minutes}
              type="button"
              onClick={() => handleSelectPreset(minutes)}
              className={`apple-press flex min-h-[46px] cursor-pointer items-center justify-center rounded-2xl border px-2 text-[13px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 ${outlineFocus} ${chipCls}`}
            >
              {minutes} phút
            </button>
          ))}
        </div>

        {/* End of current track card */}
        <button
          type="button"
          disabled={!hasCurrentTrack}
          onClick={handleEndOfTrack}
          aria-pressed={mode === "end_of_track"}
          className={`apple-press flex min-h-[52px] w-full cursor-pointer items-center justify-between gap-3 rounded-2xl border px-3.5 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 disabled:cursor-not-allowed disabled:opacity-40 ${outlineFocus} ${
            mode === "end_of_track"
              ? isImmersive
                ? "border-[#ff6b81]/40 bg-gradient-to-r from-[#ff375f]/22 to-[#818cf8]/18 text-white"
                : "border-[var(--accent)]/40 bg-[var(--accent)]/12 text-[var(--label)]"
              : chipCls
          }`}
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${
                mode === "end_of_track"
                  ? "bg-[#ff375f] text-white"
                  : isImmersive
                    ? "bg-white/10 text-white/80"
                    : "bg-[var(--bg-cell)] text-[var(--label-2)]"
              }`}
            >
              <Disc3 className="h-4 w-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="truncate text-[13px] font-semibold leading-tight">
                Hết bài hiện tại
              </p>
              <p className={`mt-0.5 truncate text-[11px] leading-tight ${textSecondary}`}>
                {hasCurrentTrack ? currentTrack?.title : "Chưa phát bài hát"}
              </p>
            </div>
          </div>
          {mode === "end_of_track" ? (
            <Check className={`h-4 w-4 shrink-0 ${accentText}`} aria-hidden="true" />
          ) : null}
        </button>
      </div>
    </>
  );
}

export function SleepTimerPanel() {
  const isOpen = useSleepTimerStore((state) => state.isOpen);
  const setOpen = useSleepTimerStore((state) => state.setOpen);
  const isNowPlayingOpen = usePlayerStore((state) => state.isNowPlayingOpen);
  const isDesktopViewport = useIsDesktopViewport();
  const useModalLayout = isDesktopViewport === false || isNowPlayingOpen;
  const { shouldRender, isVisible } = useAnimatedPresence(isOpen, { durationMs: 220 });

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const handleClose = useCallback(() => setOpen(false), [setOpen]);

  useDialogA11y({
    open: isOpen && useModalLayout,
    enabled: useModalLayout,
    onClose: handleClose,
    containerRef: dialogRef,
    initialFocusRef: closeButtonRef,
  });

  useEffect(() => {
    if (!isOpen || useModalLayout) {
      return;
    }
    const handlePointerDown = (event: PointerEvent) => {
      if (dialogRef.current?.contains(event.target as Node)) {
        return;
      }
      const trigger = (event.target as Element | null)?.closest?.("[data-sleep-timer-trigger='true']");
      if (trigger) {
        return;
      }
      setOpen(false);
    };
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [isOpen, useModalLayout, setOpen]);

  if (!shouldRender) {
    return null;
  }

  if (useModalLayout) {
    return (
      <Portal>
        <div
          data-state={isVisible ? "open" : "closed"}
          onClick={handleClose}
          className={`fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm transition-opacity duration-200 motion-reduce:transition-none ${
            isVisible ? "opacity-100" : "opacity-0"
          }`}
        >
          <div
            ref={dialogRef}
            role="dialog"
            tabIndex={-1}
            aria-modal="true"
            aria-label="Hẹn giờ ngủ"
            onClick={(event) => event.stopPropagation()}
            className="apple-menu-zoom flex w-full max-w-[360px] flex-col overflow-hidden rounded-[28px] border border-white/15 bg-[rgba(20,20,25,0.92)] text-white shadow-[0_28px_72px_rgba(0,0,0,0.7)]"
            style={{
              WebkitBackdropFilter: "blur(32px) saturate(190%)",
              backdropFilter: "blur(32px) saturate(190%)",
            }}
          >
            <SleepTimerContent theme="immersive" onClose={handleClose} closeButtonRef={closeButtonRef} />
          </div>
        </div>
      </Portal>
    );
  }

  return (
    <aside
      ref={dialogRef}
      aria-label="Hẹn giờ ngủ"
      aria-hidden={!isVisible || undefined}
      data-state={isVisible ? "open" : "closed"}
      className="apple-glass-floating apple-drawer-bloom fixed bottom-32 right-6 z-30 hidden w-[336px] flex-col overflow-hidden rounded-[24px] min-[900px]:flex"
    >
      <SleepTimerContent theme="adaptive" onClose={handleClose} closeButtonRef={closeButtonRef} />
    </aside>
  );
}
