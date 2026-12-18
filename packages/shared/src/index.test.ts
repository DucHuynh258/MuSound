import { describe, expect, it } from "vitest";
import {
  ALLOWED_AUDIO_EXTENSIONS,
  CACHE_THRESHOLD_SECONDS,
  MAX_UPLOAD_SIZE_BYTES,
  computeCacheThresholdSec,
  healthResponseSchema,
  isAllowedAudioExtension,
  registerInputSchema,
  trackListResponseSchema,
  uploadTrackMetadataSchema,
  uploadTrackResponseSchema,
} from "./index.js";

describe("computeCacheThresholdSec", () => {
  it("returns 0 for non-positive or invalid durations", () => {
    expect(computeCacheThresholdSec(0)).toBe(0);
    expect(computeCacheThresholdSec(-10)).toBe(0);
    expect(computeCacheThresholdSec(Number.NaN)).toBe(0);
  });

  it("returns 50% duration for tracks shorter than 90 seconds", () => {
    expect(computeCacheThresholdSec(60)).toBe(30);
    expect(computeCacheThresholdSec(89)).toBe(44);
  });

  it("returns 60 seconds for tracks >= 90 seconds", () => {
    expect(computeCacheThresholdSec(90)).toBe(CACHE_THRESHOLD_SECONDS);
    expect(computeCacheThresholdSec(240)).toBe(60);
  });
});

describe("shared Zod schemas", () => {
  it("validates register input", () => {
    const parsed = registerInputSchema.parse({
      email: "user@example.com",
      password: "secret123",
      displayName: "Duc",
    });
    expect(parsed.email).toBe("user@example.com");
  });

  it("validates health response", () => {
    const parsed = healthResponseSchema.parse({
      status: "ok",
      service: "musound-api",
      storageProvider: "local",
      databaseConfigured: false,
      timestamp: new Date().toISOString(),
    });
    expect(parsed.status).toBe("ok");
  });

  it("validates allowed audio extensions and max upload limit", () => {
    expect(ALLOWED_AUDIO_EXTENSIONS).toEqual([".mp3", ".m4a", ".flac", ".wav"]);
    expect(MAX_UPLOAD_SIZE_BYTES).toBe(50 * 1024 * 1024);

    expect(isAllowedAudioExtension("song.mp3")).toBe(true);
    expect(isAllowedAudioExtension("TRACK.FLAC")).toBe(true);
    expect(isAllowedAudioExtension("demo.m4a")).toBe(true);
    expect(isAllowedAudioExtension("clip.wav")).toBe(true);
    expect(isAllowedAudioExtension("virus.exe")).toBe(false);
    expect(isAllowedAudioExtension("cover.png")).toBe(false);
    expect(isAllowedAudioExtension("no-extension")).toBe(false);
  });

  it("validates upload track metadata, upload response, and track list response", () => {
    const meta = uploadTrackMetadataSchema.parse({
      title: "  Nàng Thơ  ",
      artist: "Hoàng Dũng",
      durationSec: "254",
    });
    expect(meta).toEqual({
      title: "Nàng Thơ",
      artist: "Hoàng Dũng",
      durationSec: 254,
    });

    const sampleTrack = {
      id: "11111111-1111-4111-8111-111111111111",
      sourceType: "upload" as const,
      sourceId: null,
      title: "Nàng Thơ",
      artist: "Hoàng Dũng",
      durationSec: 254,
      thumbnailUrl: null,
      cacheStatus: "cached" as const,
      isCached: true,
      mimeType: "audio/mpeg",
      fileSizeBytes: 4200000,
      createdAt: "2026-12-18T00:00:00.000Z",
    };

    expect(uploadTrackResponseSchema.parse({ track: sampleTrack }).track.id).toBe(sampleTrack.id);
    expect(trackListResponseSchema.parse({ tracks: [sampleTrack] }).tracks).toHaveLength(1);
  });
});
