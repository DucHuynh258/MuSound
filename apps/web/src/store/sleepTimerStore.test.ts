import { beforeEach, describe, expect, it } from "vitest";
import { SLEEP_TIMER_MAX_CUSTOM_MINUTES } from "../lib/sleepTimer";
import { useSleepTimerStore } from "./sleepTimerStore";

describe("sleepTimerStore", () => {
  beforeEach(() => {
    useSleepTimerStore.getState().reset();
  });

  it("starts a countdown clamped to valid range", () => {
    useSleepTimerStore.getState().setCountdownMinutes(15, 1_000);
    let state = useSleepTimerStore.getState();
    expect(state.mode).toBe("countdown");
    expect(state.endsAtMs).toBe(1_000 + 15 * 60_000);
    expect(state.remainingMs).toBe(15 * 60_000);
    expect(state.totalDurationMs).toBe(15 * 60_000);
    expect(state.fadeGain).toBe(1);

    useSleepTimerStore.getState().setCountdownMinutes(0, 1_000);
    state = useSleepTimerStore.getState();
    expect(state.remainingMs).toBe(60_000);

    useSleepTimerStore.getState().setCountdownMinutes(999, 1_000);
    state = useSleepTimerStore.getState();
    expect(state.remainingMs).toBe(SLEEP_TIMER_MAX_CUSTOM_MINUTES * 60_000);
  });

  it("ticks, applies 5s fade-out when playing, and expires cleanly", () => {
    const start = 10_000;
    useSleepTimerStore.getState().setCountdownMinutes(1, start);
    const endsAt = start + 60_000;

    expect(useSleepTimerStore.getState().tick(endsAt - 10_000, true).expired).toBe(false);
    expect(useSleepTimerStore.getState().fadeGain).toBe(1);

    expect(useSleepTimerStore.getState().tick(endsAt - 2_500, true).expired).toBe(false);
    expect(useSleepTimerStore.getState().fadeGain).toBeCloseTo(0.5);

    expect(useSleepTimerStore.getState().tick(endsAt - 2_000, false).expired).toBe(false);
    expect(useSleepTimerStore.getState().fadeGain).toBe(1);

    expect(useSleepTimerStore.getState().tick(endsAt, true).expired).toBe(true);
    const after = useSleepTimerStore.getState();
    expect(after.mode).toBe("off");
    expect(after.endsAtMs).toBeNull();
    expect(after.remainingMs).toBe(0);
    expect(after.totalDurationMs).toBe(0);
    expect(after.fadeGain).toBe(1);
  });

  it("extends countdown, restores fadeGain, and caps at 480 minutes", () => {
    const start = 5_000;
    useSleepTimerStore.getState().setCountdownMinutes(1, start);
    const endsAt = start + 60_000;

    // Enter fade zone first
    useSleepTimerStore.getState().tick(endsAt - 2_000, true);
    expect(useSleepTimerStore.getState().fadeGain).toBeLessThan(1);

    useSleepTimerStore.getState().extendCountdownMinutes(5, endsAt - 2_000);
    let state = useSleepTimerStore.getState();
    expect(state.remainingMs).toBe(2_000 + 5 * 60_000);
    expect(state.totalDurationMs).toBe(2_000 + 5 * 60_000);
    expect(state.fadeGain).toBe(1);

    useSleepTimerStore.getState().setCountdownMinutes(478, start);
    useSleepTimerStore.getState().extendCountdownMinutes(5, start);
    state = useSleepTimerStore.getState();
    expect(state.remainingMs).toBe(SLEEP_TIMER_MAX_CUSTOM_MINUTES * 60_000);
  });

  it("handles end_of_track set and single-shot consume", () => {
    expect(useSleepTimerStore.getState().consumeEndOfTrack()).toBe(false);
    useSleepTimerStore.getState().setEndOfTrack();
    expect(useSleepTimerStore.getState().mode).toBe("end_of_track");
    expect(useSleepTimerStore.getState().consumeEndOfTrack()).toBe(true);
    expect(useSleepTimerStore.getState().mode).toBe("off");
    expect(useSleepTimerStore.getState().consumeEndOfTrack()).toBe(false);
  });

  it("cancels and resets state including panel visibility", () => {
    useSleepTimerStore.getState().setCountdownMinutes(1, 0);
    useSleepTimerStore.getState().tick(58_000, true);
    useSleepTimerStore.getState().setOpen(true);

    useSleepTimerStore.getState().cancel();
    expect(useSleepTimerStore.getState().mode).toBe("off");
    expect(useSleepTimerStore.getState().totalDurationMs).toBe(0);
    expect(useSleepTimerStore.getState().fadeGain).toBe(1);
    expect(useSleepTimerStore.getState().isOpen).toBe(true);

    useSleepTimerStore.getState().reset();
    expect(useSleepTimerStore.getState().isOpen).toBe(false);
  });
});
