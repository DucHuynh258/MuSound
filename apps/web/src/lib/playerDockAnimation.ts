export const PLAYER_DOCK_ENTER_MS = 420;
export const PLAYER_DOCK_EXIT_MS = 400;
export const PLAYER_DOCK_PULSE_DELAY_MS = 330;

export type PlayerDockTarget = "desktop" | "mobile";

export interface RectLike {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface ViewportLike {
  width: number;
  height: number;
}

export interface PlayerDockMetrics {
  originX: number;
  originY: number;
  translateX: number;
  translateY: number;
  scale: number;
  insetX: number;
  insetY: number;
  borderRadius: number;
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function isFiniteRect(rect: RectLike): boolean {
  return (
    Number.isFinite(rect.left) &&
    Number.isFinite(rect.top) &&
    Number.isFinite(rect.width) &&
    Number.isFinite(rect.height) &&
    rect.width > 0 &&
    rect.height > 0
  );
}

function isFiniteViewport(viewport: ViewportLike): boolean {
  return (
    Number.isFinite(viewport.width) &&
    Number.isFinite(viewport.height) &&
    viewport.width > 0 &&
    viewport.height > 0
  );
}

export function computePlayerDockMetrics(
  targetRect: RectLike,
  viewport: ViewportLike,
  targetBorderRadius = 8
): PlayerDockMetrics | null {
  if (!isFiniteRect(targetRect) || !isFiniteViewport(viewport)) {
    return null;
  }

  const targetCenterX = targetRect.left + targetRect.width / 2;
  const targetCenterY = targetRect.top + targetRect.height / 2;
  const viewportCenterX = viewport.width / 2;
  const viewportCenterY = viewport.height / 2;

  const scale = Math.min(
    1,
    Math.max(targetRect.width / viewport.width, targetRect.height / viewport.height)
  );
  if (scale <= 0 || !Number.isFinite(scale)) {
    return null;
  }

  const translateX = targetCenterX - viewportCenterX;
  const translateY = targetCenterY - viewportCenterY;

  const unscaledTargetW = targetRect.width / scale;
  const unscaledTargetH = targetRect.height / scale;
  const insetX = Math.max(0, (viewport.width - unscaledTargetW) / 2);
  const insetY = Math.max(0, (viewport.height - unscaledTargetH) / 2);

  const safeRadius =
    Number.isFinite(targetBorderRadius) && targetBorderRadius >= 0
      ? targetBorderRadius
      : 8;
  const maxUnscaledRadius = Math.min(unscaledTargetW, unscaledTargetH) / 2;
  const borderRadius = Math.min(safeRadius / scale, maxUnscaledRadius);

  return {
    originX: roundTo(targetCenterX, 2),
    originY: roundTo(targetCenterY, 2),
    translateX: roundTo(translateX, 2),
    translateY: roundTo(translateY, 2),
    scale: roundTo(scale, 4),
    insetX: roundTo(insetX, 2),
    insetY: roundTo(insetY, 2),
    borderRadius: roundTo(borderRadius, 2),
  };
}

export function buildPlayerDockCssVars(
  metrics: PlayerDockMetrics | null,
  fallback: PlayerDockTarget
): Record<string, string> {
  if (metrics) {
    return {
      "--np-dock-transform": `translate3d(${metrics.translateX}px, ${metrics.translateY}px, 0) scale(${metrics.scale})`,
      "--np-dock-clip": `inset(${metrics.insetY}px ${metrics.insetX}px round ${metrics.borderRadius}px)`,
    };
  }

  if (fallback === "mobile") {
    return {
      "--np-dock-transform": "translate3d(-34vw, 38vh, 0) scale(0.12)",
      "--np-dock-clip": "inset(160px 0px round 64px)",
    };
  }

  return {
    "--np-dock-transform": "translate3d(-28vw, 40vh, 0) scale(0.08)",
    "--np-dock-clip": "inset(0px 200px round 100px)",
  };
}

export function measurePlayerDockTarget(
  target: PlayerDockTarget
): PlayerDockMetrics | null {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return null;
  }

  const el = document.querySelector<HTMLElement>(
    `[data-player-dock-target="${target}"]`
  );
  if (!el) {
    return null;
  }

  const rect = el.getBoundingClientRect();
  const parsedRadius = Number.parseFloat(
    window.getComputedStyle(el).borderTopLeftRadius
  );
  const borderRadius = Number.isFinite(parsedRadius) ? parsedRadius : 8;

  return computePlayerDockMetrics(
    rect,
    { width: window.innerWidth, height: window.innerHeight },
    borderRadius
  );
}

export function setPlayerDockTargetHidden(
  target: PlayerDockTarget,
  hidden: boolean
): void {
  if (typeof document === "undefined") {
    return;
  }
  const el = document.querySelector<HTMLElement>(
    `[data-player-dock-target="${target}"]`
  );
  if (!el) {
    return;
  }
  if (hidden) {
    el.setAttribute("data-dock-hidden", "true");
  } else {
    el.removeAttribute("data-dock-hidden");
  }
}

export function triggerPlayerDockLandingPulse(target: PlayerDockTarget): void {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return;
  }
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) {
    return;
  }

  const el = document.querySelector<HTMLElement>(
    `[data-player-dock-target="${target}"]`
  );
  if (!el || typeof el.animate !== "function") {
    return;
  }

  el.animate(
    [
      { opacity: 0, transform: "scale(0.92)" },
      { opacity: 1, transform: "scale(1.04)", offset: 0.45 },
      { opacity: 1, transform: "scale(1)" },
    ],
    {
      duration: 220,
      easing: "cubic-bezier(0.22, 1, 0.36, 1)",
    }
  );
}
