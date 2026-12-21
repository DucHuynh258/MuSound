export interface BoundsLike {
  getBoundingClientRect: () => { left: number; width: number };
}

export interface EdgeStretch {
  scaleX: number;
  origin: "left center" | "right center" | "center center";
}

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(1, Math.max(0, value));
}

export function getRawRatioFromClientX(
  element: BoundsLike,
  clientX: number
): number {
  const rect = element.getBoundingClientRect();
  if (rect.width <= 0 || !Number.isFinite(clientX)) {
    return 0;
  }
  return (clientX - rect.left) / rect.width;
}

export function getRatioFromClientX(
  element: BoundsLike,
  clientX: number
): { ratio: number; width: number } {
  const rect = element.getBoundingClientRect();
  if (rect.width <= 0) {
    return { ratio: 0, width: 0 };
  }
  return {
    ratio: clamp01((clientX - rect.left) / rect.width),
    width: rect.width,
  };
}

/**
 * Computes a gentle Apple-style elastic stretch when dragging past either end of a slider.
 */
export function computeEdgeStretch(rawRatio: number): EdgeStretch {
  if (!Number.isFinite(rawRatio)) {
    return { scaleX: 1, origin: "center center" };
  }
  if (rawRatio < 0) {
    const overshoot = Math.min(0.25, -rawRatio);
    return {
      scaleX: Number((1 + overshoot * 0.16).toFixed(4)),
      origin: "right center",
    };
  }
  if (rawRatio > 1) {
    const overshoot = Math.min(0.25, rawRatio - 1);
    return {
      scaleX: Number((1 + overshoot * 0.16).toFixed(4)),
      origin: "left center",
    };
  }
  return { scaleX: 1, origin: "center center" };
}
