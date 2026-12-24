import { describe, expect, it } from "vitest";
import {
  MOBILE_DOCK_EXPAND_LOCK_MS,
  computeScrubTabIndex,
  createInitialDockScrollState,
  stepMobileDockScroll,
} from "./mobileDockScroll";

const VIEWPORT_HEIGHT = 800;
const SCROLL_HEIGHT = 1800;

describe("mobileDockScroll", () => {
  it("stays expanded on short pages", () => {
    const collapsed = {
      ...createInitialDockScrollState(120),
      isCollapsed: true,
    };
    const next = stepMobileDockScroll(collapsed, {
      scrollY: 60,
      scrollHeight: 850,
      viewportHeight: VIEWPORT_HEIGHT,
      nowMs: 500,
    });

    expect(next.isCollapsed).toBe(false);
    expect(next.accumulatedDelta).toBe(0);
  });

  it("collapses after scrolling down past threshold", () => {
    let state = createInitialDockScrollState(40);
    state = stepMobileDockScroll(state, {
      scrollY: 60,
      scrollHeight: SCROLL_HEIGHT,
      viewportHeight: VIEWPORT_HEIGHT,
      nowMs: 100,
    });
    expect(state.isCollapsed).toBe(false);

    state = stepMobileDockScroll(state, {
      scrollY: 75,
      scrollHeight: SCROLL_HEIGHT,
      viewportHeight: VIEWPORT_HEIGHT,
      nowMs: 120,
    });
    expect(state.isCollapsed).toBe(true);
    expect(state.accumulatedDelta).toBe(0);
  });

  it("ignores micro scroll jitter", () => {
    const state = {
      ...createInitialDockScrollState(100),
      isCollapsed: true,
      accumulatedDelta: -4,
    };
    const next = stepMobileDockScroll(state, {
      scrollY: 99,
      scrollHeight: SCROLL_HEIGHT,
      viewportHeight: VIEWPORT_HEIGHT,
      nowMs: 200,
    });

    expect(next).toBe(state);
  });

  it("expands after scrolling up past threshold", () => {
    let state = {
      ...createInitialDockScrollState(400),
      isCollapsed: true,
    };
    state = stepMobileDockScroll(state, {
      scrollY: 385,
      scrollHeight: SCROLL_HEIGHT,
      viewportHeight: VIEWPORT_HEIGHT,
      nowMs: 100,
    });
    expect(state.isCollapsed).toBe(true);

    state = stepMobileDockScroll(state, {
      scrollY: 370,
      scrollHeight: SCROLL_HEIGHT,
      viewportHeight: VIEWPORT_HEIGHT,
      nowMs: 120,
    });
    expect(state.isCollapsed).toBe(false);
    expect(state.accumulatedDelta).toBe(0);
  });

  it("always expands when returning near the top", () => {
    const state = {
      ...createInitialDockScrollState(120),
      isCollapsed: true,
    };
    const next = stepMobileDockScroll(state, {
      scrollY: 16,
      scrollHeight: SCROLL_HEIGHT,
      viewportHeight: VIEWPORT_HEIGHT,
      nowMs: 300,
    });

    expect(next.isCollapsed).toBe(false);
    expect(next.accumulatedDelta).toBe(0);
  });

  it("ignores upward rubber-band bounce near bottom", () => {
    const state = {
      ...createInitialDockScrollState(1000),
      isCollapsed: true,
    };
    const next = stepMobileDockScroll(state, {
      scrollY: 980,
      scrollHeight: SCROLL_HEIGHT,
      viewportHeight: VIEWPORT_HEIGHT,
      nowMs: 400,
    });

    expect(next.isCollapsed).toBe(true);
    expect(next.accumulatedDelta).toBe(0);
    expect(next.lastScrollY).toBe(980);
  });

  it("respects the expand cooldown lock", () => {
    const state = {
      ...createInitialDockScrollState(200),
      isCollapsed: false,
      lockedUntilMs: 1000 + MOBILE_DOCK_EXPAND_LOCK_MS,
    };
    const locked = stepMobileDockScroll(state, {
      scrollY: 320,
      scrollHeight: SCROLL_HEIGHT,
      viewportHeight: VIEWPORT_HEIGHT,
      nowMs: 1100,
    });
    expect(locked.isCollapsed).toBe(false);
    expect(locked.lastScrollY).toBe(320);
    expect(locked.accumulatedDelta).toBe(0);

    const unlocked = stepMobileDockScroll(locked, {
      scrollY: 360,
      scrollHeight: SCROLL_HEIGHT,
      viewportHeight: VIEWPORT_HEIGHT,
      nowMs: 1000 + MOBILE_DOCK_EXPAND_LOCK_MS + 10,
    });
    expect(unlocked.isCollapsed).toBe(true);
  });

  it("resets accumulated delta when scroll direction reverses", () => {
    let state = createInitialDockScrollState(120);
    state = stepMobileDockScroll(state, {
      scrollY: 140,
      scrollHeight: SCROLL_HEIGHT,
      viewportHeight: VIEWPORT_HEIGHT,
      nowMs: 100,
    });
    expect(state.accumulatedDelta).toBe(20);

    state = stepMobileDockScroll(state, {
      scrollY: 130,
      scrollHeight: SCROLL_HEIGHT,
      viewportHeight: VIEWPORT_HEIGHT,
      nowMs: 120,
    });
    expect(state.accumulatedDelta).toBe(-10);
    expect(state.isCollapsed).toBe(false);
  });

  it("clamps computeScrubTabIndex cleanly within bounds", () => {
    expect(computeScrubTabIndex(0, 100, 320, 4)).toBe(0);
    expect(computeScrubTabIndex(100, 100, 320, 4)).toBe(0);
    expect(computeScrubTabIndex(180, 100, 320, 4)).toBe(1);
    expect(computeScrubTabIndex(265, 100, 320, 4)).toBe(2);
    expect(computeScrubTabIndex(419, 100, 320, 4)).toBe(3);
    expect(computeScrubTabIndex(500, 100, 320, 4)).toBe(3);
    expect(computeScrubTabIndex(150, 100, 0, 4)).toBe(0);
    expect(computeScrubTabIndex(150, 100, 320, 1)).toBe(0);
  });

  it("divides the 3-tab left capsule evenly in computeScrubTabIndex", () => {
    expect(computeScrubTabIndex(40, 100, 270, 3)).toBe(0);
    expect(computeScrubTabIndex(100, 100, 270, 3)).toBe(0);
    expect(computeScrubTabIndex(189, 100, 270, 3)).toBe(0);
    expect(computeScrubTabIndex(190, 100, 270, 3)).toBe(1);
    expect(computeScrubTabIndex(279, 100, 270, 3)).toBe(1);
    expect(computeScrubTabIndex(280, 100, 270, 3)).toBe(2);
    expect(computeScrubTabIndex(420, 100, 270, 3)).toBe(2);
  });
});
