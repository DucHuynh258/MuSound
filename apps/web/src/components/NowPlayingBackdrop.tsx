"use client";

import { useState } from "react";
import { useTrackAmbientTint } from "../hooks/useTrackAmbientTint";
import type { PlayableTrack } from "../lib/localLibrary";

interface NowPlayingBackdropProps {
  track: PlayableTrack | null;
}

/**
 * Full-bleed dark ambient backdrop derived from the current track artwork.
 * Uses CSS-blurred `<img>` directly (never `<canvas>`) so YouTube thumbnails never hit CORS issues,
 * layered beneath a high-contrast dark gradient scrim (>= 4.5:1 for white text even on white art).
 */
export function NowPlayingBackdrop({ track }: NowPlayingBackdropProps) {
  const ambientTint = useTrackAmbientTint(track, "glow");
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  const artworkUrl = track?.thumbnailUrl ?? null;
  const hasArtwork = Boolean(artworkUrl && failedSrc !== artworkUrl);

  return (
    <div
      aria-hidden="true"
      className="np-backdrop-reduced pointer-events-none absolute inset-0 overflow-hidden bg-[#141416]"
    >
      {hasArtwork && artworkUrl ? (
        <div className="np-backdrop-layer absolute inset-0 overflow-hidden">
          <img
            key={artworkUrl}
            src={artworkUrl}
            alt=""
            aria-hidden="true"
            onError={() => setFailedSrc(artworkUrl)}
            className="h-full w-full scale-125 object-cover blur-3xl saturate-150 transition-opacity duration-500 motion-reduce:transition-none"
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

      {/* Layered dark scrim guaranteeing crisp contrast even over pure-white album artwork */}
      <div
        className="np-backdrop-layer absolute inset-0"
        style={{
          backgroundImage:
            "linear-gradient(180deg, rgba(10, 10, 12, 0.68) 0%, rgba(10, 10, 12, 0.78) 52%, rgba(10, 10, 12, 0.90) 100%), radial-gradient(ellipse at 50% 42%, rgba(10, 10, 12, 0.12) 0%, rgba(10, 10, 12, 0.44) 100%)",
        }}
      />
    </div>
  );
}
