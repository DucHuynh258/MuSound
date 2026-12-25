import { describe, expect, it } from "vitest";
import {
  computeArtworkHaloFrame,
  computeBackdropLightFrame,
  computeMusicLightEnergy,
  createEnergySmoother,
} from "./audioReactivity";

describe("createEnergySmoother", () => {
  it("rises gradually on attack and releases more slowly than it attacks", () => {
    const smoother = createEnergySmoother();

    const firstFrame = smoother.step(0.9, 0.016);
    expect(firstFrame).toBeGreaterThan(0);
    expect(firstFrame).toBeLessThan(0.5);

    let peakLevel = firstFrame;
    for (let i = 0; i < 20; i += 1) {
      peakLevel = smoother.step(0.9, 0.016);
    }

    const attackRise = firstFrame;
    const afterOneDropFrame = smoother.step(0.05, 0.016);
    const releaseDrop = peakLevel - afterOneDropFrame;

    expect(peakLevel).toBeGreaterThan(0.4);
    expect(afterOneDropFrame).toBeLessThan(peakLevel);
    expect(releaseDrop).toBeLessThan(attackRise);
  });

  it("adapts smoothly across quiet signals and decays back to zero", () => {
    const smoother = createEnergySmoother();
    let quietLevel = 0;
    for (let i = 0; i < 40; i += 1) {
      quietLevel = smoother.step(0.18, 0.016);
    }
    expect(quietLevel).toBeGreaterThan(0.25);

    let decayed = quietLevel;
    for (let i = 0; i < 120; i += 1) {
      decayed = smoother.decay(0.05);
    }
    expect(decayed).toBe(0);
  });

  it("resets internal state cleanly", () => {
    const smoother = createEnergySmoother();
    const elevated = smoother.step(0.85, 0.05);
    expect(elevated).toBeGreaterThan(0);

    smoother.reset();
    expect(smoother.decay(0.016)).toBe(0);
  });
});

describe("computeMusicLightEnergy", () => {
  it("returns deterministic bounded values that evolve smoothly over time", () => {
    const a1 = computeMusicLightEnergy("track-alpha", 30, 180, 1.0);
    const a2 = computeMusicLightEnergy("track-alpha", 30, 180, 1.0);
    const b = computeMusicLightEnergy("track-alpha", 30, 180, 2.2);
    const noDuration = computeMusicLightEnergy("track-alpha", 0, 0, 1.5);

    expect(a1).toBe(a2);
    expect(a1).toBeGreaterThanOrEqual(0.12);
    expect(a1).toBeLessThanOrEqual(0.92);
    expect(b).toBeGreaterThanOrEqual(0.12);
    expect(b).toBeLessThanOrEqual(0.92);
    expect(b).not.toBe(a1);
    expect(noDuration).toBeGreaterThanOrEqual(0.12);
    expect(noDuration).toBeLessThanOrEqual(0.92);
  });
});

describe("computeBackdropLightFrame", () => {
  it("dims backdrop and softens orbs when paused (normal and subdued)", () => {
    expect(computeBackdropLightFrame(0, { isPlaying: false })).toEqual({
      veilOpacity: 0.85,
      orbOpacity: 0.24,
    });
    expect(
      computeBackdropLightFrame(0.8, { isPlaying: false, subdued: true })
    ).toEqual({
      veilOpacity: 0.92,
      orbOpacity: 0.16,
    });
  });

  it("opens luminance and boosts orbs expressively while playing", () => {
    const playingRest = computeBackdropLightFrame(0, { isPlaying: true });
    const playingPeak = computeBackdropLightFrame(1, { isPlaying: true });

    expect(playingRest).toEqual({
      veilOpacity: 0.56,
      orbOpacity: 0.48,
    });
    expect(playingPeak).toEqual({
      veilOpacity: 0.06,
      orbOpacity: 0.96,
    });
  });

  it("keeps subdued mode calmer for reading lyrics or queue while playing", () => {
    const subduedPeak = computeBackdropLightFrame(1, {
      isPlaying: true,
      subdued: true,
    });

    expect(subduedPeak).toEqual({
      veilOpacity: 0.52,
      orbOpacity: 0.52,
    });
  });
});

describe("computeArtworkHaloFrame", () => {
  it("retracts and dims halo when paused", () => {
    expect(computeArtworkHaloFrame(0.9, false)).toEqual({
      opacity: 0.16,
      scale: 0.92,
    });
  });

  it("expands and glows gently with music energy while playing", () => {
    expect(computeArtworkHaloFrame(0, true)).toEqual({
      opacity: 0.38,
      scale: 1.01,
    });
    expect(computeArtworkHaloFrame(1, true)).toEqual({
      opacity: 0.78,
      scale: 1.13,
    });
  });
});
