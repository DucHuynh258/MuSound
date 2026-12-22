import { describe, expect, it } from "vitest";
import {
  PLAYER_DOCK_PULSE_DELAY_MS,
  buildPlayerDockCssVars,
  computePlayerDockMetrics,
  setPlayerDockTargetHidden,
} from "./playerDockAnimation";

describe("computePlayerDockMetrics", () => {
  it("computes exact uniform dock metrics including origin for desktop widescreen", () => {
    const metrics = computePlayerDockMetrics(
      { left: 312, top: 826, width: 40, height: 40 },
      { width: 1440, height: 900 },
      8
    );

    expect(metrics).not.toBeNull();
    expect(metrics?.originX).toBe(332);
    expect(metrics?.originY).toBe(846);
    expect(metrics?.translateX).toBe(-388);
    expect(metrics?.translateY).toBe(396);
    expect(metrics?.scale).toBeCloseTo(40 / 900, 4);
    expect(metrics?.insetX).toBe(270);
    expect(metrics?.insetY).toBe(0);
    expect(metrics?.borderRadius).toBe(180);

    if (metrics) {
      expect((1440 - 2 * metrics.insetX) * metrics.scale).toBeCloseTo(40, 1);
      expect((900 - 2 * metrics.insetY) * metrics.scale).toBeCloseTo(40, 1);
      expect(metrics.borderRadius * metrics.scale).toBeCloseTo(8, 1);
    }
  });

  it("computes exact uniform dock metrics including origin for mobile portrait", () => {
    const metrics = computePlayerDockMetrics(
      { left: 24, top: 724, width: 40, height: 40 },
      { width: 390, height: 844 },
      8
    );

    expect(metrics).not.toBeNull();
    expect(metrics?.originX).toBe(44);
    expect(metrics?.originY).toBe(744);
    expect(metrics?.insetX).toBe(0);
    expect(metrics?.insetY).toBe(227);
    expect(metrics?.scale).toBeCloseTo(40 / 390, 4);

    if (metrics) {
      expect((390 - 2 * metrics.insetX) * metrics.scale).toBeCloseTo(40, 1);
      expect((844 - 2 * metrics.insetY) * metrics.scale).toBeCloseTo(40, 1);
      expect(metrics.borderRadius * metrics.scale).toBeCloseTo(8, 1);
    }
  });

  it("clamps overly large border radius to half of the unscaled target dimension", () => {
    const metrics = computePlayerDockMetrics(
      { left: 100, top: 700, width: 40, height: 40 },
      { width: 1000, height: 800 },
      999
    );

    expect(metrics).not.toBeNull();
    // scale = 40/800 = 0.05 -> unscaled box = 800x800 -> max radius = 400
    expect(metrics?.borderRadius).toBe(400);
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
  it("builds center-to-center transform and square rounded clip-path for desktop", () => {
    const vars = buildPlayerDockCssVars(
      {
        originX: 332,
        originY: 846,
        translateX: -388,
        translateY: 396,
        scale: 0.0444,
        insetX: 270,
        insetY: 0,
        borderRadius: 180,
      },
      "desktop"
    );

    expect(vars).toEqual({
      "--np-dock-transform": "translate3d(-388px, 396px, 0) scale(0.0444)",
      "--np-dock-clip": "inset(0px 270px round 180px)",
    });
    expect(vars).not.toHaveProperty("--np-dock-origin");
  });

  it("builds center-to-center transform and square rounded clip-path for mobile", () => {
    const vars = buildPlayerDockCssVars(
      {
        originX: 44,
        originY: 744,
        translateX: -151,
        translateY: 322,
        scale: 0.1026,
        insetX: 0,
        insetY: 227,
        borderRadius: 78,
      },
      "mobile"
    );

    expect(vars).toEqual({
      "--np-dock-transform": "translate3d(-151px, 322px, 0) scale(0.1026)",
      "--np-dock-clip": "inset(227px 0px round 78px)",
    });
    expect(vars).not.toHaveProperty("--np-dock-origin");
  });

  it("returns desktop and mobile square clip-path fallbacks when metrics are null", () => {
    expect(buildPlayerDockCssVars(null, "desktop")).toEqual({
      "--np-dock-transform": "translate3d(-28vw, 40vh, 0) scale(0.08)",
      "--np-dock-clip": "inset(0px 200px round 100px)",
    });
    expect(buildPlayerDockCssVars(null, "mobile")).toEqual({
      "--np-dock-transform": "translate3d(-34vw, 38vh, 0) scale(0.12)",
      "--np-dock-clip": "inset(160px 0px round 64px)",
    });
  });
});

describe("setPlayerDockTargetHidden", () => {
  it("handles missing document safely in SSR/node environments", () => {
    expect(() => setPlayerDockTargetHidden("desktop", true)).not.toThrow();
    expect(() => setPlayerDockTargetHidden("mobile", false)).not.toThrow();
    expect(PLAYER_DOCK_PULSE_DELAY_MS).toBe(330);
  });
});
