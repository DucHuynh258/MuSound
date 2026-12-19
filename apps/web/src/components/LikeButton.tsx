"use client";

import { Heart } from "lucide-react";
import { type PlayableTrack, isLocalTrack } from "../lib/localLibrary";
import { useLibraryStore } from "../store/libraryStore";

interface LikeButtonProps {
  track: PlayableTrack | null;
  variant?: "row" | "desktop-bar" | "mobile-sheet";
  className?: string;
}

const VARIANT_CLASSES: Record<NonNullable<LikeButtonProps["variant"]>, string> = {
  row: "flex h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg transition-colors hover:bg-[var(--fill-subtle)] disabled:cursor-not-allowed disabled:opacity-40 min-[900px]:h-8 min-[900px]:w-8 min-[900px]:min-h-[28px] min-[900px]:min-w-[28px]",
  "desktop-bar":
    "flex h-8 w-8 min-h-[28px] min-w-[28px] shrink-0 items-center justify-center rounded-full transition-colors hover:bg-[var(--fill-subtle)] disabled:cursor-not-allowed disabled:opacity-40",
  "mobile-sheet":
    "flex h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-full transition-colors hover:bg-[var(--fill-subtle)] disabled:cursor-not-allowed disabled:opacity-40",
};

export function LikeButton({ track, variant = "row", className = "" }: LikeButtonProps) {
  const likedIds = useLibraryStore((state) => state.likedIds);
  const pendingLikeIds = useLibraryStore((state) => state.pendingLikeIds);
  const toggleLike = useLibraryStore((state) => state.toggleLike);

  if (isLocalTrack(track)) {
    return null;
  }

  const isLiked = track ? likedIds.has(track.id) : false;
  const isPending = track ? pendingLikeIds.has(track.id) : false;

  const label = track
    ? isLiked
      ? `Bỏ yêu thích ${track.title}`
      : `Yêu thích ${track.title}`
    : "Yêu thích bài hát";

  const iconSize = variant === "mobile-sheet" ? "h-5 w-5" : "h-4 w-4";

  return (
    <button
      type="button"
      disabled={!track || isPending}
      onClick={() => {
        if (track) {
          void toggleLike(track);
        }
      }}
      aria-label={label}
      aria-pressed={isLiked}
      title={isLiked ? "Bỏ yêu thích" : "Yêu thích"}
      className={`${VARIANT_CLASSES[variant]} ${className}`.trim()}
      style={{
        color: isLiked ? "var(--accent-text)" : "var(--label-2)",
      }}
    >
      <Heart
        className={`${iconSize} ${isLiked ? "fill-current" : ""}`}
        aria-hidden="true"
      />
    </button>
  );
}
