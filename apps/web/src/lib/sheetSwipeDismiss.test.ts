import { describe, expect, it } from "vitest";
import {
  classifySwipeLock,
  computeSheetSwipeFrame,
  computeSwipeVelocityY,
  shouldDismissSheetSwipe,
} from "./sheetSwipeDismiss";

describe("classifySwipeLock", () => {
  it("stays pending while movement is within activation slop", () => {
    expect(classifySwipeLock(2, 4)).toBe("pending");
    expect(classifySwipeLock(-5, -5)).toBe("pending");
  });

  it("locks into dismiss for downward vertical movement", () => {
    expect(classifySwipeLock(2, 8)).toBe("dismiss");
    expect(classifySwipeLock(-4, 12)).toBe("dismiss");
  });

  it("cancels for upward or horizontal movement", () => {
    expect(classifySwipeLock(0, -8)).toBe("cancel");
    expect(classifySwipeLock(10, 4)).toBe("cancel");
    expect(classifySwipeLock(9, 9)).toBe("cancel");
  });
});

describe("computeSheetSwipeFrame", () => {
  it("clamps negative offsets to 0 and computes scale + rounded clip-path", () => {
    expect(computeSheetSwipeFrame(-20, 800)).toEqual({
      offsetY: 0,
      scale: 1,
      borderRadiusPx: 0,
      transform: "translate3d(0px, 0px, 0) scale(1)",
      clipPath: "inset(0px 0px 0px 0px round 0px)",
    });

    const mid = computeSheetSwipeFrame(220, 800);
    expect(mid.offsetY).toBe(220);
    expect(mid.scale).toBe(0.98);
    expect(mid.borderRadiusPx).toBe(17);
    expect(mid.transform).toBe("translate3d(0px, 220px, 0) scale(0.98)");
    expect(mid.clipPath).toBe("inset(0px 0px 0px 0px round 17px)");
  });

  it("omits scale and corner radius distortion under reduced motion", () => {
    expect(computeSheetSwipeFrame(100, 800, true)).toEqual({
      offsetY: 100,
      scale: 1,
      borderRadiusPx: 0,
      transform: "translate3d(0px, 100px, 0)",
      clipPath: "inset(0px 0px 0px 0px round 0px)",
    });
  });
});

describe("computeSwipeVelocityY", () => {
  it("measures recent downward velocity within the trailing 100ms window", () => {
    const velocity = computeSwipeVelocityY(
      [
        { y: 0, t: 0 },
        { y: 20, t: 110 },
        { y: 80, t: 160 },
      ],
      170
    );

    expect(velocity).toBe(1.2);
  });

  it("returns 0 when the user paused before releasing", () => {
    const velocity = computeSwipeVelocityY(
      [
        { y: 0, t: 0 },
        { y: 120, t: 50 },
      ],
      260
    );

    expect(velocity).toBe(0);
  });
});

describe("shouldDismissSheetSwipe", () => {
  it("dismisses when dragged past the distance threshold", () => {
    expect(shouldDismissSheetSwipe(140, 0, 800)).toBe(true);
    expect(shouldDismissSheetSwipe(120, 0, 600)).toBe(true);
    expect(shouldDismissSheetSwipe(80, 0, 800)).toBe(false);
  });

  it("dismisses on a fast downward flick past minimum travel", () => {
    expect(shouldDismissSheetSwipe(32, 0.7, 800)).toBe(true);
    expect(shouldDismissSheetSwipe(12, 0.9, 800)).toBe(false);
    expect(shouldDismissSheetSwipe(32, -0.5, 800)).toBe(false);
  });
});
