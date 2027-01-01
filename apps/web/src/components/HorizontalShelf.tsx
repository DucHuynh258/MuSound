"use client";

import {
  ChevronLeft,
  ChevronRight,
  Loader2,
  MoreHorizontal,
  Pause,
  Play,
  Radio,
  ThumbsDown,
} from "lucide-react";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { useLongPress } from "../hooks/useLongPress";
import { PlayingEqualizer } from "./PlayingEqualizer";

const SKELETON_CARD_KEYS = ["sk-1", "sk-2", "sk-3", "sk-4", "sk-5", "sk-6"] as const;

export interface HorizontalShelfProps {
  id: string;
  title: string;
  subtitle?: string;
  actionLabel?: string;
  onAction?: () => void;
  headerExtra?: ReactNode;
  ariaBusy?: boolean;
  children: ReactNode;
}

export function HorizontalShelf({
  id,
  title,
  subtitle,
  actionLabel,
  onAction,
  headerExtra,
  ariaBusy,
  children,
}: HorizontalShelfProps) {
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const updateScrollState = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) {
      setCanScrollLeft(false);
      setCanScrollRight(false);
      return;
    }
    const maxScroll = el.scrollWidth - el.clientWidth;
    setCanScrollLeft(el.scrollLeft > 2);
    setCanScrollRight(maxScroll - el.scrollLeft > 2);
  }, []);

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) {
      return;
    }
    updateScrollState();
    el.addEventListener("scroll", updateScrollState, { passive: true });
    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(updateScrollState);
      resizeObserver.observe(el);
    }
    return () => {
      el.removeEventListener("scroll", updateScrollState);
      resizeObserver?.disconnect();
    };
  }, [updateScrollState, children]);

  function scrollByDirection(direction: -1 | 1) {
    const el = scrollerRef.current;
    if (!el) {
      return;
    }
    const prefersReducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const step = Math.max(240, el.clientWidth);
    el.scrollBy({
      left: direction * step,
      behavior: prefersReducedMotion ? "auto" : "smooth",
    });
  }

  return (
    <section aria-labelledby={id} aria-busy={ariaBusy || undefined} className="min-w-0 space-y-3">
      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 id={id} className="text-[20px] font-bold tracking-tight text-[var(--label)]">
            {title}
          </h2>
          {subtitle ? (
            <p className="mt-0.5 truncate text-[13px] text-[var(--label-2)]">{subtitle}</p>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {headerExtra}

          {actionLabel && onAction ? (
            <button
              type="button"
              onClick={onAction}
              className="apple-press inline-flex min-h-[44px] items-center gap-0.5 rounded-lg px-2 text-[13px] font-semibold text-[var(--accent-text)] hover:bg-[var(--fill-subtle)] min-[900px]:min-h-[28px]"
            >
              <span>{actionLabel}</span>
              <ChevronRight className="h-4 w-4 shrink-0" aria-hidden="true" />
            </button>
          ) : null}

          <div className="hidden items-center gap-1.5 min-[900px]:flex">
            <button
              type="button"
              onClick={() => scrollByDirection(-1)}
              disabled={!canScrollLeft}
              aria-label={`Cuộn sang trái — ${title}`}
              className="apple-press flex h-8 w-8 min-h-[28px] min-w-[28px] items-center justify-center rounded-full border border-[var(--separator)] bg-[var(--bg-cell)] text-[var(--label)] hover:bg-[var(--fill-subtle)] disabled:opacity-35"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => scrollByDirection(1)}
              disabled={!canScrollRight}
              aria-label={`Cuộn sang phải — ${title}`}
              className="apple-press flex h-8 w-8 min-h-[28px] min-w-[28px] items-center justify-center rounded-full border border-[var(--separator)] bg-[var(--bg-cell)] text-[var(--label)] hover:bg-[var(--fill-subtle)] disabled:opacity-35"
            >
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      <div
        ref={scrollerRef}
        className="flex min-w-0 snap-x snap-mandatory gap-4 overflow-x-auto overscroll-x-contain pb-2 pt-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {children}
      </div>
    </section>
  );
}

export interface ShelfCardProps {
  artwork: ReactNode;
  title: string;
  subtitle: string;
  cardAriaLabel: string;
  playAriaLabel?: string;
  isCurrent?: boolean;
  isPlaying?: boolean;
  isLoadingPlay?: boolean;
  onCardClick: () => void;
  onPlayClick?: () => void;
  onStartRadio?: () => void;
  onNotInterested?: () => void;
}

export function ShelfCard({
  artwork,
  title,
  subtitle,
  cardAriaLabel,
  playAriaLabel,
  isCurrent = false,
  isPlaying = false,
  isLoadingPlay = false,
  onCardClick,
  onPlayClick,
  onStartRadio,
  onNotInterested,
}: ShelfCardProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const hasMenu = Boolean(onStartRadio || onNotInterested);
  const longPressHandlers = useLongPress({
    enabled: hasMenu,
    onLongPress: () => setMenuOpen(true),
  });

  useEffect(() => {
    if (!menuOpen) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMenuOpen(false);
      }
    };
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target?.closest("[data-shelf-card-menu]")) {
        setMenuOpen(false);
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("pointerdown", handlePointerDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("pointerdown", handlePointerDown);
    };
  }, [menuOpen]);

  const playBadgeClass = `apple-press absolute bottom-2 right-2 z-10 hidden h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-white shadow-md min-[900px]:flex min-[900px]:h-10 min-[900px]:w-10 min-[900px]:min-h-[28px] min-[900px]:min-w-[28px] ${
    isCurrent || isLoadingPlay
      ? "opacity-100 min-[900px]:translate-y-0"
      : "opacity-100 min-[900px]:translate-y-1 min-[900px]:opacity-0 min-[900px]:group-hover:translate-y-0 min-[900px]:group-hover:opacity-100 min-[900px]:group-focus-within:translate-y-0 min-[900px]:group-focus-within:opacity-100"
  }`;

  const playIcon = isLoadingPlay ? (
    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
  ) : isCurrent && isPlaying ? (
    <Pause className="h-4 w-4 fill-current" aria-hidden="true" />
  ) : (
    <Play className="h-4 w-4 translate-x-[1px] fill-current" aria-hidden="true" />
  );

  return (
    <article
      {...longPressHandlers}
      className="apple-card-interactive group relative flex w-[156px] shrink-0 snap-start flex-col rounded-2xl border border-[var(--separator)] bg-[var(--bg-cell)] p-3 sm:w-[172px] min-[900px]:w-[184px]"
    >
      {hasMenu ? (
        <div className="absolute right-5 top-5 z-20" data-shelf-card-menu>
          <button
            type="button"
            aria-label={`Tùy chọn cho ${title}`}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={(event) => {
              event.stopPropagation();
              setMenuOpen((prev) => !prev);
            }}
            className="apple-press flex h-9 w-9 min-h-[36px] min-w-[36px] cursor-pointer items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-sm transition-opacity hover:bg-black/75 min-[900px]:opacity-0 min-[900px]:group-hover:opacity-100 min-[900px]:group-focus-within:opacity-100 max-[899px]:h-11 max-[899px]:w-11 max-[899px]:min-h-[44px] max-[899px]:min-w-[44px]"
            style={menuOpen ? { opacity: 1 } : undefined}
          >
            <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
          </button>
          {menuOpen ? (
            <div
              role="menu"
              className="apple-glass absolute right-0 top-full z-30 mt-1 min-w-[196px] overflow-hidden rounded-xl border border-[var(--separator)] p-1 shadow-lg"
            >
              {onStartRadio ? (
                <button
                  type="button"
                  role="menuitem"
                  onClick={(event) => {
                    event.stopPropagation();
                    setMenuOpen(false);
                    onStartRadio();
                  }}
                  className="flex min-h-[44px] w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 text-left text-[13px] font-medium text-[var(--label)] hover:bg-[var(--fill-subtle)] min-[900px]:min-h-[34px]"
                >
                  <Radio className="h-4 w-4 shrink-0 text-[var(--label-2)]" aria-hidden="true" />
                  <span>Tạo Radio từ bài này</span>
                </button>
              ) : null}
              {onNotInterested ? (
                <button
                  type="button"
                  role="menuitem"
                  onClick={(event) => {
                    event.stopPropagation();
                    setMenuOpen(false);
                    onNotInterested();
                  }}
                  className="flex min-h-[44px] w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 text-left text-[13px] font-medium text-[var(--label)] hover:bg-[var(--fill-subtle)] min-[900px]:min-h-[34px]"
                >
                  <ThumbsDown className="h-4 w-4 shrink-0 text-[var(--label-2)]" aria-hidden="true" />
                  <span>Đề xuất ít hơn</span>
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="relative aspect-square w-full overflow-hidden rounded-xl bg-[var(--fill-subtle)]">
        {artwork}

        {onPlayClick && playAriaLabel ? (
          <button
            type="button"
            onClick={onPlayClick}
            disabled={isLoadingPlay}
            aria-label={playAriaLabel}
            className={playBadgeClass}
            style={{ backgroundColor: "var(--accent-fill)" }}
          >
            {playIcon}
          </button>
        ) : (
          <span
            aria-hidden="true"
            className={`pointer-events-none ${playBadgeClass}`}
            style={{ backgroundColor: "var(--accent-fill)" }}
          >
            {playIcon}
          </span>
        )}
      </div>

      <button
        type="button"
        onClick={onCardClick}
        aria-label={cardAriaLabel}
        className="mt-2.5 flex min-w-0 flex-1 flex-col text-left focus-visible:outline-none after:absolute after:inset-0 after:rounded-2xl after:content-[''] focus-visible:after:outline focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-[var(--accent)]"
      >
        <span className="flex w-full items-center gap-1.5">
          {isCurrent ? <PlayingEqualizer isPlaying={isPlaying} className="shrink-0" /> : null}
          <span
            className="min-w-0 flex-1 truncate text-[14px] font-semibold"
            style={{ color: isCurrent ? "var(--accent-text)" : "var(--label)" }}
          >
            {title}
          </span>
        </span>
        <span className="mt-0.5 w-full truncate text-[12px] text-[var(--label-2)]">{subtitle}</span>
      </button>
    </article>
  );
}

export function ShelfSkeletonRow({ count = 6 }: { count?: number }) {
  const keys = SKELETON_CARD_KEYS.slice(0, Math.min(SKELETON_CARD_KEYS.length, Math.max(1, count)));
  return (
    <div className="flex gap-4 overflow-hidden pb-2 pt-1">
      {keys.map((key) => (
        <div
          key={key}
          className="flex w-[156px] shrink-0 flex-col rounded-2xl border border-[var(--separator)] bg-[var(--bg-cell)] p-3 sm:w-[172px] min-[900px]:w-[184px]"
        >
          <div className="aspect-square w-full rounded-xl bg-[var(--fill-subtle)] animate-pulse motion-reduce:animate-none" />
          <div className="mt-2.5 h-4 w-3/4 rounded bg-[var(--fill-subtle)] animate-pulse motion-reduce:animate-none" />
          <div className="mt-1.5 h-3 w-1/2 rounded bg-[var(--fill-subtle)] animate-pulse motion-reduce:animate-none" />
        </div>
      ))}
    </div>
  );
}
