"use client";

import { AlertCircle, CheckCircle2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useAnimatedPresence } from "../hooks/useAnimatedPresence";
import { type ToastItem, useToastStore } from "../store/toastStore";

export function ToastViewport() {
  const toast = useToastStore((state) => state.toast);
  const [displayedToast, setDisplayedToast] = useState<ToastItem | null>(null);
  const { shouldRender, isVisible } = useAnimatedPresence(Boolean(toast), { durationMs: 260 });

  useEffect(() => {
    if (toast) {
      setDisplayedToast(toast);
    }
  }, [toast]);

  const activeToast = toast ?? displayedToast;

  return (
    <div
      role="status"
      aria-live="polite"
      aria-atomic="true"
      className="pointer-events-none fixed inset-x-0 bottom-36 z-[60] flex justify-center px-4 min-[900px]:bottom-32 min-[900px]:left-64"
    >
      {shouldRender && activeToast ? (
        <div
          className={`apple-glass apple-transition-overlay inline-flex max-w-sm items-center gap-2 rounded-full px-4 py-2 text-[13px] font-medium text-[var(--label)] ${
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
        </div>
      ) : null}
    </div>
  );
}
