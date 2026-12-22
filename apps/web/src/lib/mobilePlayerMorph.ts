export interface LayoutBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface ArtworkMorphMetrics {
  dx: number;
  dy: number;
  scale: number;
  miniBorderRadiusPx: number;
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function isValidBox(box: LayoutBox): boolean {
  return (
    Number.isFinite(box.left) &&
    Number.isFinite(box.top) &&
    Number.isFinite(box.width) &&
    Number.isFinite(box.height) &&
    box.width > 0 &&
    box.height > 0
  );
}

/**
 * Computes the compositor-only GPU transform required to morph the centered
 * hero artwork directly into the mini-header thumbnail slot.
 */
export function computeArtworkMorphMetrics(
  heroBox: LayoutBox,
  miniBox: LayoutBox,
  targetMiniRadiusPx = 8
): ArtworkMorphMetrics | null {
  if (!isValidBox(heroBox) || !isValidBox(miniBox)) {
    return null;
  }

  const heroCenterX = heroBox.left + heroBox.width / 2;
  const heroCenterY = heroBox.top + heroBox.height / 2;
  const miniCenterX = miniBox.left + miniBox.width / 2;
  const miniCenterY = miniBox.top + miniBox.height / 2;

  const dx = miniCenterX - heroCenterX;
  const dy = miniCenterY - heroCenterY;
  const scale = Math.min(1, Math.max(0.05, miniBox.width / heroBox.width));

  const safeRadius =
    Number.isFinite(targetMiniRadiusPx) && targetMiniRadiusPx >= 0
      ? targetMiniRadiusPx
      : 8;
  const miniBorderRadiusPx = Math.min(heroBox.width / 2, safeRadius / scale);

  return {
    dx: roundTo(dx, 2),
    dy: roundTo(dy, 2),
    scale: roundTo(scale, 4),
    miniBorderRadiusPx: roundTo(miniBorderRadiusPx, 2),
  };
}

/**
 * Measures an element's untransformed layout box relative to `ancestor` using
 * offset coordinates so active CSS scale/translate animations on parent sheets
 * do not distort the FLIP target.
 */
export function measureLayoutBoxRelativeTo(
  element: HTMLElement,
  ancestor: HTMLElement
): LayoutBox | null {
  const width = element.offsetWidth;
  const height = element.offsetHeight;
  if (width <= 0 || height <= 0) {
    return null;
  }

  let left = 0;
  let top = 0;
  let current: HTMLElement | null = element;

  while (current && current !== ancestor) {
    left += current.offsetLeft;
    top += current.offsetTop;

    const parent = current.offsetParent as HTMLElement | null;
    if (!parent) {
      return null;
    }

    if (parent !== ancestor) {
      left -= parent.scrollLeft;
      top -= parent.scrollTop;
    } else {
      left -= ancestor.scrollLeft;
      top -= ancestor.scrollTop;
    }

    current = parent;
  }

  if (current !== ancestor) {
    return null;
  }

  return { left, top, width, height };
}
