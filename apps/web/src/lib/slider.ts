export interface BoundsLike {
  getBoundingClientRect: () => { left: number; width: number };
}

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(1, Math.max(0, value));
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
