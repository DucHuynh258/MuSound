export type ArtworkQuality = "standard" | "high";

interface ArtworkUrlOptions {
  quality?: ArtworkQuality;
}

const GOOGLE_THUMB_HOST_RE = /(?:^|\.)(?:lh3\.googleusercontent\.com|yt3\.ggpht\.com|yt3\.googleusercontent\.com)$/i;
const YOUTUBE_THUMB_HOST_RE = /(?:^|\.)(?:i\.ytimg\.com|i9\.ytimg\.com|img\.youtube\.com)$/i;
const YOUTUBE_THUMB_PATH_RE = /\/vi(?:_webp)?\/([A-Za-z0-9_-]{6,})\/([^/?#]+)/;

function pushUnique(list: string[], url: string) {
  if (url && !list.includes(url)) {
    list.push(url);
  }
}

/**
 * Returns a prioritized list of artwork URLs from highest suitable resolution
 * down to the original stored URL as the final fallback.
 */
export function getArtworkCandidates(
  thumbnailUrl: string | null | undefined,
  options?: ArtworkUrlOptions
): string[] {
  const original = typeof thumbnailUrl === "string" ? thumbnailUrl.trim() : "";
  if (!original) {
    return [];
  }

  const quality: ArtworkQuality = options?.quality ?? "standard";
  const candidates: string[] = [];

  let parsed: URL | null = null;
  try {
    parsed = new URL(original);
  } catch {
    return [original];
  }

  const host = parsed.hostname;

  if (GOOGLE_THUMB_HOST_RE.test(host)) {
    const targetSize = quality === "high" ? 800 : 400;
    const whMatch = original.match(/=w(\d+)-h(\d+)([^&]*)/);
    if (whMatch) {
      const currentWidth = Number.parseInt(whMatch[1] ?? "0", 10);
      if (Number.isFinite(currentWidth) && currentWidth < targetSize) {
        const upgraded = original.replace(
          /=w\d+-h\d+[^&]*/,
          `=w${targetSize}-h${targetSize}-l90-rj`
        );
        pushUnique(candidates, upgraded);
      }
    } else {
      const sMatch = original.match(/=s(\d+)([^&]*)/);
      if (sMatch) {
        const currentSize = Number.parseInt(sMatch[1] ?? "0", 10);
        if (Number.isFinite(currentSize) && currentSize < targetSize) {
          const upgraded = original.replace(/=s\d+[^&]*/, `=s${targetSize}`);
          pushUnique(candidates, upgraded);
        }
      }
    }
    pushUnique(candidates, original);
    return candidates;
  }

  if (YOUTUBE_THUMB_HOST_RE.test(host)) {
    const match = parsed.pathname.match(YOUTUBE_THUMB_PATH_RE);
    if (match) {
      const videoId = match[1]!;
      const fileName = (match[2] ?? "").toLowerCase();

      if (quality === "high") {
        pushUnique(candidates, `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`);
        pushUnique(candidates, `https://i.ytimg.com/vi/${videoId}/sddefault.jpg`);
        pushUnique(candidates, `https://i.ytimg.com/vi/${videoId}/hq720.jpg`);
      } else if (
        fileName.startsWith("default.") ||
        fileName.startsWith("mqdefault.")
      ) {
        pushUnique(candidates, `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`);
      }
    }
    pushUnique(candidates, original);
    return candidates;
  }

  return [original];
}

/**
 * YouTube returns a 120×90 grey placeholder image with HTTP 200 when a requested
 * high-res thumbnail (e.g. `maxresdefault.jpg` or `sddefault.jpg`) does not exist.
 */
export function isYouTubePlaceholderDimensions(
  naturalWidth: number,
  naturalHeight: number
): boolean {
  return naturalWidth > 0 && naturalWidth <= 120 && naturalHeight > 0 && naturalHeight <= 90;
}

export interface MediaSessionArtworkEntry {
  src: string;
  sizes: string;
  type: string;
}

const LOCK_SCREEN_ARTWORK_SIZE = 800;

/**
 * Resolves a sharp, 1:1 square artwork list suitable for the OS lock screen
 * (`navigator.mediaSession.metadata.artwork`).
 *
 * - Google / YouTube Music CDN URLs are upgraded with `-c` center-crop to 800×800.
 * - YouTube video thumbnails (`i.ytimg.com`, which are 16:9 or 4:3 letterboxed)
 *   are routed through the API's square-crop endpoint (`/api/artwork`) so iOS/Android
 *   lock screens display a crisp square cover instead of a blurry widescreen rectangle.
 */
export function getMediaSessionArtwork(
  thumbnailUrl: string | null | undefined,
  apiBaseUrl?: string
): MediaSessionArtworkEntry[] {
  const original = typeof thumbnailUrl === "string" ? thumbnailUrl.trim() : "";
  if (!original) {
    return [];
  }

  let parsed: URL | null = null;
  try {
    parsed = new URL(original);
  } catch {
    return [{ src: original, sizes: "512x512", type: "image/jpeg" }];
  }

  const host = parsed.hostname;
  const cleanApiBase = apiBaseUrl?.trim().replace(/\/+$/, "") || "";

  if (GOOGLE_THUMB_HOST_RE.test(host)) {
    if (/=w\d+-h\d+[^&]*/.test(original)) {
      const squareUrl = original.replace(
        /=w\d+-h\d+[^&]*/,
        `=w${LOCK_SCREEN_ARTWORK_SIZE}-h${LOCK_SCREEN_ARTWORK_SIZE}-c-l90-rj`
      );
      return [
        {
          src: squareUrl,
          sizes: `${LOCK_SCREEN_ARTWORK_SIZE}x${LOCK_SCREEN_ARTWORK_SIZE}`,
          type: "image/jpeg",
        },
      ];
    }
    if (/=s\d+[^&]*/.test(original)) {
      const squareUrl = original.replace(/=s\d+[^&]*/, `=s${LOCK_SCREEN_ARTWORK_SIZE}-c`);
      return [
        {
          src: squareUrl,
          sizes: `${LOCK_SCREEN_ARTWORK_SIZE}x${LOCK_SCREEN_ARTWORK_SIZE}`,
          type: "image/jpeg",
        },
      ];
    }
    if (cleanApiBase) {
      return [
        {
          src: `${cleanApiBase}/api/artwork?url=${encodeURIComponent(original)}&size=${LOCK_SCREEN_ARTWORK_SIZE}`,
          sizes: `${LOCK_SCREEN_ARTWORK_SIZE}x${LOCK_SCREEN_ARTWORK_SIZE}`,
          type: "image/jpeg",
        },
      ];
    }
  }

  if (YOUTUBE_THUMB_HOST_RE.test(host)) {
    if (cleanApiBase) {
      return [
        {
          src: `${cleanApiBase}/api/artwork?url=${encodeURIComponent(original)}&size=${LOCK_SCREEN_ARTWORK_SIZE}`,
          sizes: `${LOCK_SCREEN_ARTWORK_SIZE}x${LOCK_SCREEN_ARTWORK_SIZE}`,
          type: "image/jpeg",
        },
      ];
    }
    const highRes = getArtworkCandidates(original, { quality: "high" })[0] ?? original;
    return [
      {
        src: highRes,
        sizes: `${LOCK_SCREEN_ARTWORK_SIZE}x${LOCK_SCREEN_ARTWORK_SIZE}`,
        type: "image/jpeg",
      },
    ];
  }

  return [{ src: original, sizes: "512x512", type: "image/jpeg" }];
}
