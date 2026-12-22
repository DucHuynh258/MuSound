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
