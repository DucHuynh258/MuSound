"use client";

import { useEffect, useState } from "react";
import { deriveTrackAmbientColor, resolveTrackAmbientColor } from "../lib/artworkColor";
import type { PlayableTrack } from "../lib/localLibrary";

/**
 * Resolves a gentle ambient color CSS value (`tint` or `glow`) for the active track,
 * starting immediately with a deterministic fallback and upgrading when artwork sampling succeeds.
 */
export function useTrackAmbientTint(
  track: PlayableTrack | null,
  variant: "tint" | "glow" = "tint"
): string | null {
  const [ambientColor, setAmbientColor] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!track) {
      setAmbientColor(null);
      return;
    }

    const immediate = deriveTrackAmbientColor(track);
    setAmbientColor(immediate ? immediate[variant] : null);

    void resolveTrackAmbientColor(track).then((palette) => {
      if (!cancelled && palette) {
        setAmbientColor(palette[variant]);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [track, variant]);

  return ambientColor;
}
