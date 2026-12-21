"use client";

import { X } from "lucide-react";
import { useAnimatedPresence } from "../hooks/useAnimatedPresence";
import { usePlayerStore } from "../store/playerStore";
import { QueueListContent } from "./QueueListContent";

export function QueueDrawer() {
  const isQueueOpen = usePlayerStore((state) => state.isQueueOpen);
  const setQueueOpen = usePlayerStore((state) => state.setQueueOpen);
  const { shouldRender, isVisible } = useAnimatedPresence(isQueueOpen, { durationMs: 180 });

  if (!shouldRender) {
    return null;
  }

  return (
    <aside
      aria-label="Ngăn kéo hàng đợi phát"
      aria-hidden={!isVisible || undefined}
      data-state={isVisible ? "open" : "closed"}
      className={`apple-glass-floating apple-transition-overlay fixed bottom-32 right-6 z-30 hidden max-h-[min(32rem,calc(100dvh-10rem))] w-96 origin-bottom-right flex-col overflow-hidden rounded-2xl min-[900px]:flex ${
        isVisible
          ? "translate-y-0 scale-100 opacity-100"
          : "pointer-events-none translate-y-4 scale-[0.96] opacity-0"
      }`}
    >
      <header className="flex items-center justify-between border-b border-[var(--separator)] px-4 py-3">
        <h2 className="text-[16px] font-semibold text-[var(--label)]">Hàng đợi</h2>
        <button
          type="button"
          onClick={() => setQueueOpen(false)}
          aria-label="Đóng hàng đợi"
          className="apple-press flex h-8 w-8 min-h-[28px] min-w-[28px] items-center justify-center rounded-full text-[var(--label-2)] hover:bg-[var(--fill-subtle)] hover:text-[var(--label)]"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </header>

      <QueueListContent variant="desktop" />
    </aside>
  );
}
