import { describe, expect, it } from "vitest";
import { computeArtworkMorphMetrics } from "./mobilePlayerMorph";

describe("computeArtworkMorphMetrics", () => {
  it("computes center-to-center translation, scale, and compensated radius for mobile hero -> mini", () => {
    const heroBox = { left: 35, top: 60, width: 320, height: 320 };
    const miniBox = { left: 20, top: 4, width: 48, height: 48 };

    const metrics = computeArtworkMorphMetrics(heroBox, miniBox, 8);

    expect(metrics).toEqual({
      dx: -151,
      dy: -192,
      scale: 0.15,
      miniBorderRadiusPx: 53.33,
    });
  });

  it("returns identity transform for equal-sized overlapping boxes", () => {
    const box = { left: 24, top: 32, width: 200, height: 200 };

    expect(computeArtworkMorphMetrics(box, box, 8)).toEqual({
      dx: 0,
      dy: 0,
      scale: 1,
      miniBorderRadiusPx: 8,
    });
  });

  it("returns null for zero, negative, or non-finite dimensions", () => {
    const valid = { left: 0, top: 0, width: 300, height: 300 };

    expect(computeArtworkMorphMetrics({ left: 0, top: 0, width: 0, height: 300 }, valid)).toBeNull();
    expect(computeArtworkMorphMetrics(valid, { left: 0, top: 0, width: -10, height: 48 })).toBeNull();
    expect(
      computeArtworkMorphMetrics({ left: Number.NaN, top: 0, width: 300, height: 300 }, valid)
    ).toBeNull();
    expect(
      computeArtworkMorphMetrics(valid, { left: 0, top: 0, width: 48, height: Number.POSITIVE_INFINITY })
    ).toBeNull();
  });

  it("clamps compensated border radius so it never exceeds half the hero width", () => {
    const heroBox = { left: 50, top: 100, width: 320, height: 320 };
    const miniBox = { left: 20, top: 4, width: 16, height: 16 };

    const metrics = computeArtworkMorphMetrics(heroBox, miniBox, 12);

    expect(metrics).toEqual({
      dx: -182,
      dy: -248,
      scale: 0.05,
      miniBorderRadiusPx: 160,
    });
  });

  it("falls back to 8px target radius when radius argument is negative or non-finite", () => {
    const heroBox = { left: 0, top: 0, width: 200, height: 200 };
    const miniBox = { left: 0, top: 0, width: 50, height: 50 };

    expect(computeArtworkMorphMetrics(heroBox, miniBox, -4)).toEqual({
      dx: -75,
      dy: -75,
      scale: 0.25,
      miniBorderRadiusPx: 32,
    });
    expect(computeArtworkMorphMetrics(heroBox, miniBox, Number.NaN)).toEqual({
      dx: -75,
      dy: -75,
      scale: 0.25,
      miniBorderRadiusPx: 32,
    });
  });
});
