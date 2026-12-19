"use client";

import { Disc3 } from "lucide-react";
import type { PlayableTrack } from "../lib/localLibrary";

interface TrackArtworkProps {
  track: PlayableTrack | null;
  isPlaying?: boolean;
  sizeClass?: string;
  iconSizeClass?: string;
  roundedClass?: string;
}

export function TrackArtwork({
  track,
  isPlaying = false,
  sizeClass = "h-10 w-10",
  iconSizeClass = "h-5 w-5",
  roundedClass = "rounded-lg",
}: TrackArtworkProps) {
  if (track?.thumbnailUrl) {
    return (
      <div
        className={`relative shrink-0 overflow-hidden bg-[var(--fill-subtle)] ${sizeClass} ${roundedClass}`}
      >
        <img
          src={track.thumbnailUrl}
          alt={`Ảnh bìa ${track.title}`}
          className="h-full w-full object-cover"
          loading="lazy"
        />
      </div>
    );
  }

  return (
    <div
      className={`flex shrink-0 items-center justify-center bg-[var(--fill-subtle)] ${sizeClass} ${roundedClass}`}
    >
      <Disc3
        className={`${iconSizeClass} ${
          isPlaying ? "animate-spin text-[var(--accent-text)]" : "text-[var(--label-2)]"
        }`}
        aria-hidden="true"
      />
    </div>
  );
}
