"use client";

import { useEffect, useRef, useState } from "react";
import { isAppCurrentlyVisible, useAppVisibility } from "../hooks/useAppVisibility";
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
const REACTIVE_FRAME_INTERVAL_MS = 66;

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
  const isAppVisible = useAppVisibility();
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
    const effectivePlaying = active && isPlaying && isAppVisible;

    if (!active || shouldDisableReactiveHalo()) {
      energyRef.current = 0;
      smoother.reset();
      applyHaloFrame(el, PAUSED_HALO_FRAME);
      return;
    }

    if (!isAppVisible) {
      return;
    }

    let rafId = 0;
    let timerId = 0;
    let lastFrameTimestamp = 0;
    let disposed = false;

    const scheduleNext = () => {
      if (disposed || !isAppCurrentlyVisible()) {
        return;
      }
      timerId = window.setTimeout(() => {
        timerId = 0;
        if (!disposed && isAppCurrentlyVisible()) {
          rafId = window.requestAnimationFrame(tick);
        }
      }, REACTIVE_FRAME_INTERVAL_MS);
    };

    const tick = (timestamp: number) => {
      rafId = 0;
      if (disposed || !isAppCurrentlyVisible()) {
        return;
      }

      const dtSec =
        lastFrameTimestamp === 0
          ? 0.016
          : Math.min(0.1, Math.max(0.001, (timestamp - lastFrameTimestamp) / 1000));
      lastFrameTimestamp = timestamp;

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
        scheduleNext();
      } else {
        applyHaloFrame(haloRef.current, PAUSED_HALO_FRAME);
      }
    };

    if (effectivePlaying || energyRef.current > 0.002) {
      rafId = window.requestAnimationFrame(tick);
    } else {
      applyHaloFrame(el, PAUSED_HALO_FRAME);
    }

    return () => {
      disposed = true;
      if (timerId !== 0) {
        window.clearTimeout(timerId);
      }
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [active, isPlaying, isAppVisible, trackId, trackDurationSec]);

  const fallbackColor = ambientTint ?? "rgba(255, 255, 255, 0.2)";
  const isActivelyPulsing = active && isPlaying && isAppVisible;

  return (
    <div
      ref={haloRef}
      aria-hidden="true"
      className={`np-halo-layer pointer-events-none absolute -inset-6 z-0 rounded-[2.5rem] transform-gpu transition-[transform,opacity] duration-[120ms] ease-linear motion-reduce:transition-none min-[900px]:-inset-8 ${
        isActivelyPulsing ? "will-change-[transform,opacity]" : ""
      }`}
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
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailedSrc(resolvedArtworkUrl)}
          className="h-full w-full rounded-[2.5rem] object-cover blur-2xl saturate-[1.9]"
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
          decoding="async"
          referrerPolicy="no-referrer"
          className="pointer-events-none absolute inset-0 h-full w-full rounded-[2.5rem] object-cover blur-2xl saturate-[1.9] transition-opacity duration-[650ms] ease-[var(--ease-apple)]"
          style={{ opacity: exitingVisible ? 1 : 0 }}
        />
      ) : null}
    </div>
  );
}
