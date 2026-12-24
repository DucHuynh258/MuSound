import { clamp01 } from "./slider";

export const SHEET_SWIPE_ACTIVATION_PX = 6;
export const SHEET_SWIPE_DISMISS_DISTANCE_PX = 140;
export const SHEET_SWIPE_DISMISS_RATIO = 0.2;
export const SHEET_SWIPE_FLICK_VELOCITY_PX_MS = 0.45;
export const SHEET_SWIPE_FLICK_MIN_DISTANCE_PX = 24;
export const SHEET_SNAP_BACK_MS = 320;
const VELOCITY_WINDOW_MS = 100;
const MIN_VELOCITY_SAMPLE_SPAN_MS = 8;

export type SwipeLockDecision = "pending" | "dismiss" | "cancel";

export interface SwipeSample {
  y: number;
  t: number;
}

export interface SheetSwipeFrame {
  offsetY: number;
  scale: number;
  borderRadiusPx: number;
  transform: string;
  clipPath: string;
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * Resolves whether an initial pointer/touch delta should lock into sheet
 * swipe-dismiss, cancel in favor of native scrolling/horizontal interaction,
 * or wait for more movement.
 */
export function classifySwipeLock(
  dx: number,
  dy: number,
  activationPx = SHEET_SWIPE_ACTIVATION_PX
): SwipeLockDecision {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) {
    return "cancel";
  }

  const absDx = Math.abs(dx);
  const absDy = Math.abs(dy);
  if (absDx < activationPx && absDy < activationPx) {
    return "pending";
  }

  if (dy >= activationPx && dy > absDx * 1.15) {
    return "dismiss";
  }

  return "cancel";
}

/**
 * Computes GPU-only transform and clip-path styles matching `.apple-transition-dock`
 * so releasing above the dismiss threshold hands off seamlessly into the dock morph.
 */
export function computeSheetSwipeFrame(
  offsetY: number,
  viewportHeight: number,
  reducedMotion = false
): SheetSwipeFrame {
  const clampedY = Number.isFinite(offsetY) ? Math.max(0, roundTo(offsetY, 2)) : 0;

  if (reducedMotion) {
    return {
      offsetY: clampedY,
      scale: 1,
      borderRadiusPx: 0,
      transform: `translate3d(0px, ${clampedY}px, 0)`,
      clipPath: "inset(0px 0px 0px 0px round 0px)",
    };
  }

  const safeHeight =
    Number.isFinite(viewportHeight) && viewportHeight > 0
      ? Math.max(320, viewportHeight)
      : 800;
  const progress = clamp01(clampedY / (safeHeight * 0.55));
  const scale = roundTo(1 - progress * 0.04, 4);
  const borderRadiusPx = roundTo(Math.min(28, progress * 34), 2);

  return {
    offsetY: clampedY,
    scale,
    borderRadiusPx,
    transform: `translate3d(0px, ${clampedY}px, 0) scale(${scale})`,
    clipPath: `inset(0px 0px 0px 0px round ${borderRadiusPx}px)`,
  };
}

/**
 * Computes recent downward velocity in px/ms over a short sliding window so a
 * pause before lifting the finger does not falsely register as a fast flick.
 */
export function computeSwipeVelocityY(
  samples: ReadonlyArray<SwipeSample>,
  nowT: number
): number {
  if (samples.length < 2 || !Number.isFinite(nowT)) {
    return 0;
  }

  const windowStart = nowT - VELOCITY_WINDOW_MS;
  let oldest: SwipeSample | null = null;
  let newest: SwipeSample | null = null;

  for (const sample of samples) {
    if (!Number.isFinite(sample.y) || !Number.isFinite(sample.t)) {
      continue;
    }
    if (sample.t < windowStart) {
      continue;
    }
    if (!oldest || sample.t < oldest.t) {
      oldest = sample;
    }
    if (!newest || sample.t >= newest.t) {
      newest = sample;
    }
  }

  if (!oldest || !newest) {
    return 0;
  }

  const dt = newest.t - oldest.t;
  if (dt < MIN_VELOCITY_SAMPLE_SPAN_MS) {
    return 0;
  }

  return roundTo((newest.y - oldest.y) / dt, 4);
}

/**
 * Determines whether a released downward swipe should dismiss the mobile player
 * sheet based on distance dragged or downward flick velocity.
 */
export function shouldDismissSheetSwipe(
  offsetY: number,
  velocityYPxPerMs: number,
  viewportHeight: number
): boolean {
  if (!Number.isFinite(offsetY) || offsetY <= 0) {
    return false;
  }

  const safeHeight =
    Number.isFinite(viewportHeight) && viewportHeight > 0 ? viewportHeight : 800;
  const distanceThreshold = Math.min(
    SHEET_SWIPE_DISMISS_DISTANCE_PX,
    Math.max(96, safeHeight * SHEET_SWIPE_DISMISS_RATIO)
  );

  if (offsetY >= distanceThreshold) {
    return true;
  }

  return (
    Number.isFinite(velocityYPxPerMs) &&
    velocityYPxPerMs >= SHEET_SWIPE_FLICK_VELOCITY_PX_MS &&
    offsetY >= SHEET_SWIPE_FLICK_MIN_DISTANCE_PX
  );
}
