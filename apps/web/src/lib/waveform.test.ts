import { describe, expect, it } from "vitest";
import { generateTrackWaveform } from "./waveform";

describe("generateTrackWaveform", () => {
  it("returns 56 bars by default and is deterministic per trackId", () => {
    const first = generateTrackWaveform("track-alpha-001");
    const second = generateTrackWaveform("track-alpha-001");

    expect(first).toHaveLength(56);
    expect(first).toEqual(second);
  });

  it("generates distinct waveform shapes for different trackIds", () => {
    const alpha = generateTrackWaveform("track-alpha-001");
    const beta = generateTrackWaveform("track-beta-002");

    expect(alpha).not.toEqual(beta);
    const totalDiff = alpha.reduce((sum, val, index) => sum + Math.abs(val - beta[index]!), 0);
    expect(totalDiff).toBeGreaterThan(2);
  });

  it("respects custom barCount and handles invalid edge cases safely", () => {
    expect(generateTrackWaveform("song-1", 32)).toHaveLength(32);
    expect(generateTrackWaveform("song-1", 80)).toHaveLength(80);
    expect(generateTrackWaveform("song-1", 1)).toHaveLength(1);
    expect(generateTrackWaveform("song-1", 0)).toEqual([]);
    expect(generateTrackWaveform("song-1", -12)).toEqual([]);
    expect(generateTrackWaveform("song-1", 12.9)).toHaveLength(12);
    expect(generateTrackWaveform("song-1", Number.NaN)).toHaveLength(56);
    expect(generateTrackWaveform("song-1", Number.POSITIVE_INFINITY)).toHaveLength(56);
  });

  it("clamps every amplitude to [0.18, 1.0] and produces organic variation", () => {
    const ids = [
      "",
      "11111111-1111-4111-8111-111111111111",
      "yt:dQw4w9WgXcQ",
      "local:my-song.mp3",
      "offline:track-999",
    ];

    for (const id of ids) {
      const bars = generateTrackWaveform(id, 56);
      expect(bars).toHaveLength(56);

      let min = Number.POSITIVE_INFINITY;
      let max = Number.NEGATIVE_INFINITY;
      for (const bar of bars) {
        expect(Number.isFinite(bar)).toBe(true);
        expect(bar).toBeGreaterThanOrEqual(0.18);
        expect(bar).toBeLessThanOrEqual(1.0);
        if (bar < min) min = bar;
        if (bar > max) max = bar;
      }

      // Organic song silhouette should span meaningful dynamic range without flattening
      expect(max - min).toBeGreaterThan(0.35);
    }
  });
});
