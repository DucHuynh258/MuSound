export const PLAYER_DOCK_ENTER_MS = 400;
export const PLAYER_DOCK_EXIT_MS = 380;
export const PLAYER_DOCK_PULSE_DELAY_MS = 280;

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

export interface ArtworkFlightGeometry {
  baseSize: number;
  startTransform: string;
  endTransform: string;
  startRadiusPx: number;
  endRadiusPx: number;
  startShadow: string;
  endShadow: string;
}

export interface TitleFlightGeometry {
  width: number;
  height: number;
  fontSizePx: number;
  startTransform: string;
  endTransform: string;
  startColor: string;
  endColor: string;
}

export interface ControlsFlightGeometry {
  width: number;
  height: number;
  startTransform: string;
  endTransform: string;
  startOpacity: number;
  endOpacity: number;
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
  targetBorderRadius = 16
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

  const maxPhysicalRadius = Math.min(targetRect.width, targetRect.height) / 2;
  const isPillTarget =
    targetBorderRadius === Number.POSITIVE_INFINITY ||
    (Number.isFinite(targetBorderRadius) &&
      targetBorderRadius >= maxPhysicalRadius - 0.5);
  const safeRadius = isPillTarget
    ? maxPhysicalRadius
    : Number.isFinite(targetBorderRadius) && targetBorderRadius >= 0
      ? targetBorderRadius
      : 16;
  const maxUnscaledRadius = Math.min(unscaledTargetW, unscaledTargetH) / 2;
  const exactUnscaledRadius = Math.min(safeRadius / scale, maxUnscaledRadius);
  const borderRadius = isPillTarget
    ? Math.max(exactUnscaledRadius, Math.min(44, unscaledTargetW / 2))
    : exactUnscaledRadius;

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
      "--np-dock-transform": "translate3d(0px, 38vh, 0) scale(0.92)",
      "--np-dock-clip": "inset(44% 0px round 44px)",
    };
  }

  return {
    "--np-dock-transform": "translate3d(8vw, 42vh, 0) scale(0.72)",
    "--np-dock-clip": "inset(43% 0px round 22px)",
  };
}

function readElementBorderRadius(
  el: HTMLElement,
  rect: RectLike,
  fallback: number
): number {
  const rawRadius = window.getComputedStyle(el).borderTopLeftRadius;
  const parsedRadius = Number.parseFloat(rawRadius);
  const maxPhysicalRadius = Math.min(rect.width, rect.height) / 2;
  if (rawRadius.endsWith("%") && Number.isFinite(parsedRadius)) {
    return (parsedRadius / 100) * Math.min(rect.width, rect.height);
  }
  if (Number.isNaN(parsedRadius) || parsedRadius < 0) {
    return fallback;
  }
  return Math.min(parsedRadius, maxPhysicalRadius);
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
  const borderRadius = readElementBorderRadius(el, rect, 16);

  return computePlayerDockMetrics(
    rect,
    { width: window.innerWidth, height: window.innerHeight },
    borderRadius
  );
}

export function invertDockTransformRect(
  rect: RectLike,
  metrics: PlayerDockMetrics | null,
  viewport: ViewportLike
): RectLike | null {
  if (!isFiniteRect(rect)) {
    return null;
  }
  if (!metrics || !isFiniteViewport(viewport) || metrics.scale <= 0 || !Number.isFinite(metrics.scale)) {
    return {
      left: roundTo(rect.left, 2),
      top: roundTo(rect.top, 2),
      width: roundTo(rect.width, 2),
      height: roundTo(rect.height, 2),
    };
  }

  const cx = viewport.width / 2;
  const cy = viewport.height / 2;
  return {
    left: roundTo(cx + (rect.left - cx - metrics.translateX) / metrics.scale, 2),
    top: roundTo(cy + (rect.top - cy - metrics.translateY) / metrics.scale, 2),
    width: roundTo(rect.width / metrics.scale, 2),
    height: roundTo(rect.height / metrics.scale, 2),
  };
}

export function computeArtworkFlightGeometry(
  fromRect: RectLike,
  toRect: RectLike,
  options: {
    fromRadiusPx: number;
    toRadiusPx: number;
    direction: "enter" | "exit";
  }
): ArtworkFlightGeometry | null {
  if (!isFiniteRect(fromRect) || !isFiniteRect(toRect)) {
    return null;
  }

  const baseSize = roundTo(
    Math.max(fromRect.width, fromRect.height, toRect.width, toRect.height),
    2
  );
  if (baseSize <= 0 || !Number.isFinite(baseSize)) {
    return null;
  }

  const startScale = roundTo(fromRect.width / baseSize, 4);
  const endScale = roundTo(toRect.width / baseSize, 4);

  const startTx = roundTo(fromRect.left + fromRect.width / 2 - baseSize / 2, 2);
  const startTy = roundTo(fromRect.top + fromRect.height / 2 - baseSize / 2, 2);
  const endTx = roundTo(toRect.left + toRect.width / 2 - baseSize / 2, 2);
  const endTy = roundTo(toRect.top + toRect.height / 2 - baseSize / 2, 2);

  const safeFromRadius =
    Number.isFinite(options.fromRadiusPx) && options.fromRadiusPx >= 0
      ? options.fromRadiusPx
      : 8;
  const safeToRadius =
    Number.isFinite(options.toRadiusPx) && options.toRadiusPx >= 0
      ? options.toRadiusPx
      : 8;

  const startRadiusPx = roundTo(
    Math.min(baseSize / 2, safeFromRadius / Math.max(startScale, 0.01)),
    2
  );
  const endRadiusPx = roundTo(
    Math.min(baseSize / 2, safeToRadius / Math.max(endScale, 0.01)),
    2
  );

  const heroShadow = "0 24px 60px rgba(0, 0, 0, 0.56)";
  const miniShadow = "0 4px 14px rgba(0, 0, 0, 0.28)";

  return {
    baseSize,
    startTransform: `translate3d(${startTx}px, ${startTy}px, 0) scale(${startScale})`,
    endTransform: `translate3d(${endTx}px, ${endTy}px, 0) scale(${endScale})`,
    startRadiusPx,
    endRadiusPx,
    startShadow: options.direction === "enter" ? miniShadow : heroShadow,
    endShadow: options.direction === "enter" ? heroShadow : miniShadow,
  };
}

export function measurePlayerArtworkTarget(
  target: PlayerDockTarget
): { rect: RectLike; borderRadius: number } | null {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return null;
  }

  const el = document.querySelector<HTMLElement>(
    `[data-player-artwork-target="${target}"]`
  );
  if (!el) {
    return null;
  }

  const rect = el.getBoundingClientRect();
  if (!isFiniteRect(rect)) {
    return null;
  }

  return {
    rect,
    borderRadius: readElementBorderRadius(el, rect, 8),
  };
}

export function setPlayerArtworkTargetHidden(
  target: PlayerDockTarget,
  hidden: boolean
): void {
  if (typeof document === "undefined") {
    return;
  }
  const el = document.querySelector<HTMLElement>(
    `[data-player-artwork-target="${target}"]`
  );
  if (!el) {
    return;
  }
  if (hidden) {
    el.setAttribute("data-artwork-flying", "true");
  } else {
    el.removeAttribute("data-artwork-flying");
  }
}

export function scaleRectAroundCenter(rect: RectLike, scale: number): RectLike {
  if (!isFiniteRect(rect) || !Number.isFinite(scale) || scale <= 0) {
    return rect;
  }
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const width = roundTo(rect.width * scale, 2);
  const height = roundTo(rect.height * scale, 2);
  return {
    left: roundTo(cx - width / 2, 2),
    top: roundTo(cy - height / 2, 2),
    width,
    height,
  };
}

export function translateRect(rect: RectLike, dx: number, dy: number): RectLike {
  if (!isFiniteRect(rect)) {
    return rect;
  }
  const safeDx = Number.isFinite(dx) ? dx : 0;
  const safeDy = Number.isFinite(dy) ? dy : 0;
  return {
    left: roundTo(rect.left + safeDx, 2),
    top: roundTo(rect.top + safeDy, 2),
    width: roundTo(rect.width, 2),
    height: roundTo(rect.height, 2),
  };
}

export function unionRects(a: RectLike, b: RectLike): RectLike {
  const left = Math.min(a.left, b.left);
  const top = Math.min(a.top, b.top);
  const right = Math.max(a.left + a.width, b.left + b.width);
  const bottom = Math.max(a.top + a.height, b.top + b.height);
  return {
    left: roundTo(left, 2),
    top: roundTo(top, 2),
    width: roundTo(Math.max(0, right - left), 2),
    height: roundTo(Math.max(0, bottom - top), 2),
  };
}

export function computeTitleFlightGeometry(
  fromRect: RectLike,
  toRect: RectLike,
  options: {
    fromFontPx: number;
    toFontPx: number;
    direction: "enter" | "exit";
    miniTextColor: string;
  }
): TitleFlightGeometry | null {
  if (!isFiniteRect(fromRect) || !isFiniteRect(toRect)) {
    return null;
  }

  const isEnter = options.direction === "enter";
  const heroRect = isEnter ? toRect : fromRect;
  const miniRect = isEnter ? fromRect : toRect;
  const heroFontPx = Math.max(options.fromFontPx, options.toFontPx);
  const miniFontPx = Math.min(options.fromFontPx, options.toFontPx);
  if (!Number.isFinite(heroFontPx) || heroFontPx <= 0 || !Number.isFinite(miniFontPx) || miniFontPx <= 0) {
    return null;
  }

  const miniScale = roundTo(miniFontPx / heroFontPx, 4);
  const baseWidth = roundTo(Math.max(heroRect.width, miniRect.width / Math.max(miniScale, 0.01)), 2);
  const baseHeight = roundTo(heroRect.height, 2);

  const heroTx = roundTo(heroRect.left, 2);
  const heroTy = roundTo(heroRect.top, 2);
  const miniTx = roundTo(miniRect.left, 2);
  const miniTy = roundTo(miniRect.top + miniRect.height / 2 - baseHeight / 2, 2);

  const heroTransform = `translate3d(${heroTx}px, ${heroTy}px, 0) scale(1)`;
  const miniTransform = `translate3d(${miniTx}px, ${miniTy}px, 0) scale(${miniScale})`;
  const miniColor = options.miniTextColor || "#ffffff";

  return {
    width: baseWidth,
    height: baseHeight,
    fontSizePx: roundTo(heroFontPx, 2),
    startTransform: isEnter ? miniTransform : heroTransform,
    endTransform: isEnter ? heroTransform : miniTransform,
    startColor: isEnter ? miniColor : "#ffffff",
    endColor: isEnter ? "#ffffff" : miniColor,
  };
}

export function computeControlsFlightGeometry(
  fromRect: RectLike,
  toRect: RectLike,
  options: { direction: "enter" | "exit" }
): ControlsFlightGeometry | null {
  if (!isFiniteRect(fromRect) || !isFiniteRect(toRect)) {
    return null;
  }

  const isEnter = options.direction === "enter";
  const heroRect = isEnter ? toRect : fromRect;
  const miniRect = isEnter ? fromRect : toRect;
  const baseW = roundTo(miniRect.width, 2);
  const baseH = roundTo(miniRect.height, 2);

  const heroTx = roundTo(heroRect.left + heroRect.width / 2 - baseW / 2, 2);
  const heroTy = roundTo(heroRect.top + heroRect.height / 2 - baseH / 2, 2);
  const miniTx = roundTo(miniRect.left, 2);
  const miniTy = roundTo(miniRect.top, 2);

  const heroTransform = `translate3d(${heroTx}px, ${heroTy}px, 0) scale(1.24)`;
  const miniTransform = `translate3d(${miniTx}px, ${miniTy}px, 0) scale(1)`;

  return {
    width: baseW,
    height: baseH,
    startTransform: isEnter ? miniTransform : heroTransform,
    endTransform: isEnter ? heroTransform : miniTransform,
    startOpacity: isEnter ? 1 : 0.96,
    endOpacity: isEnter ? 0.96 : 1,
  };
}

export function measurePlayerSharedTarget(
  attr: "data-player-title-target" | "data-player-controls-target",
  target: PlayerDockTarget
): { rect: RectLike; color: string } | null {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return null;
  }
  const el = document.querySelector<HTMLElement>(`[${attr}="${target}"]`);
  if (!el) {
    return null;
  }
  const rect = el.getBoundingClientRect();
  if (!isFiniteRect(rect)) {
    return null;
  }
  return {
    rect,
    color: window.getComputedStyle(el).color || "#ffffff",
  };
}

export function setPlayerSharedTargetsHidden(
  target: PlayerDockTarget,
  hidden: boolean
): void {
  if (typeof document === "undefined") {
    return;
  }
  const attrs = [
    "data-player-artwork-target",
    "data-player-title-target",
    "data-player-controls-target",
  ];
  for (const attr of attrs) {
    const el = document.querySelector<HTMLElement>(`[${attr}="${target}"]`);
    if (!el) {
      continue;
    }
    if (hidden) {
      el.setAttribute("data-shared-flying", "true");
    } else {
      el.removeAttribute("data-shared-flying");
      el.removeAttribute("data-artwork-flying");
    }
  }
}

export function resolveDockEasing(direction: "enter" | "exit"): string {
  return direction === "enter"
    ? "cubic-bezier(0.2, 0.9, 0.28, 1)"
    : "cubic-bezier(0.32, 0.72, 0, 1)";
}

const activeLandingPulses = new Map<PlayerDockTarget, Animation>();

function cancelPlayerDockLandingPulse(target: PlayerDockTarget): void {
  const active = activeLandingPulses.get(target);
  if (!active) {
    return;
  }
  activeLandingPulses.delete(target);
  active.cancel();
}

export function setPlayerDockTargetHidden(
  target: PlayerDockTarget,
  hidden: boolean
): void {
  if (typeof document === "undefined") {
    return;
  }
  if (hidden) {
    cancelPlayerDockLandingPulse(target);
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

  cancelPlayerDockLandingPulse(target);

  const el = document.querySelector<HTMLElement>(
    `[data-player-dock-target="${target}"]`
  );
  if (!el || typeof el.animate !== "function") {
    return;
  }

  const animation = el.animate(
    [
      { opacity: 0, scale: "0.994" },
      { opacity: 1, scale: "1.003", offset: 0.65 },
      { opacity: 1, scale: "1" },
    ],
    {
      duration: 120,
      easing: "cubic-bezier(0.2, 0.9, 0.28, 1)",
    }
  );
  activeLandingPulses.set(target, animation);
  const cleanup = () => {
    if (activeLandingPulses.get(target) === animation) {
      activeLandingPulses.delete(target);
    }
  };
  animation.onfinish = cleanup;
  animation.oncancel = cleanup;
}
