import { spawn } from "node:child_process";
import { LRUCache } from "lru-cache";
import sharp from "sharp";

const GOOGLE_THUMB_HOST_RE =
  /(?:^|\.)(?:lh3\.googleusercontent\.com|yt3\.ggpht\.com|yt3\.googleusercontent\.com)$/i;
const YOUTUBE_THUMB_HOST_RE = /(?:^|\.)(?:i\.ytimg\.com|i9\.ytimg\.com|img\.youtube\.com)$/i;
const YOUTUBE_THUMB_PATH_RE = /\/vi(?:_webp)?\/([A-Za-z0-9_-]{6,})\/([^/?#]+)/;

const DEFAULT_ARTWORK_SIZE = 800;
const MIN_ARTWORK_SIZE = 256;
const MAX_ARTWORK_SIZE = 1024;
const MAX_SOURCE_IMAGE_BYTES = 10 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 5_000;
const FFMPEG_TIMEOUT_MS = 8_000;

export interface ImageDimensions {
  width: number;
  height: number;
}

export interface ArtworkCandidate {
  url: string;
  letterboxed: boolean;
}

export interface ProcessedArtwork {
  buffer: Buffer;
  contentType: string;
}

export interface ArtworkServiceOptions {
  ffmpegPath?: string;
  fetchFn?: typeof fetch;
  maxCropConcurrency?: number;
  maxCropQueue?: number;
  cropFn?: (
    input: Buffer,
    options: { size: number; letterboxed: boolean; dimensions: ImageDimensions | null }
  ) => Promise<Buffer>;
}

export interface ArtworkService {
  getSquareArtwork(rawUrl: string, requestedSize?: number): Promise<ProcessedArtwork | null>;
}

export function clampArtworkSize(requestedSize?: number): number {
  if (typeof requestedSize !== "number" || !Number.isFinite(requestedSize)) {
    return DEFAULT_ARTWORK_SIZE;
  }
  return Math.min(MAX_ARTWORK_SIZE, Math.max(MIN_ARTWORK_SIZE, Math.round(requestedSize)));
}

export function isAllowedArtworkUrl(rawUrl: string): URL | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return null;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  if (!YOUTUBE_THUMB_HOST_RE.test(host) && !GOOGLE_THUMB_HOST_RE.test(host)) {
    return null;
  }
  parsed.protocol = "https:";
  return parsed;
}

export function buildArtworkCandidates(parsed: URL, size: number): ArtworkCandidate[] {
  const host = parsed.hostname.toLowerCase();
  const original = parsed.toString();
  const candidates: ArtworkCandidate[] = [];
  const seen = new Set<string>();

  const push = (url: string, letterboxed: boolean) => {
    if (url && !seen.has(url)) {
      seen.add(url);
      candidates.push({ url, letterboxed });
    }
  };

  if (YOUTUBE_THUMB_HOST_RE.test(host)) {
    const match = parsed.pathname.match(YOUTUBE_THUMB_PATH_RE);
    if (match) {
      const videoId = match[1]!;
      push(`https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`, false);
      push(`https://i.ytimg.com/vi/${videoId}/hq720.jpg`, false);
      push(`https://i.ytimg.com/vi/${videoId}/sddefault.jpg`, true);
      push(`https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`, true);
    }
    push(original, false);
    return candidates;
  }

  if (GOOGLE_THUMB_HOST_RE.test(host)) {
    if (/=w\d+-h\d+[^&]*/.test(original)) {
      push(original.replace(/=w\d+-h\d+[^&]*/, `=w${size}-h${size}-c-l90-rj`), false);
    } else if (/=s\d+[^&]*/.test(original)) {
      push(original.replace(/=s\d+[^&]*/, `=s${size}-c`), false);
    }
    push(original, false);
    return candidates;
  }

  return [];
}

function buildCacheKey(parsed: URL, size: number): string {
  const host = parsed.hostname.toLowerCase();
  if (YOUTUBE_THUMB_HOST_RE.test(host)) {
    const match = parsed.pathname.match(YOUTUBE_THUMB_PATH_RE);
    if (match) {
      return `yt:${match[1]}:${size}`;
    }
  }
  return `url:${parsed.toString()}:${size}`;
}

/**
 * Lightweight header parser for JPEG, PNG, and WebP buffers so we can detect
 * YouTube's 120×90 grey placeholder thumbnails and aspect ratios without native bindings.
 */
export function parseImageDimensions(buffer: Buffer): ImageDimensions | null {
  if (buffer.length < 16) {
    return null;
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A, IHDR width/height at offsets 16..24
  if (
    buffer.length >= 24 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    const width = buffer.readUInt32BE(16);
    const height = buffer.readUInt32BE(20);
    return width > 0 && height > 0 ? { width, height } : null;
  }

  // WebP: RIFF....WEBP
  if (
    buffer.length >= 30 &&
    buffer.toString("ascii", 0, 4) === "RIFF" &&
    buffer.toString("ascii", 8, 12) === "WEBP"
  ) {
    const chunkType = buffer.toString("ascii", 12, 16);
    if (chunkType === "VP8X" && buffer.length >= 30) {
      const width = 1 + (buffer[24]! | (buffer[25]! << 8) | (buffer[26]! << 16));
      const height = 1 + (buffer[27]! | (buffer[28]! << 8) | (buffer[29]! << 16));
      return { width, height };
    }
    if (chunkType === "VP8 " && buffer.length >= 30) {
      const width = buffer.readUInt16LE(26) & 0x3fff;
      const height = buffer.readUInt16LE(28) & 0x3fff;
      return width > 0 && height > 0 ? { width, height } : null;
    }
    if (chunkType === "VP8L" && buffer.length >= 25) {
      const bits = buffer.readUInt32LE(21);
      const width = (bits & 0x3fff) + 1;
      const height = ((bits >> 14) & 0x3fff) + 1;
      return { width, height };
    }
  }

  // JPEG: FF D8
  if (buffer[0] === 0xff && buffer[1] === 0xd8) {
    let offset = 2;
    while (offset + 4 < buffer.length) {
      if (buffer[offset] !== 0xff) {
        offset++;
        continue;
      }
      while (offset < buffer.length && buffer[offset] === 0xff) {
        offset++;
      }
      if (offset >= buffer.length) {
        break;
      }
      const marker = buffer[offset]!;
      offset++;

      // Standalone markers without length
      if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) {
        continue;
      }
      if (offset + 2 > buffer.length) {
        break;
      }
      const segmentLength = buffer.readUInt16BE(offset);
      if (segmentLength < 2 || offset + segmentLength > buffer.length) {
        break;
      }

      // SOF0..SOF3, SOF5..SOF7, SOF9..SOF11, SOF13..SOF15
      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);
      if (isSof && segmentLength >= 7) {
        const height = buffer.readUInt16BE(offset + 3);
        const width = buffer.readUInt16BE(offset + 5);
        return width > 0 && height > 0 ? { width, height } : null;
      }
      offset += segmentLength;
    }
  }

  return null;
}

export function isYouTubePlaceholder(dimensions: ImageDimensions | null): boolean {
  return Boolean(
    dimensions &&
      dimensions.width > 0 &&
      dimensions.width <= 120 &&
      dimensions.height > 0 &&
      dimensions.height <= 90
  );
}

export function buildSquareCropFilter(options: {
  size: number;
  letterboxed: boolean;
  dimensions: ImageDimensions | null;
}): string {
  const isFourByThree =
    options.letterboxed &&
    (!options.dimensions ||
      Math.abs(options.dimensions.width / options.dimensions.height - 4 / 3) < 0.06);

  // YouTube 4:3 thumbnails (sddefault 640×480, hqdefault 480×360) contain black
  // top/bottom letterbox bars around a 16:9 video frame (height = iw * 9 / 16).
  const cropSide = isFourByThree ? "min(iw\\,iw*9/16)" : "min(iw\\,ih)";
  return `crop=${cropSide}:${cropSide},scale=${options.size}:${options.size}:flags=lanczos`;
}

function cropWithFfmpeg(
  ffmpegPath: string,
  input: Buffer,
  options: { size: number; letterboxed: boolean; dimensions: ImageDimensions | null }
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const vf = buildSquareCropFilter(options);
    const child = spawn(
      ffmpegPath,
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        "pipe:0",
        "-vf",
        vf,
        "-frames:v",
        "1",
        "-q:v",
        "2",
        "-f",
        "image2pipe",
        "-vcodec",
        "mjpeg",
        "pipe:1",
      ],
      { stdio: ["pipe", "pipe", "pipe"] }
    );

    const chunks: Buffer[] = [];
    let settled = false;

    const finish = (err?: Error) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      if (err) {
        reject(err);
      } else {
        resolve(Buffer.concat(chunks));
      }
    };

    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish(new Error("ffmpeg artwork crop timed out"));
    }, FFMPEG_TIMEOUT_MS);

    child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
    child.on("error", (err) => finish(err));
    child.on("close", (code) => {
      if (code === 0 && chunks.length > 0) {
        finish();
      } else {
        finish(new Error(`ffmpeg exited with code ${code ?? "null"}`));
      }
    });

    child.stdin.on("error", () => {
      // Ignore EPIPE if ffmpeg closes stdin early
    });
    child.stdin.end(input);
  });
}

async function cropWithSharp(
  input: Buffer,
  options: { size: number; letterboxed: boolean; dimensions: ImageDimensions | null }
): Promise<Buffer> {
  let width = options.dimensions?.width ?? 0;
  let height = options.dimensions?.height ?? 0;
  if (width <= 0 || height <= 0) {
    const meta = await sharp(input).metadata();
    width = meta.width ?? 0;
    height = meta.height ?? 0;
  }
  if (width <= 0 || height <= 0) {
    throw new Error("Unable to determine image dimensions for sharp crop");
  }

  const isFourByThree =
    options.letterboxed && Math.abs(width / height - 4 / 3) < 0.06;
  const cropSide = Math.max(
    1,
    Math.floor(isFourByThree ? Math.min(width, (width * 9) / 16) : Math.min(width, height))
  );
  const left = Math.max(0, Math.floor((width - cropSide) / 2));
  const top = Math.max(0, Math.floor((height - cropSide) / 2));

  return sharp(input)
    .extract({ left, top, width: cropSide, height: cropSide })
    .resize(options.size, options.size, { kernel: sharp.kernel.lanczos3 })
    .jpeg({ quality: 85, mozjpeg: true })
    .toBuffer();
}

export function createArtworkService(options?: ArtworkServiceOptions): ArtworkService {
  const ffmpegPath = options?.ffmpegPath?.trim() || "ffmpeg";
  const fetchFn = options?.fetchFn ?? fetch;
  const maxCropConcurrency = Math.max(1, Math.floor(options?.maxCropConcurrency ?? 4));
  const maxCropQueue = Math.max(0, Math.floor(options?.maxCropQueue ?? 16));
  const rawCropFn =
    options?.cropFn ??
    (async (input, cropOptions) => {
      try {
        return await cropWithSharp(input, cropOptions);
      } catch {
        return cropWithFfmpeg(ffmpegPath, input, cropOptions);
      }
    });

  let activeCrops = 0;
  const cropWaitQueue: Array<() => void> = [];

  async function cropFn(
    input: Buffer,
    cropOptions: { size: number; letterboxed: boolean; dimensions: ImageDimensions | null }
  ): Promise<Buffer> {
    if (activeCrops >= maxCropConcurrency) {
      if (cropWaitQueue.length >= maxCropQueue) {
        throw new Error("Artwork crop queue saturated");
      }
      await new Promise<void>((resolve) => {
        cropWaitQueue.push(resolve);
      });
    }
    activeCrops += 1;
    try {
      return await rawCropFn(input, cropOptions);
    } finally {
      activeCrops = Math.max(0, activeCrops - 1);
      const next = cropWaitQueue.shift();
      if (next) {
        next();
      }
    }
  }

  const cache = new LRUCache<string, ProcessedArtwork>({
    max: 150,
    maxSize: 15 * 1024 * 1024,
    ttl: 24 * 60 * 60 * 1000,
    sizeCalculation: (value) => value.buffer.byteLength,
  });

  const inFlight = new Map<string, Promise<ProcessedArtwork | null>>();

  async function resolveSquareArtwork(
    parsed: URL,
    size: number
  ): Promise<ProcessedArtwork | null> {
    const candidates = buildArtworkCandidates(parsed, size);
    let fetched: {
      buffer: Buffer;
      contentType: string;
      letterboxed: boolean;
      dimensions: ImageDimensions | null;
    } | null = null;

    for (let i = 0; i < candidates.length; i++) {
      const candidate = candidates[i]!;
      try {
        const response = await fetchFn(candidate.url, {
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
          headers: { Accept: "image/jpeg,image/webp,image/png,image/*;q=0.8" },
        });
        if (!response.ok) {
          continue;
        }
        const rawType = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
        if (rawType && !rawType.startsWith("image/")) {
          continue;
        }
        const arrayBuffer = await response.arrayBuffer();
        if (arrayBuffer.byteLength === 0 || arrayBuffer.byteLength > MAX_SOURCE_IMAGE_BYTES) {
          continue;
        }
        const buffer = Buffer.from(arrayBuffer);
        const dimensions = parseImageDimensions(buffer);

        // Skip YouTube's 120×90 placeholder if we still have fallback candidates.
        if (i < candidates.length - 1 && isYouTubePlaceholder(dimensions)) {
          continue;
        }

        fetched = {
          buffer,
          contentType: rawType || "image/jpeg",
          letterboxed: candidate.letterboxed,
          dimensions,
        };
        break;
      } catch {
        continue;
      }
    }

    if (!fetched) {
      return null;
    }

    // If the source image is already a crisp square JPEG, serve it directly.
    if (
      fetched.dimensions &&
      fetched.dimensions.width === fetched.dimensions.height &&
      fetched.dimensions.width >= Math.round(size * 0.75) &&
      fetched.contentType === "image/jpeg"
    ) {
      return { buffer: fetched.buffer, contentType: "image/jpeg" };
    }

    try {
      const cropped = await cropFn(fetched.buffer, {
        size,
        letterboxed: fetched.letterboxed,
        dimensions: fetched.dimensions,
      });
      if (cropped.byteLength > 0) {
        return { buffer: cropped, contentType: "image/jpeg" };
      }
    } catch {
      // Graceful fallback to the best fetched image if ffmpeg is unavailable
    }

    return { buffer: fetched.buffer, contentType: fetched.contentType };
  }

  return {
    async getSquareArtwork(rawUrl: string, requestedSize?: number) {
      const parsed = isAllowedArtworkUrl(rawUrl);
      if (!parsed) {
        return null;
      }
      const size = clampArtworkSize(requestedSize);
      const cacheKey = buildCacheKey(parsed, size);

      const cached = cache.get(cacheKey);
      if (cached) {
        return cached;
      }

      const existing = inFlight.get(cacheKey);
      if (existing) {
        return existing;
      }

      const promise = resolveSquareArtwork(parsed, size)
        .then((result) => {
          if (result) {
            cache.set(cacheKey, result);
          }
          return result;
        })
        .finally(() => {
          inFlight.delete(cacheKey);
        });

      inFlight.set(cacheKey, promise);
      return promise;
    },
  };
}
