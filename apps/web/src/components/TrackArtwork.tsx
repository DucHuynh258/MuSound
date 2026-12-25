"use client";

import { Disc3 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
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
const AUTO_RETRY_DELAYS_MS = [1500, 4000] as const;
const resolvedCandidateIndexCache = new Map<string, number>();
const artworkResolvedListeners = new Map<string, Set<(resolvedIndex: number) => void>>();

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

function subscribeArtworkResolved(
  key: string,
  listener: (resolvedIndex: number) => void
): () => void {
  let set = artworkResolvedListeners.get(key);
  if (!set) {
    set = new Set();
    artworkResolvedListeners.set(key, set);
  }
  set.add(listener);
  return () => {
    const current = artworkResolvedListeners.get(key);
    if (!current) {
      return;
    }
    current.delete(listener);
    if (current.size === 0) {
      artworkResolvedListeners.delete(key);
    }
  };
}

function notifyArtworkResolved(key: string, resolvedIndex: number) {
  const set = artworkResolvedListeners.get(key);
  if (!set) {
    return;
  }
  for (const listener of set) {
    listener(resolvedIndex);
  }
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
  const [attempt, setAttempt] = useState<{
    key: string;
    index: number;
    retryCount: number;
  }>(() => ({
    key: sourceKey,
    index: getCachedCandidateIndex(sourceKey),
    retryCount: 0,
  }));

  const activeIndex =
    attempt.key === sourceKey ? attempt.index : getCachedCandidateIndex(sourceKey);
  const retryCount = attempt.key === sourceKey ? attempt.retryCount : 0;
  const activeSrc = candidates[activeIndex] ?? null;
  const isExhausted = candidates.length > 0 && activeIndex >= candidates.length;

  useEffect(() => {
    if (!sourceKey || candidates.length === 0) {
      return;
    }
    return subscribeArtworkResolved(sourceKey, (resolvedIndex) => {
      if (resolvedIndex < 0 || resolvedIndex >= candidates.length) {
        return;
      }
      setAttempt((prev) => {
        const currentIndex =
          prev.key === sourceKey ? prev.index : getCachedCandidateIndex(sourceKey);
        const currentRetry = prev.key === sourceKey ? prev.retryCount : 0;
        if (currentIndex < candidates.length) {
          return prev;
        }
        return {
          key: sourceKey,
          index: resolvedIndex,
          retryCount: currentRetry + 1,
        };
      });
    });
  }, [sourceKey, candidates.length]);

  useEffect(() => {
    if (!isExhausted) {
      return;
    }

    const triggerRetry = () => {
      setAttempt((prev) => {
        const currentIndex =
          prev.key === sourceKey ? prev.index : getCachedCandidateIndex(sourceKey);
        const currentRetry = prev.key === sourceKey ? prev.retryCount : 0;
        if (currentIndex < candidates.length) {
          return prev;
        }
        return {
          key: sourceKey,
          index: Math.min(
            getCachedCandidateIndex(sourceKey),
            Math.max(0, candidates.length - 1)
          ),
          retryCount: currentRetry + 1,
        };
      });
    };

    const delay = AUTO_RETRY_DELAYS_MS[retryCount];
    const timer =
      delay !== undefined ? window.setTimeout(triggerRetry, delay) : null;

    window.addEventListener("online", triggerRetry);
    return () => {
      if (timer !== null) {
        window.clearTimeout(timer);
      }
      window.removeEventListener("online", triggerRetry);
    };
  }, [isExhausted, retryCount, sourceKey, candidates.length]);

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
      const currentRetry = prev.key === sourceKey ? prev.retryCount : 0;
      if (currentIndex >= nextIndex) {
        return prev.key === sourceKey
          ? prev
          : { key: sourceKey, index: currentIndex, retryCount: currentRetry };
      }
      return {
        key: sourceKey,
        index: nextIndex,
        retryCount: currentRetry,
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
          key={`${sourceKey}|${activeIndex}|${retryCount}`}
          src={activeSrc}
          alt={`Ảnh bìa ${track.title}`}
          className="h-full w-full object-cover"
          loading={priority ? "eager" : "lazy"}
          decoding="async"
          fetchPriority={priority ? "high" : undefined}
          referrerPolicy="no-referrer"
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
              return;
            }
            setCachedCandidateIndex(sourceKey, activeIndex);
            notifyArtworkResolved(sourceKey, activeIndex);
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
