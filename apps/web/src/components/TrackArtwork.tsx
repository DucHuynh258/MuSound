"use client";

import { Disc3 } from "lucide-react";
import { useMemo, useState } from "react";
import {
  type ArtworkQuality,
  getArtworkCandidates,
  isYouTubePlaceholderDimensions,
} from "../lib/artworkUrl";
import type { PlayableTrack } from "../lib/localLibrary";

interface TrackArtworkProps {
  track: PlayableTrack | null;
  isPlaying?: boolean;
  sizeClass?: string;
  iconSizeClass?: string;
  roundedClass?: string;
  quality?: ArtworkQuality;
  priority?: boolean;
}

const MAX_CACHED_ARTWORK_KEYS = 200;
const resolvedCandidateIndexCache = new Map<string, number>();

function getCachedCandidateIndex(key: string): number {
  return resolvedCandidateIndexCache.get(key) ?? 0;
}

function setCachedCandidateIndex(key: string, index: number) {
  if (resolvedCandidateIndexCache.has(key)) {
    resolvedCandidateIndexCache.delete(key);
  } else if (resolvedCandidateIndexCache.size >= MAX_CACHED_ARTWORK_KEYS) {
    const oldestKey = resolvedCandidateIndexCache.keys().next().value;
    if (oldestKey !== undefined) {
      resolvedCandidateIndexCache.delete(oldestKey);
    }
  }
  resolvedCandidateIndexCache.set(key, index);
}

export function TrackArtwork({
  track,
  isPlaying = false,
  sizeClass = "h-10 w-10",
  iconSizeClass = "h-5 w-5",
  roundedClass = "rounded-lg",
  quality = "standard",
  priority = false,
}: TrackArtworkProps) {
  const thumbnailUrl = track?.thumbnailUrl ?? null;
  const candidates = useMemo(
    () => getArtworkCandidates(thumbnailUrl, { quality }),
    [thumbnailUrl, quality]
  );

  const sourceKey = `${thumbnailUrl ?? ""}|${quality}`;
  const [attempt, setAttempt] = useState<{ key: string; index: number }>(() => ({
    key: sourceKey,
    index: getCachedCandidateIndex(sourceKey),
  }));

  const activeIndex =
    attempt.key === sourceKey ? attempt.index : getCachedCandidateIndex(sourceKey);
  const activeSrc = candidates[activeIndex] ?? null;

  const advanceCandidate = (failedIndex: number) => {
    const nextIndex = failedIndex + 1;
    if (
      nextIndex < candidates.length &&
      nextIndex > getCachedCandidateIndex(sourceKey)
    ) {
      setCachedCandidateIndex(sourceKey, nextIndex);
    }
    setAttempt((prev) => {
      const currentIndex =
        prev.key === sourceKey ? prev.index : getCachedCandidateIndex(sourceKey);
      if (currentIndex >= nextIndex) {
        return prev.key === sourceKey
          ? prev
          : { key: sourceKey, index: currentIndex };
      }
      return {
        key: sourceKey,
        index: nextIndex,
      };
    });
  };

  if (activeSrc && track) {
    return (
      <div
        className={`relative shrink-0 overflow-hidden bg-[var(--fill-subtle)] ${sizeClass} ${roundedClass}`}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={activeSrc}
          alt={`Ảnh bìa ${track.title}`}
          className="h-full w-full object-cover"
          loading={priority ? "eager" : "lazy"}
          decoding="async"
          fetchPriority={priority ? "high" : undefined}
          onError={() => advanceCandidate(activeIndex)}
          onLoad={(event) => {
            if (
              activeIndex < candidates.length - 1 &&
              isYouTubePlaceholderDimensions(
                event.currentTarget.naturalWidth,
                event.currentTarget.naturalHeight
              )
            ) {
              advanceCandidate(activeIndex);
            }
          }}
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
