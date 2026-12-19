import type { Track } from "@musound/shared";
import { describe, expect, it, vi } from "vitest";
import { deriveTrackAmbientColor, resolveTrackAmbientColor } from "./artworkColor";

const trackA: Track = {
  id: "11111111-1111-4111-8111-111111111111",
  sourceType: "youtube",
  sourceId: "abc123",
  title: "Nơi Này Có Anh",
  artist: "Sơn Tùng M-TP",
  durationSec: 278,
  thumbnailUrl: "https://i.ytimg.com/vi/abc123/hqdefault.jpg",
  cacheStatus: "none",
  isCached: false,
  mimeType: null,
  fileSizeBytes: null,
  createdAt: "2026-12-18T00:00:00.000Z",
};

const trackB: Track = {
  ...trackA,
  id: "22222222-2222-4222-8222-222222222222",
  sourceId: "xyz789",
  title: "Chạy Ngay Đi",
  thumbnailUrl: null,
};

describe("artworkColor helper", () => {
  it("returns null when no track is active", async () => {
    expect(deriveTrackAmbientColor(null)).toBeNull();
    expect(await resolveTrackAmbientColor(null)).toBeNull();
  });

  it("derives a deterministic, bounded RGB ambient tint from track metadata", () => {
    const first = deriveTrackAmbientColor(trackA);
    const second = deriveTrackAmbientColor(trackA);
    const different = deriveTrackAmbientColor(trackB);

    expect(first).not.toBeNull();
    expect(first).toEqual(second);
    expect(different).not.toBeNull();
    expect(first?.tint).not.toBe(different?.tint);
    expect(first?.tint).toMatch(/^rgba\(\d+,\s*\d+,\s*\d+,\s*0\.\d+\)$/);
    expect(first?.glow).toMatch(/^rgba\(\d+,\s*\d+,\s*\d+,\s*0\.\d+\)$/);
  });

  it("uses sampled artwork RGB when sampling succeeds and falls back deterministically when CORS/sampling fails", async () => {
    const corsFriendlyTrack: Track = {
      ...trackA,
      thumbnailUrl: "https://cdn.example.com/cover.jpg",
    };
    const sampled = await resolveTrackAmbientColor(corsFriendlyTrack, async () => ({
      r: 220,
      g: 48,
      b: 72,
    }));
    expect(sampled).toEqual({
      r: 220,
      g: 48,
      b: 72,
      tint: "rgba(220, 48, 72, 0.1)",
      glow: "rgba(220, 48, 72, 0.22)",
    });

    const fallback = await resolveTrackAmbientColor(corsFriendlyTrack, async () => {
      throw new Error("Tainted canvas due to CORS");
    });
    expect(fallback).toEqual(deriveTrackAmbientColor(corsFriendlyTrack));
  });

  it("skips image sampling for known non-CORS YouTube thumbnail hosts", async () => {
    const sampleFn = vi.fn(async () => ({ r: 10, g: 20, b: 30 }));
    const nonCorsUrls = [
      "https://i.ytimg.com/vi_webp/Eq_Z3mtaNxI/maxresdefault.webp",
      "https://img.youtube.com/vi/abc123/hqdefault.jpg",
      "https://yt3.ggpht.com/abc123",
      "https://lh3.googleusercontent.com/abc123",
    ];

    for (const thumbnailUrl of nonCorsUrls) {
      const ytTrack: Track = { ...trackA, thumbnailUrl };
      const palette = await resolveTrackAmbientColor(ytTrack, sampleFn);
      expect(palette).toEqual(deriveTrackAmbientColor(ytTrack));
    }

    expect(sampleFn).not.toHaveBeenCalled();
  });
});
