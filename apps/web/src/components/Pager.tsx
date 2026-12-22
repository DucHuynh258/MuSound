"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";

interface PagerProps {
  page: number;
  totalPages: number;
  onPageChange: (page: number) => void;
  ariaLabel: string;
  disabled?: boolean;
}

export function Pager({
  page,
  totalPages,
  onPageChange,
  ariaLabel,
  disabled = false,
}: PagerProps) {
  if (totalPages <= 1) {
    return null;
  }

  const canPrev = !disabled && page > 1;
  const canNext = !disabled && page < totalPages;

  return (
    <nav
      aria-label={ariaLabel}
      className="mt-4 flex items-center justify-center gap-3 pt-2"
    >
      <button
        type="button"
        disabled={!canPrev}
        onClick={() => onPageChange(page - 1)}
        aria-label="Trang trước"
        className="apple-press flex h-11 w-11 min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-full bg-[var(--fill-subtle)] text-[var(--label)] transition-colors hover:bg-[var(--separator)] disabled:cursor-not-allowed disabled:opacity-35"
      >
        <ChevronLeft className="h-4 w-4" aria-hidden="true" />
      </button>

      <span
        aria-live="polite"
        className="min-w-[56px] text-center text-[13px] font-medium tabular-nums text-[var(--label-2)]"
      >
        <span aria-hidden="true">
          {page} / {totalPages}
        </span>
        <span className="sr-only">
          Trang {page} trên {totalPages}
        </span>
      </span>

      <button
        type="button"
        disabled={!canNext}
        onClick={() => onPageChange(page + 1)}
        aria-label="Trang sau"
        className="apple-press flex h-11 w-11 min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-full bg-[var(--fill-subtle)] text-[var(--label)] transition-colors hover:bg-[var(--separator)] disabled:cursor-not-allowed disabled:opacity-35"
      >
        <ChevronRight className="h-4 w-4" aria-hidden="true" />
      </button>
    </nav>
  );
}
