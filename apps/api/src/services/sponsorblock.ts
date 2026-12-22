import { type NonMusicSegment, normalizeNonMusicSegments } from "@musound/shared";

export const DEFAULT_SPONSORBLOCK_TIMEOUT_MS = 3_000;

export interface SponsorBlockProvider {
  getNonMusicSegments(videoId: string): Promise<NonMusicSegment[]>;
}

export interface HttpSponsorBlockProviderOptions {
  baseUrl?: string;
  timeoutMs?: number;
  userAgent?: string;
  fetchFn?: typeof fetch;
}

interface SponsorBlockApiItem {
  category?: unknown;
  segment?: unknown;
}

export class HttpSponsorBlockProvider implements SponsorBlockProvider {
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly userAgent: string;
  private readonly fetchFn: typeof fetch;

  constructor(options: HttpSponsorBlockProviderOptions = {}) {
    this.baseUrl = (options.baseUrl ?? "https://sponsor.ajay.app").replace(/\/+$/, "");
    this.timeoutMs = options.timeoutMs ?? DEFAULT_SPONSORBLOCK_TIMEOUT_MS;
    this.userAgent = options.userAgent ?? "MuSound/2.0 (https://github.com/musound)";
    this.fetchFn = options.fetchFn ?? globalThis.fetch;
  }

  async getNonMusicSegments(videoId: string): Promise<NonMusicSegment[]> {
    const trimmed = videoId.trim();
    if (!trimmed) {
      return [];
    }

    const params = new URLSearchParams({
      videoID: trimmed,
      categories: JSON.stringify(["music_offtopic"]),
    });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await this.fetchFn(`${this.baseUrl}/api/skipSegments?${params.toString()}`, {
        method: "GET",
        headers: {
          Accept: "application/json",
          "User-Agent": this.userAgent,
        },
        signal: controller.signal,
      });

      if (!response.ok) {
        return [];
      }

      const data: unknown = await response.json();
      if (!Array.isArray(data)) {
        return [];
      }

      const rawSegments: NonMusicSegment[] = [];
      for (const item of data) {
        if (!item || typeof item !== "object") {
          continue;
        }
        const candidate = item as SponsorBlockApiItem;
        if (candidate.category !== "music_offtopic" || !Array.isArray(candidate.segment)) {
          continue;
        }
        const [startSec, endSec] = candidate.segment;
        if (
          typeof startSec === "number" &&
          typeof endSec === "number" &&
          Number.isFinite(startSec) &&
          Number.isFinite(endSec) &&
          startSec >= 0 &&
          endSec > startSec
        ) {
          rawSegments.push({ startSec, endSec });
        }
      }

      return normalizeNonMusicSegments(rawSegments);
    } catch {
      // Strictly fail-open so SponsorBlock outages or timeouts never block lyrics or playback.
      return [];
    } finally {
      clearTimeout(timer);
    }
  }
}

export function createSponsorBlockProvider(): SponsorBlockProvider {
  return new HttpSponsorBlockProvider();
}
