import type { PlayableTrack } from "./localLibrary";

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export interface AmbientColorPalette extends RgbColor {
  tint: string;
  glow: string;
}

export type SampleArtworkFn = (imageUrl: string) => Promise<RgbColor | null>;

function toPalette({ r, g, b }: RgbColor): AmbientColorPalette {
  const safeR = Math.min(255, Math.max(0, Math.round(r)));
  const safeG = Math.min(255, Math.max(0, Math.round(g)));
  const safeB = Math.min(255, Math.max(0, Math.round(b)));
  return {
    r: safeR,
    g: safeG,
    b: safeB,
    tint: `rgba(${safeR}, ${safeG}, ${safeB}, 0.1)`,
    glow: `rgba(${safeR}, ${safeG}, ${safeB}, 0.22)`,
  };
}

function hashString(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function hslToRgb(hueDeg: number, satPct: number, lightPct: number): RgbColor {
  const h = ((hueDeg % 360) + 360) % 360;
  const s = satPct / 100;
  const l = lightPct / 100;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;

  let rPrime = 0;
  let gPrime = 0;
  let bPrime = 0;

  if (h < 60) {
    rPrime = c;
    gPrime = x;
  } else if (h < 120) {
    rPrime = x;
    gPrime = c;
  } else if (h < 180) {
    gPrime = c;
    bPrime = x;
  } else if (h < 240) {
    gPrime = x;
    bPrime = c;
  } else if (h < 300) {
    rPrime = x;
    bPrime = c;
  } else {
    rPrime = c;
    bPrime = x;
  }

  return {
    r: Math.round((rPrime + m) * 255),
    g: Math.round((gPrime + m) * 255),
    b: Math.round((bPrime + m) * 255),
  };
}

/**
 * Derives a calm, deterministic ambient RGB tint from track metadata so the
 * content layer adapts gently to the currently playing track even without CORS canvas access.
 */
export function deriveTrackAmbientColor(
  track: Pick<PlayableTrack, "id" | "title" | "artist" | "thumbnailUrl"> | null
): AmbientColorPalette | null {
  if (!track) {
    return null;
  }
  const seed = track.id || `${track.title}:${track.artist}`;
  const hash = hashString(seed);
  const hue = hash % 360;
  const sat = 52 + ((hash >>> 8) % 15);
  const light = 45 + ((hash >>> 16) % 8);
  return toPalette(hslToRgb(hue, sat, light));
}

async function sampleImageAverageColor(imageUrl: string): Promise<RgbColor | null> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return null;
  }

  return new Promise<RgbColor | null>((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";

    const timeout = window.setTimeout(() => {
      resolve(null);
    }, 3000);

    img.onload = () => {
      window.clearTimeout(timeout);
      try {
        const size = 16;
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0, size, size);
        const { data } = ctx.getImageData(0, 0, size, size);
        let rSum = 0;
        let gSum = 0;
        let bSum = 0;
        let count = 0;

        for (let i = 0; i < data.length; i += 4) {
          const alpha = data[i + 3] ?? 0;
          if (alpha < 128) {
            continue;
          }
          rSum += data[i] ?? 0;
          gSum += data[i + 1] ?? 0;
          bSum += data[i + 2] ?? 0;
          count += 1;
        }

        if (count === 0) {
          resolve(null);
          return;
        }

        resolve({
          r: Math.round(rSum / count),
          g: Math.round(gSum / count),
          b: Math.round(bSum / count),
        });
      } catch {
        resolve(null);
      }
    };

    img.onerror = () => {
      window.clearTimeout(timeout);
      resolve(null);
    };

    img.src = imageUrl;
  });
}

const NON_CORS_IMAGE_HOSTS = new Set([
  "i.ytimg.com",
  "img.youtube.com",
  "yt3.ggpht.com",
  "lh3.googleusercontent.com",
]);

function isKnownNonCorsImageUrl(imageUrl: string): boolean {
  try {
    const parsed = new URL(imageUrl);
    return NON_CORS_IMAGE_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/**
 * Resolves an ambient color palette from a track's artwork when canvas sampling
 * succeeds, falling back deterministically to metadata-derived color otherwise.
 */
export async function resolveTrackAmbientColor(
  track: Pick<PlayableTrack, "id" | "title" | "artist" | "thumbnailUrl"> | null,
  sampleFn: SampleArtworkFn = sampleImageAverageColor
): Promise<AmbientColorPalette | null> {
  if (!track) {
    return null;
  }

  if (track.thumbnailUrl && !isKnownNonCorsImageUrl(track.thumbnailUrl)) {
    try {
      const sampled = await sampleFn(track.thumbnailUrl);
      if (sampled) {
        return toPalette(sampled);
      }
    } catch {
      // Fall back to deterministic metadata palette on CORS or image decode failure
    }
  }

  return deriveTrackAmbientColor(track);
}
