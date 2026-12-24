export const MOBILE_DOCK_TOP_EXPAND_Y = 24;
export const MOBILE_DOCK_COLLAPSE_MIN_Y = 56;
export const MOBILE_DOCK_COLLAPSE_DELTA = 32;
export const MOBILE_DOCK_EXPAND_DELTA = 26;
export const MOBILE_DOCK_MIN_SCROLLABLE_RANGE = 80;
export const MOBILE_DOCK_BOTTOM_BOUNCE_GUARD = 24;
export const MOBILE_DOCK_EXPAND_LOCK_MS = 280;

export interface MobileDockScrollState {
  isCollapsed: boolean;
  lastScrollY: number;
  accumulatedDelta: number;
  lockedUntilMs: number;
}

export interface MobileDockScrollInput {
  scrollY: number;
  scrollHeight: number;
  viewportHeight: number;
  nowMs: number;
}

export function createInitialDockScrollState(scrollY = 0): MobileDockScrollState {
  const safeScrollY = Number.isFinite(scrollY) ? Math.max(0, scrollY) : 0;
  return {
    isCollapsed: false,
    lastScrollY: safeScrollY,
    accumulatedDelta: 0,
    lockedUntilMs: 0,
  };
}

export function stepMobileDockScroll(
  state: MobileDockScrollState,
  input: MobileDockScrollInput
): MobileDockScrollState {
  const scrollY = Number.isFinite(input.scrollY) ? Math.max(0, input.scrollY) : 0;
  const scrollHeight = Number.isFinite(input.scrollHeight) ? Math.max(0, input.scrollHeight) : 0;
  const viewportHeight = Number.isFinite(input.viewportHeight)
    ? Math.max(0, input.viewportHeight)
    : 0;
  const scrollableRange = Math.max(0, scrollHeight - viewportHeight);

  if (scrollableRange < MOBILE_DOCK_MIN_SCROLLABLE_RANGE || scrollY <= MOBILE_DOCK_TOP_EXPAND_Y) {
    if (!state.isCollapsed && state.lastScrollY === scrollY && state.accumulatedDelta === 0) {
      return state;
    }
    return {
      ...state,
      isCollapsed: false,
      lastScrollY: scrollY,
      accumulatedDelta: 0,
    };
  }

  if (input.nowMs < state.lockedUntilMs) {
    return {
      ...state,
      lastScrollY: scrollY,
      accumulatedDelta: 0,
    };
  }

  const delta = scrollY - state.lastScrollY;
  if (Math.abs(delta) < 2) {
    return state;
  }

  if (
    delta < 0 &&
    scrollY + viewportHeight >= scrollHeight - MOBILE_DOCK_BOTTOM_BOUNCE_GUARD
  ) {
    return {
      ...state,
      lastScrollY: scrollY,
      accumulatedDelta: 0,
    };
  }

  const isDirectionReversed =
    (delta > 0 && state.accumulatedDelta < 0) || (delta < 0 && state.accumulatedDelta > 0);
  const accumulatedDelta = isDirectionReversed ? delta : state.accumulatedDelta + delta;

  if (
    !state.isCollapsed &&
    scrollY >= MOBILE_DOCK_COLLAPSE_MIN_Y &&
    accumulatedDelta >= MOBILE_DOCK_COLLAPSE_DELTA
  ) {
    return {
      ...state,
      isCollapsed: true,
      lastScrollY: scrollY,
      accumulatedDelta: 0,
    };
  }

  if (state.isCollapsed && accumulatedDelta <= -MOBILE_DOCK_EXPAND_DELTA) {
    return {
      ...state,
      isCollapsed: false,
      lastScrollY: scrollY,
      accumulatedDelta: 0,
    };
  }

  return {
    ...state,
    lastScrollY: scrollY,
    accumulatedDelta,
  };
}

export function computeScrubTabIndex(
  clientX: number,
  rectLeft: number,
  rectWidth: number,
  tabCount: number
): number {
  if (
    !Number.isFinite(rectWidth) ||
    rectWidth <= 0 ||
    !Number.isFinite(clientX) ||
    !Number.isFinite(rectLeft) ||
    tabCount <= 1
  ) {
    return 0;
  }

  const ratio = (clientX - rectLeft) / rectWidth;
  const rawIndex = Math.floor(ratio * tabCount);
  return Math.min(tabCount - 1, Math.max(0, rawIndex));
}
