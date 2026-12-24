"use client";

interface MobileAccountButtonProps {
  initial: string;
  onClick: () => void;
}

export function MobileAccountButton({ initial, onClick }: MobileAccountButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="Mở tài khoản"
      className="apple-press flex h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 cursor-pointer items-center justify-center rounded-full border border-[var(--separator)] bg-[var(--bg-cell)] text-[14px] font-semibold text-[var(--label)] hover:bg-[var(--fill-subtle)] min-[900px]:hidden"
    >
      {initial}
    </button>
  );
}
