"use client";

import { useEffect, useRef, useState } from "react";
import { isAppCurrentlyVisible, useAppVisibility } from "../hooks/useAppVisibility";
import { useTrackAmbientTint } from "../hooks/useTrackAmbientTint";
import {
  type BackdropLightFrame,
  computeBackdropLightFrame,
  computeMusicLightEnergy,
  createEnergySmoother,
} from "../lib/audioReactivity";
import type { PlayableTrack } from "../lib/localLibrary";
import { usePlayerStore } from "../store/playerStore";

interface NowPlayingBackdropProps {
  track: PlayableTrack | null;
  active?: boolean;
  subdued?: boolean;
}

interface BackdropArtworkSceneProps {
  artworkUrl: string | null;
  ambientTint: string | null;
  orbsPaused: boolean;
  onImageError?: (url: string) => void;
}

const REACTIVE_FRAME_INTERVAL_MS = 66;

const ORB_FEATHER_MASK = {
  maskImage: "radial-gradient(circle at center, black 28%, transparent 72%)",
  WebkitMaskImage: "radial-gradient(circle at center, black 28%, transparent 72%)",
} as const;

function BackdropArtworkScene({
  artworkUrl,
  ambientTint,
  orbsPaused,
  onImageError,
}: BackdropArtworkSceneProps) {
  const pausedClass = orbsPaused ? " np-liquid-orb-paused" : "";
  const orbTint = ambientTint ?? "rgba(255, 255, 255, 0.16)";

  return (
    <div className="np-backdrop-layer absolute inset-0 overflow-hidden">
      {/* Static base ambient canvas */}
      {artworkUrl ? (
        <div className="np-backdrop-layer absolute inset-0 overflow-hidden transform-gpu">
          <img
            src={artworkUrl}
            alt=""
            aria-hidden="true"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={onImageError ? () => onImageError(artworkUrl) : undefined}
            className="h-full w-full scale-125 object-cover blur-2xl saturate-150 transform-gpu"
          />
        </div>
      ) : ambientTint ? (
        <div
          className="np-backdrop-layer absolute inset-0"
          style={{
            backgroundImage: `radial-gradient(circle at 32% 28%, ${ambientTint}, transparent 68%), radial-gradient(circle at 74% 72%, ${ambientTint}, transparent 72%)`,
          }}
        />
      ) : null}

      {/* Liquid Flow Orbs (feathered radial mask avoids hard circle seams; scale-[1.35] crops out video letterbox bars) */}
      <div
        className={`np-liquid-orb-a${pausedClass} np-backdrop-layer absolute -left-[10%] -top-[12%] h-[52vmax] w-[52vmax] transform-gpu`}
        style={ORB_FEATHER_MASK}
      >
        {artworkUrl ? (
          <img
            src={artworkUrl}
            alt=""
            aria-hidden="true"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={onImageError ? () => onImageError(artworkUrl) : undefined}
            className="h-full w-full scale-[1.35] object-cover object-[30%_35%] blur-xl saturate-[1.85] transform-gpu"
          />
        ) : (
          <div
            className="h-full w-full rounded-full"
            style={{
              backgroundImage: `radial-gradient(circle at 42% 42%, ${orbTint}, transparent 68%)`,
            }}
          />
        )}
      </div>

      <div
        className={`np-liquid-orb-b${pausedClass} np-backdrop-layer absolute -bottom-[14%] -right-[10%] h-[54vmax] w-[54vmax] transform-gpu`}
        style={ORB_FEATHER_MASK}
      >
        {artworkUrl ? (
          <img
            src={artworkUrl}
            alt=""
            aria-hidden="true"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={onImageError ? () => onImageError(artworkUrl) : undefined}
            className="h-full w-full scale-[1.35] object-cover object-[70%_65%] blur-xl saturate-[1.85] transform-gpu"
          />
        ) : (
          <div
            className="h-full w-full rounded-full"
            style={{
              backgroundImage: `radial-gradient(circle at 58% 58%, ${orbTint}, transparent 68%)`,
            }}
          />
        )}
      </div>
    </div>
  );
}

function applyLightFrame(
  orbsEl: HTMLDivElement | null,
  veilEl: HTMLDivElement | null,
  frame: BackdropLightFrame
): void {
  if (orbsEl) {
    orbsEl.style.opacity = String(frame.orbOpacity);
  }
  if (veilEl) {
    veilEl.style.opacity = String(frame.veilOpacity);
  }
}

function shouldDisableReactiveLight(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return (
    window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
    window.matchMedia("(prefers-reduced-transparency: reduce)").matches
  );
}

/**
 * Full-bleed Apple Music Liquid Flow ambient backdrop derived directly from track artwork.
 * Uses opposing CSS-cropped blurred `<img>` orbs (zero canvas CORS issues on YouTube thumbnails)
 * with a smooth 650ms crossfade between tracks, expressive playing/paused contrast, subdued mode
 * for reading lyrics/queue, and a contrast-safe floor scrim guaranteeing >= 4.5:1 text contrast.
 */
export function NowPlayingBackdrop({
  track,
  active = true,
  subdued = false,
}: NowPlayingBackdropProps) {
  const ambientTint = useTrackAmbientTint(track, "glow");
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const isAppVisible = useAppVisibility();
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  const orbsContainerRef = useRef<HTMLDivElement | null>(null);
  const veilLayerRef = useRef<HTMLDivElement | null>(null);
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
  const orbsPaused = !active || !isPlaying || !isAppVisible;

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
    const orbsEl = orbsContainerRef.current;
    const veilEl = veilLayerRef.current;
    const smoother = smootherRef.current;
    const effectivePlaying = active && isPlaying && isAppVisible;
    const pausedTarget = computeBackdropLightFrame(0, {
      isPlaying: false,
      subdued,
    });
    const restingTarget = computeBackdropLightFrame(isPlaying ? 0.35 : 0, {
      isPlaying,
      subdued,
    });

    if (!active || shouldDisableReactiveLight()) {
      energyRef.current = 0;
      smoother.reset();
      applyLightFrame(orbsEl, veilEl, restingTarget);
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

      if (!effectivePlaying) {
        const playingFrame = computeBackdropLightFrame(nextEnergy, {
          isPlaying: true,
          subdued,
        });
        const blend = Math.min(1, nextEnergy / 0.35);
        applyLightFrame(orbsContainerRef.current, veilLayerRef.current, {
          veilOpacity:
            pausedTarget.veilOpacity +
            (playingFrame.veilOpacity - pausedTarget.veilOpacity) * blend,
          orbOpacity:
            pausedTarget.orbOpacity +
            (playingFrame.orbOpacity - pausedTarget.orbOpacity) * blend,
        });
      } else {
        applyLightFrame(
          orbsContainerRef.current,
          veilLayerRef.current,
          computeBackdropLightFrame(nextEnergy, { isPlaying: true, subdued })
        );
      }

      if (effectivePlaying || nextEnergy > 0.002) {
        scheduleNext();
      } else {
        applyLightFrame(
          orbsContainerRef.current,
          veilLayerRef.current,
          pausedTarget
        );
      }
    };

    if (effectivePlaying || energyRef.current > 0.002) {
      rafId = window.requestAnimationFrame(tick);
    } else {
      applyLightFrame(orbsEl, veilEl, pausedTarget);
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
  }, [active, isPlaying, isAppVisible, subdued, trackId, trackDurationSec]);

  const initialFrame = computeBackdropLightFrame(isPlaying ? 0.35 : 0, {
    isPlaying,
    subdued,
  });

  return (
    <div
      aria-hidden="true"
      className="np-backdrop-reduced pointer-events-none absolute inset-0 overflow-hidden bg-[#141416] [contain:strict]"
    >
      {/* Active Liquid Flow artwork scene (15fps rAF opacity smoothed by compositor transition) */}
      <div
        ref={orbsContainerRef}
        className="np-backdrop-layer absolute inset-0 overflow-hidden transition-[opacity] duration-[120ms] ease-linear motion-reduce:transition-none"
        style={{ opacity: initialFrame.orbOpacity }}
      >
        <BackdropArtworkScene
          key={resolvedArtworkUrl ?? "ambient"}
          artworkUrl={resolvedArtworkUrl}
          ambientTint={ambientTint}
          orbsPaused={orbsPaused}
          onImageError={setFailedSrc}
        />

        {exitingArtworkUrl ? (
          <div
            key={`exit-${exitingArtworkUrl}`}
            className="np-backdrop-layer pointer-events-none absolute inset-0 overflow-hidden transition-opacity duration-[650ms] ease-[var(--ease-apple)]"
            style={{ opacity: exitingVisible ? 1 : 0 }}
          >
            <BackdropArtworkScene
              artworkUrl={exitingArtworkUrl}
              ambientTint={ambientTint}
              orbsPaused
            />
          </div>
        ) : null}
      </div>

      {/* Static contrast-safe floor scrim (>= 4.5:1 even over pure-white album artwork) */}
      <div
        className="np-backdrop-layer absolute inset-0"
        style={{
          backgroundImage:
            "linear-gradient(180deg, rgba(10, 10, 12, 0.56) 0%, rgba(10, 10, 12, 0.60) 52%, rgba(10, 10, 12, 0.80) 100%)",
        }}
      />

      {/* Dynamic ambient veil (15fps rAF smoothed by compositor transition for playing/paused/subdued states) */}
      <div
        ref={veilLayerRef}
        className="np-backdrop-layer absolute inset-0 transition-[opacity] duration-[120ms] ease-linear motion-reduce:transition-none"
        style={{
          opacity: initialFrame.veilOpacity,
          backgroundImage:
            "linear-gradient(180deg, rgba(10, 10, 12, 0.42) 0%, rgba(10, 10, 12, 0.46) 52%, rgba(10, 10, 12, 0.48) 100%)",
        }}
      />
    </div>
  );
}
