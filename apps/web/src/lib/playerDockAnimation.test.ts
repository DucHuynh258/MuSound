import { describe, expect, it } from "vitest";
import {
  PLAYER_DOCK_ENTER_MS,
  PLAYER_DOCK_EXIT_MS,
  PLAYER_DOCK_PULSE_DELAY_MS,
  buildPlayerDockCssVars,
  computeArtworkFlightGeometry,
  computeControlsFlightGeometry,
  computePlayerDockMetrics,
  computeTitleFlightGeometry,
  invertDockTransformRect,
  scaleRectAroundCenter,
  setPlayerDockTargetHidden,
  translateRect,
  unionRects,
} from "./playerDockAnimation";

describe("computePlayerDockMetrics", () => {
  it("computes exact uniform dock metrics for desktop NowPlayingBar", () => {
    const metrics = computePlayerDockMetrics(
      { left: 336, top: 804, width: 1024, height: 80 },
      { width: 1440, height: 900 },
      16
    );

    expect(metrics).not.toBeNull();
    expect(metrics?.originX).toBe(848);
    expect(metrics?.originY).toBe(844);
    expect(metrics?.translateX).toBe(128);
    expect(metrics?.translateY).toBe(394);
    expect(metrics?.scale).toBeCloseTo(1024 / 1440, 4);
    expect(metrics?.insetX).toBe(0);
    expect(metrics?.insetY).toBeCloseTo((900 - 80 / (1024 / 1440)) / 2, 1);
    expect(metrics?.borderRadius).toBeCloseTo(16 / (1024 / 1440), 1);

    if (metrics) {
      expect((1440 - 2 * metrics.insetX) * metrics.scale).toBeCloseTo(1024, 1);
      expect((900 - 2 * metrics.insetY) * metrics.scale).toBeCloseTo(80, 1);
      expect(metrics.borderRadius * metrics.scale).toBeCloseTo(16, 1);
    }
  });

  it("computes smooth pill silhouette metrics for mobile expanded mini player with Infinity or large radius", () => {
    for (const radius of [Number.POSITIVE_INFINITY, 9999]) {
      const metrics = computePlayerDockMetrics(
        { left: 16, top: 712, width: 358, height: 52 },
        { width: 390, height: 844 },
        radius
      );

      expect(metrics).not.toBeNull();
      expect(metrics?.originX).toBe(195);
      expect(metrics?.originY).toBe(738);
      expect(metrics?.scale).toBeCloseTo(358 / 390, 4);
      expect(metrics?.insetX).toBe(0);
      expect(metrics?.borderRadius).toBe(44);

      if (metrics) {
        expect((390 - 2 * metrics.insetX) * metrics.scale).toBeCloseTo(358, 1);
        expect((844 - 2 * metrics.insetY) * metrics.scale).toBeCloseTo(52, 1);
        expect(Math.min(metrics.borderRadius * metrics.scale, 26)).toBeCloseTo(26, 1);
      }
    }
  });

  it("computes smooth pill silhouette metrics for mobile collapsed mini player with Infinity or large radius", () => {
    for (const radius of [Number.POSITIVE_INFINITY, 9999]) {
      const metrics = computePlayerDockMetrics(
        { left: 78, top: 780, width: 234, height: 52 },
        { width: 390, height: 844 },
        radius
      );

      expect(metrics).not.toBeNull();
      expect(metrics?.originX).toBe(195);
      expect(metrics?.originY).toBe(806);
      expect(metrics?.scale).toBeCloseTo(234 / 390, 4);
      expect(metrics?.insetX).toBe(0);
      expect(metrics?.borderRadius).toBe(44);

      if (metrics) {
        expect((390 - 2 * metrics.insetX) * metrics.scale).toBeCloseTo(234, 1);
        expect((844 - 2 * metrics.insetY) * metrics.scale).toBeCloseTo(52, 1);
        expect(Math.min(metrics.borderRadius * metrics.scale, 26)).toBeCloseTo(26, 1);
      }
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

  it("returns desktop and mobile bar clip-path fallbacks when metrics are null", () => {
    expect(buildPlayerDockCssVars(null, "desktop")).toEqual({
      "--np-dock-transform": "translate3d(8vw, 42vh, 0) scale(0.72)",
      "--np-dock-clip": "inset(43% 0px round 22px)",
    });
    expect(buildPlayerDockCssVars(null, "mobile")).toEqual({
      "--np-dock-transform": "translate3d(0px, 38vh, 0) scale(0.92)",
      "--np-dock-clip": "inset(44% 0px round 44px)",
    });
  });
});

describe("setPlayerDockTargetHidden", () => {
  it("handles missing document safely in SSR/node environments and exports tuned timing", () => {
    expect(() => setPlayerDockTargetHidden("desktop", true)).not.toThrow();
    expect(() => setPlayerDockTargetHidden("mobile", false)).not.toThrow();
    expect(PLAYER_DOCK_ENTER_MS).toBe(400);
    expect(PLAYER_DOCK_EXIT_MS).toBe(380);
    expect(PLAYER_DOCK_PULSE_DELAY_MS).toBe(280);
  });
});

describe("invertDockTransformRect", () => {
  it("recovers the open-state rect for a mobile portrait transformed sheet", () => {
    const viewport = { width: 390, height: 844 };
    const metrics = computePlayerDockMetrics(
      { left: 16, top: 712, width: 358, height: 52 },
      viewport,
      Number.POSITIVE_INFINITY
    );
    expect(metrics).not.toBeNull();
    if (!metrics) {
      return;
    }

    const openRect = { left: 37, top: 120, width: 316, height: 316 };
    const cx = viewport.width / 2;
    const cy = viewport.height / 2;
    const closedRect = {
      left: cx + (openRect.left - cx) * metrics.scale + metrics.translateX,
      top: cy + (openRect.top - cy) * metrics.scale + metrics.translateY,
      width: openRect.width * metrics.scale,
      height: openRect.height * metrics.scale,
    };

    const inverted = invertDockTransformRect(closedRect, metrics, viewport);
    expect(inverted).not.toBeNull();
    expect(inverted?.left).toBeCloseTo(openRect.left, 1);
    expect(inverted?.top).toBeCloseTo(openRect.top, 1);
    expect(inverted?.width).toBeCloseTo(openRect.width, 1);
    expect(inverted?.height).toBeCloseTo(openRect.height, 1);
  });

  it("recovers the open-state rect for a desktop shifted panel", () => {
    const viewport = { width: 1440, height: 900 };
    const metrics = computePlayerDockMetrics(
      { left: 336, top: 804, width: 1024, height: 80 },
      viewport,
      16
    );
    expect(metrics).not.toBeNull();
    if (!metrics) {
      return;
    }

    const openRect = { left: 295, top: 210, width: 380, height: 380 };
    const cx = viewport.width / 2;
    const cy = viewport.height / 2;
    const closedRect = {
      left: cx + (openRect.left - cx) * metrics.scale + metrics.translateX,
      top: cy + (openRect.top - cy) * metrics.scale + metrics.translateY,
      width: openRect.width * metrics.scale,
      height: openRect.height * metrics.scale,
    };

    const inverted = invertDockTransformRect(closedRect, metrics, viewport);
    expect(inverted).not.toBeNull();
    expect(inverted?.left).toBeCloseTo(openRect.left, 1);
    expect(inverted?.top).toBeCloseTo(openRect.top, 1);
    expect(inverted?.width).toBeCloseTo(openRect.width, 1);
    expect(inverted?.height).toBeCloseTo(openRect.height, 1);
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

describe("computeControlsFlightGeometry", () => {
  it("glides controls from sheet transport row down into mini player slot on exit", () => {
    const geometry = computeControlsFlightGeometry(
      { left: 163, top: 600, width: 148, height: 64 },
      { left: 284, top: 716, width: 84, height: 44 },
      { direction: "exit" }
    );

    expect(geometry).not.toBeNull();
    expect(geometry?.width).toBe(84);
    expect(geometry?.height).toBe(44);
    expect(geometry?.startTransform).toBe("translate3d(195px, 610px, 0) scale(1.24)");
    expect(geometry?.endTransform).toBe("translate3d(284px, 716px, 0) scale(1)");
  });
});
