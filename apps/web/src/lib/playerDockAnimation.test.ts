import { describe, expect, it } from "vitest";
import {
  PLAYER_DOCK_ENTER_MS,
  PLAYER_DOCK_EXIT_MS,
  PLAYER_DOCK_PULSE_DELAY_MS,
  buildPlayerDockCssVars,
  computeArtworkFlightGeometry,
  computeButtonFlightGeometry,
  computePlayerDockMetrics,
  computeShellFlightGeometry,
  computeTitleFlightGeometry,
  parseClipPathRoundRadius,
  resolveDockEasing,
  scaleRectAroundCenter,
  setPlayerDockTargetHidden,
  translateRect,
  unionRects,
} from "./playerDockAnimation";

describe("computePlayerDockMetrics", () => {
  it("computes exact 4-edge insets for desktop NowPlayingBar", () => {
    const metrics = computePlayerDockMetrics(
      { left: 336, top: 804, width: 1024, height: 80 },
      { width: 1440, height: 900 },
      16
    );

    expect(metrics).toEqual({
      originX: 848,
      originY: 844,
      insetTop: 804,
      insetRight: 80,
      insetBottom: 16,
      insetLeft: 336,
      borderRadius: 16,
    });
  });

  it("computes smooth pill 4-edge insets for mobile expanded mini player with Infinity or large radius", () => {
    for (const radius of [Number.POSITIVE_INFINITY, 9999]) {
      const metrics = computePlayerDockMetrics(
        { left: 16, top: 712, width: 358, height: 52 },
        { width: 390, height: 844 },
        radius
      );

      expect(metrics).toEqual({
        originX: 195,
        originY: 738,
        insetTop: 712,
        insetRight: 16,
        insetBottom: 80,
        insetLeft: 16,
        borderRadius: 36,
      });
    }
  });

  it("computes smooth pill 4-edge insets for mobile collapsed mini player with Infinity or large radius", () => {
    for (const radius of [Number.POSITIVE_INFINITY, 9999]) {
      const metrics = computePlayerDockMetrics(
        { left: 78, top: 780, width: 234, height: 52 },
        { width: 390, height: 844 },
        radius
      );

      expect(metrics).toEqual({
        originX: 195,
        originY: 806,
        insetTop: 780,
        insetRight: 78,
        insetBottom: 12,
        insetLeft: 78,
        borderRadius: 36,
      });
    }
  });

  it("clamps overly large border radius cleanly for small pill targets", () => {
    const metrics = computePlayerDockMetrics(
      { left: 100, top: 700, width: 40, height: 40 },
      { width: 1000, height: 800 },
      999
    );

    expect(metrics?.borderRadius).toBe(20);
  });

  it("returns null for zero, negative, or non-finite rect or viewport values", () => {
    expect(
      computePlayerDockMetrics(
        { left: 0, top: 0, width: 0, height: 40 },
        { width: 1440, height: 900 }
      )
    ).toBeNull();
    expect(
      computePlayerDockMetrics(
        { left: 0, top: 0, width: 40, height: -10 },
        { width: 1440, height: 900 }
      )
    ).toBeNull();
    expect(
      computePlayerDockMetrics(
        { left: 0, top: 0, width: 40, height: 40 },
        { width: 0, height: 900 }
      )
    ).toBeNull();
    expect(
      computePlayerDockMetrics(
        { left: Number.NaN, top: 0, width: 40, height: 40 },
        { width: 1440, height: 900 }
      )
    ).toBeNull();
    expect(
      computePlayerDockMetrics(
        { left: 0, top: 0, width: 40, height: 40 },
        { width: 1440, height: Number.POSITIVE_INFINITY }
      )
    ).toBeNull();
  });
});

describe("buildPlayerDockCssVars", () => {
  it("builds pure 4-edge clip-path CSS var without transform for desktop", () => {
    const vars = buildPlayerDockCssVars(
      {
        originX: 848,
        originY: 844,
        insetTop: 804,
        insetRight: 80,
        insetBottom: 16,
        insetLeft: 336,
        borderRadius: 16,
      },
      "desktop"
    );

    expect(vars).toEqual({
      "--np-dock-clip": "inset(804px 80px 16px 336px round 16px)",
    });
    expect(vars).not.toHaveProperty("--np-dock-transform");
  });

  it("builds pure 4-edge clip-path CSS var without transform for mobile", () => {
    const vars = buildPlayerDockCssVars(
      {
        originX: 195,
        originY: 738,
        insetTop: 712,
        insetRight: 16,
        insetBottom: 80,
        insetLeft: 16,
        borderRadius: 36,
      },
      "mobile"
    );

    expect(vars).toEqual({
      "--np-dock-clip": "inset(712px 16px 80px 16px round 36px)",
    });
    expect(vars).not.toHaveProperty("--np-dock-transform");
  });

  it("returns desktop and mobile 4-edge fallbacks when metrics are null", () => {
    expect(buildPlayerDockCssVars(null, "desktop")).toEqual({
      "--np-dock-clip": "inset(804px 80px 16px 336px round 16px)",
    });
    expect(buildPlayerDockCssVars(null, "mobile")).toEqual({
      "--np-dock-clip": "inset(712px 16px 80px 16px round 36px)",
    });
  });
});

describe("resolveDockEasing", () => {
  it("uses the unified Apple sheet curve for both enter and exit", () => {
    expect(resolveDockEasing("enter")).toBe("cubic-bezier(0.32, 0.72, 0, 1)");
    expect(resolveDockEasing("exit")).toBe("cubic-bezier(0.32, 0.72, 0, 1)");
  });
});

describe("setPlayerDockTargetHidden", () => {
  it("handles missing document safely in SSR/node environments and exports video-matched timing", () => {
    expect(() => setPlayerDockTargetHidden("desktop", true)).not.toThrow();
    expect(() => setPlayerDockTargetHidden("mobile", false)).not.toThrow();
    expect(PLAYER_DOCK_ENTER_MS).toBe(400);
    expect(PLAYER_DOCK_EXIT_MS).toBe(380);
    expect(PLAYER_DOCK_PULSE_DELAY_MS).toBe(280);
  });
});

describe("computeArtworkFlightGeometry", () => {
  it("computes high-res enter geometry from mini thumbnail to hero artwork", () => {
    const geometry = computeArtworkFlightGeometry(
      { left: 34, top: 720, width: 36, height: 36 },
      { left: 37, top: 120, width: 316, height: 316 },
      { fromRadiusPx: 8, toRadiusPx: 16, direction: "enter" }
    );

    expect(geometry).not.toBeNull();
    if (!geometry) {
      return;
    }
    expect(geometry.baseSize).toBe(316);
    const startScale = 36 / 316;
    expect(geometry.startRadiusPx * startScale).toBeCloseTo(8, 1);
    expect(geometry.endRadiusPx).toBe(16);
    expect(geometry.startTransform).toBe(
      `translate3d(${34 + 18 - 158}px, ${720 + 18 - 158}px, 0) scale(${Math.round(startScale * 10000) / 10000})`
    );
    expect(geometry.endTransform).toBe("translate3d(37px, 120px, 0) scale(1)");
    expect(geometry.startShadow).toBe("0 4px 14px rgba(0, 0, 0, 0.28)");
    expect(geometry.endShadow).toBe("0 24px 60px rgba(0, 0, 0, 0.56)");
  });

  it("computes high-res exit geometry from hero artwork to mini thumbnail", () => {
    const geometry = computeArtworkFlightGeometry(
      { left: 295, top: 210, width: 380, height: 380 },
      { left: 224, top: 824, width: 40, height: 40 },
      { fromRadiusPx: 16, toRadiusPx: 8, direction: "exit" }
    );

    expect(geometry).not.toBeNull();
    if (!geometry) {
      return;
    }
    expect(geometry.baseSize).toBe(380);
    const endScale = 40 / 380;
    expect(geometry.startRadiusPx).toBe(16);
    expect(geometry.endRadiusPx * endScale).toBeCloseTo(8, 1);
    expect(geometry.startTransform).toBe("translate3d(295px, 210px, 0) scale(1)");
    expect(geometry.endTransform).toBe(
      `translate3d(${224 + 20 - 190}px, ${824 + 20 - 190}px, 0) scale(${Math.round(endScale * 10000) / 10000})`
    );
    expect(geometry.startShadow).toBe("0 24px 60px rgba(0, 0, 0, 0.56)");
    expect(geometry.endShadow).toBe("0 4px 14px rgba(0, 0, 0, 0.28)");
  });
});

describe("rect transform helpers", () => {
  it("scales a rect around its center", () => {
    expect(
      scaleRectAroundCenter({ left: 100, top: 200, width: 100, height: 100 }, 0.8)
    ).toEqual({ left: 110, top: 210, width: 80, height: 80 });
  });

  it("translates a rect without altering dimensions", () => {
    expect(
      translateRect({ left: 100, top: 200, width: 120, height: 80 }, -20, 15)
    ).toEqual({ left: 80, top: 215, width: 120, height: 80 });
  });

  it("unions two rects into their bounding box", () => {
    expect(
      unionRects(
        { left: 100, top: 500, width: 64, height: 64 },
        { left: 200, top: 508, width: 48, height: 48 }
      )
    ).toEqual({ left: 100, top: 500, width: 148, height: 64 });
  });
});

describe("computeTitleFlightGeometry", () => {
  it("shrinks title from hero font size into mini title slot on exit", () => {
    const geometry = computeTitleFlightGeometry(
      { left: 24, top: 480, width: 280, height: 26 },
      { left: 78, top: 720, width: 170, height: 18 },
      { fromFontPx: 20, toFontPx: 13.5, direction: "exit", miniTextColor: "rgb(255, 255, 255)" }
    );

    expect(geometry).not.toBeNull();
    expect(geometry?.fontSizePx).toBe(20);
    expect(geometry?.startTransform).toBe("translate3d(24px, 480px, 0) scale(1)");
    expect(geometry?.endTransform).toBe("translate3d(78px, 716px, 0) scale(0.675)");
    expect(geometry?.startColor).toBe("#ffffff");
    expect(geometry?.endColor).toBe("rgb(255, 255, 255)");
  });

  it("expands title from mini slot into hero heading on enter", () => {
    const geometry = computeTitleFlightGeometry(
      { left: 78, top: 720, width: 170, height: 18 },
      { left: 24, top: 480, width: 280, height: 26 },
      { fromFontPx: 13.5, toFontPx: 20, direction: "enter", miniTextColor: "rgb(0, 0, 0)" }
    );

    expect(geometry).not.toBeNull();
    expect(geometry?.startTransform).toBe("translate3d(78px, 716px, 0) scale(0.675)");
    expect(geometry?.endTransform).toBe("translate3d(24px, 480px, 0) scale(1)");
    expect(geometry?.startColor).toBe("rgb(0, 0, 0)");
    expect(geometry?.endColor).toBe("#ffffff");
  });
});

describe("computeButtonFlightGeometry", () => {
  it("blooms the Play red circle center-to-center from mini button to hero button on enter", () => {
    const geometry = computeButtonFlightGeometry(
      { left: 284, top: 716, width: 44, height: 44 },
      { left: 163, top: 641, width: 64, height: 64 },
      { direction: "enter", accentBg: "rgb(214, 26, 64)" }
    );

    expect(geometry).toEqual({
      width: 64,
      height: 64,
      startTransform: "translate3d(274px, 706px, 0) scale(0.6875)",
      endTransform: "translate3d(163px, 641px, 0) scale(1)",
      startBg: "rgba(214, 26, 64, 0)",
      endBg: "rgb(214, 26, 64)",
      startOpacity: 1,
      endOpacity: 1,
    });
  });

  it("moves Next button center-to-center from hero slot down to mini slot on exit", () => {
    const geometry = computeButtonFlightGeometry(
      { left: 263, top: 649, width: 48, height: 48 },
      { left: 328, top: 716, width: 40, height: 44 },
      { direction: "exit" }
    );

    expect(geometry).toEqual({
      width: 48,
      height: 48,
      startTransform: "translate3d(263px, 649px, 0) scale(1)",
      endTransform: "translate3d(324px, 714px, 0) scale(0.8333)",
      startBg: "transparent",
      endBg: "transparent",
      startOpacity: 1,
      endOpacity: 1,
    });
  });
});

describe("computeShellFlightGeometry", () => {
  it("expands mobile expanded pill with clamped radius to full viewport on enter", () => {
    expect(
      computeShellFlightGeometry(
        { left: 16, top: 712, width: 358, height: 52 },
        { width: 390, height: 844 },
        { dockRadiusPx: 9999, direction: "enter" }
      )
    ).toEqual({
      startLeft: 16,
      startTop: 712,
      startWidth: 358,
      startHeight: 52,
      startRadiusPx: 26,
      endLeft: 0,
      endTop: 0,
      endWidth: 390,
      endHeight: 844,
      endRadiusPx: 0,
    });
  });

  it("expands mobile collapsed pill to full viewport on enter", () => {
    expect(
      computeShellFlightGeometry(
        { left: 78, top: 780, width: 234, height: 52 },
        { width: 390, height: 844 },
        { dockRadiusPx: 26, direction: "enter" }
      )
    ).toEqual({
      startLeft: 78,
      startTop: 780,
      startWidth: 234,
      startHeight: 52,
      startRadiusPx: 26,
      endLeft: 0,
      endTop: 0,
      endWidth: 390,
      endHeight: 844,
      endRadiusPx: 0,
    });
  });

  it("expands desktop NowPlayingBar to full viewport on enter", () => {
    expect(
      computeShellFlightGeometry(
        { left: 336, top: 804, width: 1024, height: 80 },
        { width: 1440, height: 900 },
        { dockRadiusPx: 16, direction: "enter" }
      )
    ).toEqual({
      startLeft: 336,
      startTop: 804,
      startWidth: 1024,
      startHeight: 80,
      startRadiusPx: 16,
      endLeft: 0,
      endTop: 0,
      endWidth: 1440,
      endHeight: 900,
      endRadiusPx: 0,
    });
  });

  it("reverses start and end geometry for exit", () => {
    expect(
      computeShellFlightGeometry(
        { left: 16, top: 712, width: 358, height: 52 },
        { width: 390, height: 844 },
        { dockRadiusPx: 26, direction: "exit" }
      )
    ).toEqual({
      startLeft: 0,
      startTop: 0,
      startWidth: 390,
      startHeight: 844,
      startRadiusPx: 0,
      endLeft: 16,
      endTop: 712,
      endWidth: 358,
      endHeight: 52,
      endRadiusPx: 26,
    });
  });

  it("starts exit from a custom dragged rect and radius for swipe-down handoff", () => {
    expect(
      computeShellFlightGeometry(
        { left: 16, top: 712, width: 358, height: 52 },
        { width: 390, height: 844 },
        {
          dockRadiusPx: 26,
          direction: "exit",
          fromRect: { left: 8, top: 180, width: 374, height: 810 },
          fromRadiusPx: 18.5,
        }
      )
    ).toEqual({
      startLeft: 8,
      startTop: 180,
      startWidth: 374,
      startHeight: 810,
      startRadiusPx: 18.5,
      endLeft: 16,
      endTop: 712,
      endWidth: 358,
      endHeight: 52,
      endRadiusPx: 26,
    });
  });

  it("returns null for invalid rect or viewport", () => {
    expect(
      computeShellFlightGeometry(
        { left: 0, top: 0, width: 0, height: 52 },
        { width: 390, height: 844 },
        { dockRadiusPx: 26, direction: "enter" }
      )
    ).toBeNull();
    expect(
      computeShellFlightGeometry(
        { left: 16, top: 712, width: 358, height: 52 },
        { width: Number.NaN, height: 844 },
        { dockRadiusPx: 26, direction: "enter" }
      )
    ).toBeNull();
  });
});

describe("parseClipPathRoundRadius", () => {
  it("extracts rounded pixel radius from clip-path inset syntax", () => {
    expect(parseClipPathRoundRadius("inset(0px 0px 0px 0px round 18.5px)")).toBe(18.5);
    expect(parseClipPathRoundRadius("none")).toBe(0);
    expect(parseClipPathRoundRadius("")).toBe(0);
  });
});
