"use client";

import { useEffect, useRef, useState } from "react";
import { useTrackAmbientTint } from "../hooks/useTrackAmbientTint";
import {
  type ArtworkHaloFrame,
  computeArtworkHaloFrame,
  computeMusicLightEnergy,
  createEnergySmoother,
} from "../lib/audioReactivity";
import type { PlayableTrack } from "../lib/localLibrary";
import { usePlayerStore } from "../store/playerStore";

interface ArtworkHaloProps {
  track: PlayableTrack | null;
  active?: boolean;
}

const PAUSED_HALO_FRAME: ArtworkHaloFrame = computeArtworkHaloFrame(0, false);

function applyHaloFrame(el: HTMLDivElement | null, frame: ArtworkHaloFrame): void {
  if (!el) {
    return;
  }
  el.style.opacity = String(frame.opacity);
  el.style.transform = `scale(${frame.scale})`;
}

function shouldDisableReactiveHalo(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return (
    window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
    window.matchMedia("(prefers-reduced-transparency: reduce)").matches
  );
}

/**
 * Localized, soft glow blooming directly behind the hero album cover.
 * Uses the real artwork `<img>` (zero canvas CORS issues) with a smooth 650ms track crossfade
 * and breathes gently with the track's energy curve, completely decoupled from `<audio>`.
 */
export function ArtworkHalo({ track, active = true }: ArtworkHaloProps) {
  const ambientTint = useTrackAmbientTint(track, "glow");
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  const haloRef = useRef<HTMLDivElement | null>(null);
  const smootherRef = useRef(createEnergySmoother());
  const energyRef = useRef(0);
  const elapsedRef = useRef(0);
  const prevArtworkRef = useRef<string | null>(null);

  const artworkUrl = track?.thumbnailUrl ?? null;
  const resolvedArtworkUrl =
    artworkUrl && failedSrc !== artworkUrl ? artworkUrl : null;
  const [exitingArtworkUrl, setExitingArtworkUrl] = useState<string | null>(null);
  const [exitingVisible, setExitingVisible] = useState(false);

  const trackId = track?.id ?? "idle";
  const trackDurationSec = track?.durationSec ?? 0;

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

  useEffect(() => {
    const el = haloRef.current;
    const smoother = smootherRef.current;
    const effectivePlaying = active && isPlaying;

    if (!active || shouldDisableReactiveHalo()) {
      energyRef.current = 0;
      smoother.reset();
      applyHaloFrame(el, PAUSED_HALO_FRAME);
      return;
    }

    let rafId = 0;
    let lastTimestamp = 0;
    let disposed = false;

    const tick = (timestamp: number) => {
      if (disposed || document.visibilityState === "hidden") {
        rafId = 0;
        return;
      }

      if (lastTimestamp === 0) {
        lastTimestamp = timestamp;
      }
      const dtSec = Math.min(0.05, Math.max(0.001, (timestamp - lastTimestamp) / 1000));
      lastTimestamp = timestamp;

      const state = usePlayerStore.getState();
      const shouldPulse =
        effectivePlaying && !state.isMuted && state.volume > 0.001;
      let nextEnergy: number;

      if (!shouldPulse) {
        nextEnergy = smoother.decay(dtSec);
      } else {
        elapsedRef.current += dtSec;
        const sample = computeMusicLightEnergy(
          trackId,
          state.currentTime,
          state.duration > 0 ? state.duration : trackDurationSec,
          elapsedRef.current
        );
        nextEnergy = smoother.step(sample, dtSec);
      }

      energyRef.current = nextEnergy;

      const pausedFrame = PAUSED_HALO_FRAME;
      if (!effectivePlaying) {
        const playingBase = computeArtworkHaloFrame(nextEnergy, true);
        const blend = Math.min(1, nextEnergy / 0.35);
        applyHaloFrame(haloRef.current, {
          opacity: pausedFrame.opacity + (playingBase.opacity - pausedFrame.opacity) * blend,
          scale: pausedFrame.scale + (playingBase.scale - pausedFrame.scale) * blend,
        });
      } else {
        applyHaloFrame(
          haloRef.current,
          computeArtworkHaloFrame(nextEnergy, true)
        );
      }

      if (effectivePlaying || nextEnergy > 0.002) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        applyHaloFrame(haloRef.current, PAUSED_HALO_FRAME);
        rafId = 0;
      }
    };

    const startLoop = () => {
      if (disposed || rafId !== 0 || document.visibilityState === "hidden") {
        return;
      }
      lastTimestamp = 0;
      rafId = window.requestAnimationFrame(tick);
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        if (rafId !== 0) {
          window.cancelAnimationFrame(rafId);
          rafId = 0;
        }
      } else if (effectivePlaying || energyRef.current > 0.002) {
        startLoop();
      }
    };

    if (effectivePlaying || energyRef.current > 0.002) {
      startLoop();
    } else {
      applyHaloFrame(el, PAUSED_HALO_FRAME);
    }

    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [active, isPlaying, trackId, trackDurationSec]);

  const fallbackColor = ambientTint ?? "rgba(255, 255, 255, 0.2)";

  return (
    <div
      ref={haloRef}
      aria-hidden="true"
      className="np-halo-layer pointer-events-none absolute -inset-6 z-0 rounded-[2.5rem] transform-gpu will-change-[transform,opacity] min-[900px]:-inset-8"
      style={{
        opacity: PAUSED_HALO_FRAME.opacity,
        transform: `scale(${PAUSED_HALO_FRAME.scale})`,
      }}
    >
      {resolvedArtworkUrl ? (
        <img
          key={resolvedArtworkUrl}
          src={resolvedArtworkUrl}
          alt=""
          aria-hidden="true"
          referrerPolicy="no-referrer"
          onError={() => setFailedSrc(resolvedArtworkUrl)}
          className="h-full w-full rounded-[2.5rem] object-cover blur-3xl saturate-[1.9]"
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
        <img
          key={`exit-${exitingArtworkUrl}`}
          src={exitingArtworkUrl}
          alt=""
          aria-hidden="true"
          referrerPolicy="no-referrer"
          className="pointer-events-none absolute inset-0 h-full w-full rounded-[2.5rem] object-cover blur-3xl saturate-[1.9] transition-opacity duration-[650ms] ease-[var(--ease-apple)]"
          style={{ opacity: exitingVisible ? 1 : 0 }}
        />
      ) : null}
    </div>
  );
}
