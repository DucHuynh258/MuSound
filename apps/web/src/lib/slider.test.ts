import { describe, expect, it } from "vitest";
import { clamp01, getRatioFromClientX } from "./slider";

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
});
