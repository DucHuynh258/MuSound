import { describe, expect, it } from "vitest";
import {
  clamp01,
  computeEdgeStretch,
  getRatioFromClientX,
  getRawRatioFromClientX,
} from "./slider";

function makeElement(left: number, width: number) {
  return {
    getBoundingClientRect: () => ({ left, width }),
  };
}

describe("slider helpers", () => {
  it("clamps ratios safely to [0, 1]", () => {
    expect(clamp01(-0.5)).toBe(0);
    expect(clamp01(0.42)).toBe(0.42);
    expect(clamp01(1.8)).toBe(1);
    expect(clamp01(Number.NaN)).toBe(0);
  });

  it("computes clamped pointer ratio and width from element bounds", () => {
    expect(getRatioFromClientX(makeElement(100, 200), 150)).toEqual({
      ratio: 0.25,
      width: 200,
    });
    expect(getRatioFromClientX(makeElement(100, 200), 40)).toEqual({
      ratio: 0,
      width: 200,
    });
    expect(getRatioFromClientX(makeElement(100, 200), 500)).toEqual({
      ratio: 1,
      width: 200,
    });
    expect(getRatioFromClientX(makeElement(100, 0), 150)).toEqual({
      ratio: 0,
      width: 0,
    });
  });

  it("computes unclamped raw ratio and gentle edge stretch bounds", () => {
    expect(getRawRatioFromClientX(makeElement(100, 200), 50)).toBeCloseTo(-0.25, 4);
    expect(getRawRatioFromClientX(makeElement(100, 200), 350)).toBeCloseTo(1.25, 4);
    expect(getRawRatioFromClientX(makeElement(100, 0), 150)).toBe(0);

    expect(computeEdgeStretch(0.5)).toEqual({ scaleX: 1, origin: "center center" });
    expect(computeEdgeStretch(-0.25)).toEqual({ scaleX: 1.04, origin: "right center" });
    expect(computeEdgeStretch(-2)).toEqual({ scaleX: 1.04, origin: "right center" });
    expect(computeEdgeStretch(1.25)).toEqual({ scaleX: 1.04, origin: "left center" });
    expect(computeEdgeStretch(3)).toEqual({ scaleX: 1.04, origin: "left center" });
  });
});
