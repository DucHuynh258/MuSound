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
  insetTop: number;
  insetRight: number;
  insetBottom: number;
  insetLeft: number;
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

export interface ButtonFlightGeometry {
  width: number;
  height: number;
  startTransform: string;
  endTransform: string;
  startBg: string;
  endBg: string;
  startOpacity: number;
  endOpacity: number;
}

export interface ShellFlightGeometry {
  startLeft: number;
  startTop: number;
  startWidth: number;
  startHeight: number;
  startRadiusPx: number;
  endLeft: number;
  endTop: number;
  endWidth: number;
  endHeight: number;
  endRadiusPx: number;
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

  const insetTop = Math.max(0, roundTo(targetRect.top, 2));
  const insetLeft = Math.max(0, roundTo(targetRect.left, 2));
  const insetRight = Math.max(
    0,
    roundTo(viewport.width - (targetRect.left + targetRect.width), 2)
  );
  const insetBottom = Math.max(
    0,
    roundTo(viewport.height - (targetRect.top + targetRect.height), 2)
  );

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
  const borderRadius = roundTo(
    isPillTarget
      ? Math.max(safeRadius, Math.min(36, targetRect.width / 2))
      : safeRadius,
    2
  );

  return {
    originX: roundTo(targetCenterX, 2),
    originY: roundTo(targetCenterY, 2),
    insetTop,
    insetRight,
    insetBottom,
    insetLeft,
    borderRadius,
  };
}

export function buildPlayerDockCssVars(
  metrics: PlayerDockMetrics | null,
  fallback: PlayerDockTarget
): Record<string, string> {
  if (metrics) {
    return {
      "--np-dock-clip": `inset(${metrics.insetTop}px ${metrics.insetRight}px ${metrics.insetBottom}px ${metrics.insetLeft}px round ${metrics.borderRadius}px)`,
    };
  }

  if (fallback === "mobile") {
    return {
      "--np-dock-clip": "inset(712px 16px 80px 16px round 36px)",
    };
  }

  return {
    "--np-dock-clip": "inset(804px 80px 16px 336px round 16px)",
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

export function measurePlayerDockTargetRect(
  target: PlayerDockTarget
): { rect: RectLike; borderRadius: number } | null {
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
  if (!isFiniteRect(rect)) {
    return null;
  }

  return {
    rect,
    borderRadius: readElementBorderRadius(el, rect, 16),
  };
}

export function parseClipPathRoundRadius(clipPath: string): number {
  const match = /round\s+([\d.]+)px/i.exec(clipPath);
  if (!match) {
    return 0;
  }
  const parsed = Number.parseFloat(match[1] ?? "0");
  return Number.isFinite(parsed) && parsed >= 0 ? roundTo(parsed, 2) : 0;
}

export function computeShellFlightGeometry(
  dockRect: RectLike,
  viewport: ViewportLike,
  options: {
    dockRadiusPx: number;
    direction: "enter" | "exit";
    fromRect?: RectLike | null;
    fromRadiusPx?: number;
  }
): ShellFlightGeometry | null {
  if (!isFiniteRect(dockRect) || !isFiniteViewport(viewport)) {
    return null;
  }

  const maxRadius = Math.min(dockRect.width, dockRect.height) / 2;
  const safeRadius =
    Number.isFinite(options.dockRadiusPx) && options.dockRadiusPx >= 0
      ? Math.min(options.dockRadiusPx, maxRadius)
      : Math.min(16, maxRadius);

  const dock = {
    left: roundTo(dockRect.left, 2),
    top: roundTo(dockRect.top, 2),
    width: roundTo(dockRect.width, 2),
    height: roundTo(dockRect.height, 2),
    radius: roundTo(safeRadius, 2),
  };

  const hasCustomFrom =
    options.direction === "exit" &&
    options.fromRect != null &&
    isFiniteRect(options.fromRect);
  const full = hasCustomFrom && options.fromRect
    ? {
        left: roundTo(options.fromRect.left, 2),
        top: roundTo(options.fromRect.top, 2),
        width: roundTo(options.fromRect.width, 2),
        height: roundTo(options.fromRect.height, 2),
        radius: roundTo(
          Number.isFinite(options.fromRadiusPx) && (options.fromRadiusPx ?? -1) >= 0
            ? Math.min(
                options.fromRadiusPx ?? 0,
                Math.min(options.fromRect.width, options.fromRect.height) / 2
              )
            : 0,
          2
        ),
      }
    : {
        left: 0,
        top: 0,
        width: roundTo(viewport.width, 2),
        height: roundTo(viewport.height, 2),
        radius: 0,
      };

  const start = options.direction === "enter" ? dock : full;
  const end = options.direction === "enter" ? full : dock;

  return {
    startLeft: start.left,
    startTop: start.top,
    startWidth: start.width,
    startHeight: start.height,
    startRadiusPx: start.radius,
    endLeft: end.left,
    endTop: end.top,
    endWidth: end.width,
    endHeight: end.height,
    endRadiusPx: end.radius,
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
    el.removeAttribute("data-shared-flying");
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

export function computeButtonFlightGeometry(
  fromRect: RectLike,
  toRect: RectLike,
  options: {
    direction: "enter" | "exit";
    accentBg?: string;
  }
): ButtonFlightGeometry | null {
  if (!isFiniteRect(fromRect) || !isFiniteRect(toRect)) {
    return null;
  }

  const isEnter = options.direction === "enter";
  const heroRect = isEnter ? toRect : fromRect;
  const miniRect = isEnter ? fromRect : toRect;
  const baseW = roundTo(heroRect.width, 2);
  const baseH = roundTo(heroRect.height, 2);
  const miniScale = roundTo(miniRect.width / baseW, 4);

  const heroTx = roundTo(heroRect.left, 2);
  const heroTy = roundTo(heroRect.top, 2);
  const miniTx = roundTo(miniRect.left + miniRect.width / 2 - baseW / 2, 2);
  const miniTy = roundTo(miniRect.top + miniRect.height / 2 - baseH / 2, 2);

  const heroTransform = `translate3d(${heroTx}px, ${heroTy}px, 0) scale(1)`;
  const miniTransform = `translate3d(${miniTx}px, ${miniTy}px, 0) scale(${miniScale})`;
  const transparentBg = "rgba(214, 26, 64, 0)";
  const hasAccent = Boolean(options.accentBg);
  const activeBg = options.accentBg ?? "transparent";

  return {
    width: baseW,
    height: baseH,
    startTransform: isEnter ? miniTransform : heroTransform,
    endTransform: isEnter ? heroTransform : miniTransform,
    startBg: hasAccent ? (isEnter ? transparentBg : activeBg) : "transparent",
    endBg: hasAccent ? (isEnter ? activeBg : transparentBg) : "transparent",
    startOpacity: 1,
    endOpacity: 1,
  };
}

export function measurePlayerSharedTarget(
  attr:
    | "data-player-title-target"
    | "data-player-play-target"
    | "data-player-next-target",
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
  hidden: boolean,
  options?: {
    artwork?: boolean;
    title?: boolean;
    play?: boolean;
    next?: boolean;
  }
): void {
  if (typeof document === "undefined") {
    return;
  }
  const entries: readonly {
    attr: string;
    enabled: boolean;
  }[] = [
    { attr: "data-player-artwork-target", enabled: options?.artwork ?? true },
    { attr: "data-player-title-target", enabled: options?.title ?? true },
    { attr: "data-player-play-target", enabled: options?.play ?? true },
    { attr: "data-player-next-target", enabled: options?.next ?? true },
  ];
  for (const { attr, enabled } of entries) {
    const el = document.querySelector<HTMLElement>(`[${attr}="${target}"]`);
    if (!el) {
      continue;
    }
    if (hidden && enabled) {
      el.setAttribute("data-shared-flying", "true");
    } else {
      el.removeAttribute("data-shared-flying");
      el.removeAttribute("data-artwork-flying");
    }
  }
}

export function resolveDockEasing(direction: "enter" | "exit"): string {
  void direction;
  return "cubic-bezier(0.32, 0.72, 0, 1)";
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
