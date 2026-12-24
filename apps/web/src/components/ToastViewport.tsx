"use client";

import { AlertCircle, CheckCircle2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useAnimatedPresence } from "../hooks/useAnimatedPresence";
import { useIsDesktopViewport } from "../hooks/useDialogA11y";
import { usePlayerStore } from "../store/playerStore";
import { type ToastItem, useToastStore } from "../store/toastStore";

export function ToastViewport() {
  const toast = useToastStore((state) => state.toast);
  const isNowPlayingOpen = usePlayerStore((state) => state.isNowPlayingOpen);
  const isPlayerSheetOpen = usePlayerStore((state) => state.isPlayerSheetOpen);
  const isDesktopViewport = useIsDesktopViewport();
  const [displayedToast, setDisplayedToast] = useState<ToastItem | null>(null);
  const { shouldRender, isVisible } = useAnimatedPresence(Boolean(toast), { durationMs: 180 });

  useEffect(() => {
    if (toast) {
      setDisplayedToast(toast);
    }
  }, [toast]);

  const activeToast = toast ?? displayedToast;
  const useClearGlass =
    (isNowPlayingOpen && isDesktopViewport === true) ||
    (isPlayerSheetOpen && isDesktopViewport === false);

  return (
    <div
      role="status"
      aria-live="polite"
      aria-atomic="true"
      className={`pointer-events-none fixed inset-x-0 bottom-[calc(9.5rem+env(safe-area-inset-bottom,0px))] z-[60] flex justify-center px-4 min-[900px]:bottom-32 ${
        isNowPlayingOpen ? "min-[900px]:left-0" : "min-[900px]:left-64"
      }`}
    >
      {shouldRender && activeToast ? (
        <div
          data-state={isVisible ? "open" : "closed"}
          className={`apple-transition-overlay inline-flex max-w-md items-center gap-2 rounded-full px-4 py-2 text-[13px] font-medium ${
            activeToast.action ? "pointer-events-auto pr-2" : ""
          } ${
            useClearGlass
              ? "np-immersive apple-glass-clear text-white"
              : "apple-glass text-[var(--label)]"
          } ${
            isVisible ? "translate-y-0 scale-100 opacity-100" : "translate-y-2 scale-95 opacity-0"
          }`}
        >
          {activeToast.tone === "success" ? (
            <CheckCircle2
              className="h-4 w-4 shrink-0 text-[var(--accent-text)]"
              aria-hidden="true"
            />
          ) : activeToast.tone === "error" ? (
            <AlertCircle
              className="h-4 w-4 shrink-0 text-[var(--danger-text)]"
              aria-hidden="true"
            />
          ) : null}
          <span className="truncate">{activeToast.message}</span>
          {activeToast.action ? (
            <button
              type="button"
              onClick={() => {
                const action = activeToast.action;
                useToastStore.getState().dismissToast(activeToast.id);
                action?.onAction();
              }}
              className="apple-press ml-1 inline-flex min-h-[44px] shrink-0 cursor-pointer items-center rounded-full px-3 text-[13px] font-semibold text-[var(--accent-text)] hover:bg-[var(--fill-subtle)] min-[900px]:min-h-[32px]"
            >
              {activeToast.action.label}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
