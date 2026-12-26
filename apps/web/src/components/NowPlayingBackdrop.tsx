"use client";

import { useEffect, useRef, useState } from "react";
import { useTrackAmbientTint } from "../hooks/useTrackAmbientTint";
import { computeBackdropLightFrame } from "../lib/audioReactivity";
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
  onImageError?: (url: string) => void;
}

function BackdropArtworkScene({
  artworkUrl,
  ambientTint,
  onImageError,
}: BackdropArtworkSceneProps) {
  return (
    <div className="np-backdrop-layer absolute inset-0 overflow-hidden">
      {artworkUrl ? (
        <div className="np-backdrop-layer absolute inset-0 overflow-hidden transform-gpu">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={artworkUrl}
            alt=""
            aria-hidden="true"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={onImageError ? () => onImageError(artworkUrl) : undefined}
            className="h-full w-full scale-125 object-cover blur-2xl saturate-[1.7] transform-gpu"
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
    </div>
  );
}

/**
 * Full-bleed ambient backdrop derived directly from track artwork.
 * Uses a single static blurred `<img>` layer (rasterized and cached once per track by the GPU,
 * zero canvas CORS issues on YouTube thumbnails) with a smooth 650ms track crossfade,
 * state-driven playing/paused/subdued luminance transitions, and a contrast-safe floor scrim.
 */
export function NowPlayingBackdrop({
  track,
  active = true,
  subdued = false,
}: NowPlayingBackdropProps) {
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
  const frame = computeBackdropLightFrame(effectivePlaying ? 0.55 : 0, {
    isPlaying: effectivePlaying,
    subdued,
  });

  return (
    <div
      aria-hidden="true"
      className="np-backdrop-reduced pointer-events-none absolute inset-0 overflow-hidden bg-[#141416] [contain:strict]"
    >
      {/* Static ambient artwork scene with smooth play/pause/subdued opacity transition */}
      <div
        className="np-backdrop-layer absolute inset-0 overflow-hidden transition-opacity duration-700 ease-[var(--ease-apple)] motion-reduce:transition-none"
        style={{ opacity: frame.orbOpacity }}
      >
        <BackdropArtworkScene
          key={resolvedArtworkUrl ?? "ambient"}
          artworkUrl={resolvedArtworkUrl}
          ambientTint={ambientTint}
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

      {/* State-driven ambient veil (playing/paused/subdued transitions only, zero idle GPU work) */}
      <div
        className="np-backdrop-layer absolute inset-0 transition-opacity duration-700 ease-[var(--ease-apple)] motion-reduce:transition-none"
        style={{
          opacity: frame.veilOpacity,
          backgroundImage:
            "linear-gradient(180deg, rgba(10, 10, 12, 0.42) 0%, rgba(10, 10, 12, 0.46) 52%, rgba(10, 10, 12, 0.48) 100%)",
        }}
      />
    </div>
  );
}
