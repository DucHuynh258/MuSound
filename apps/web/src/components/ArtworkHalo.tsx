"use client";

import { useEffect, useRef, useState } from "react";
import { useTrackAmbientTint } from "../hooks/useTrackAmbientTint";
import { computeArtworkHaloFrame } from "../lib/audioReactivity";
import type { PlayableTrack } from "../lib/localLibrary";
import { usePlayerStore } from "../store/playerStore";

interface ArtworkHaloProps {
  track: PlayableTrack | null;
  active?: boolean;
}

/**
 * Localized, soft glow blooming directly behind the hero album cover.
 * Uses the real artwork `<img>` (rasterized once per track, zero canvas CORS issues)
 * with a smooth 650ms track crossfade and state-driven play/pause transitions.
 */
export function ArtworkHalo({ track, active = true }: ArtworkHaloProps) {
  const ambientTint = useTrackAmbientTint(track, "glow");
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const prevArtworkRef = useRef<string | null>(null);

  const artworkUrl = track?.thumbnailUrl ?? null;
  const resolvedArtworkUrl =
    artworkUrl && failedSrc !== artworkUrl ? artworkUrl : null;
  const [exitingArtworkUrl, setExitingArtworkUrl] = useState<string | null>(null);
  const [exitingVisible, setExitingVisible] = useState(false);

  useEffect(() => {
    const previous = prevArtworkRef.current;
    prevArtworkRef.current = resolvedArtworkUrl;
    if (!previous || previous === resolvedArtworkUrl) {
      return;
    }

    setExitingArtworkUrl(previous);
    setExitingVisible(true);

    let raf2 = 0;
    const raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        setExitingVisible(false);
      });
    });
    const timer = window.setTimeout(() => {
      setExitingArtworkUrl(null);
    }, 680);

    return () => {
      window.cancelAnimationFrame(raf1);
      if (raf2) {
        window.cancelAnimationFrame(raf2);
      }
      window.clearTimeout(timer);
    };
  }, [resolvedArtworkUrl]);

  const effectivePlaying = active && isPlaying;
  const frame = computeArtworkHaloFrame(effectivePlaying ? 0.55 : 0, effectivePlaying);
  const fallbackColor = ambientTint ?? "rgba(255, 255, 255, 0.2)";

  return (
    <div
      aria-hidden="true"
      className="np-halo-layer pointer-events-none absolute -inset-6 z-0 rounded-[2.5rem] transform-gpu transition-[transform,opacity] duration-500 ease-[var(--ease-apple)] motion-reduce:transition-none min-[900px]:-inset-8"
      style={{
        opacity: frame.opacity,
        transform: `scale(${frame.scale})`,
      }}
    >
      {resolvedArtworkUrl ? (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img
          key={resolvedArtworkUrl}
          src={resolvedArtworkUrl}
          alt=""
          aria-hidden="true"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailedSrc(resolvedArtworkUrl)}
          className="h-full w-full rounded-[2.5rem] object-cover blur-2xl saturate-[1.8]"
        />
      ) : (
        <div
          className="h-full w-full rounded-[2.5rem] blur-2xl"
          style={{
            backgroundImage: `radial-gradient(circle at 50% 50%, ${fallbackColor}, transparent 72%)`,
          }}
        />
      )}

      {exitingArtworkUrl ? (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img
          key={`exit-${exitingArtworkUrl}`}
          src={exitingArtworkUrl}
          alt=""
          aria-hidden="true"
          decoding="async"
          referrerPolicy="no-referrer"
          className="pointer-events-none absolute inset-0 h-full w-full rounded-[2.5rem] object-cover blur-2xl saturate-[1.8] transition-opacity duration-[650ms] ease-[var(--ease-apple)]"
          style={{ opacity: exitingVisible ? 1 : 0 }}
        />
      ) : null}
    </div>
  );
}
