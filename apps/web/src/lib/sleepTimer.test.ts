import { describe, expect, it } from "vitest";
import {
  SLEEP_TIMER_FADE_OUT_MS,
  SLEEP_TIMER_PRESET_MINUTES,
  computeRemainingMs,
  computeSleepFadeGain,
  computeSleepProgress,
  formatSleepStopTime,
  formatSleepTimerRemaining,
  formatTrackRemainingSec,
  parseCustomSleepMinutes,
} from "./sleepTimer";

describe("sleepTimer helpers", () => {
  it("exposes expected presets", () => {
    expect(SLEEP_TIMER_PRESET_MINUTES).toEqual([5, 10, 15, 30, 45, 60]);
  });

  it("clamps remaining ms properly", () => {
    expect(computeRemainingMs(null, 1000)).toBe(0);
    expect(computeRemainingMs(5000, 2000)).toBe(3000);
    expect(computeRemainingMs(5000, 6000)).toBe(0);
  });

  it("computes linear 5s fade-out gain only during active countdown playback", () => {
    expect(computeSleepFadeGain("off", 1000, true)).toBe(1);
    expect(computeSleepFadeGain("end_of_track", 1000, true)).toBe(1);
    expect(computeSleepFadeGain("countdown", 1000, false)).toBe(1);
    expect(computeSleepFadeGain("countdown", SLEEP_TIMER_FADE_OUT_MS, true)).toBe(1);
    expect(computeSleepFadeGain("countdown", SLEEP_TIMER_FADE_OUT_MS + 1000, true)).toBe(1);
    expect(computeSleepFadeGain("countdown", 2500, true)).toBeCloseTo(0.5);
    expect(computeSleepFadeGain("countdown", 0, true)).toBe(0);
    expect(computeSleepFadeGain("countdown", -100, true)).toBe(0);
  });

  it("formats remaining ms as M:SS or H:MM:SS using ceil seconds", () => {
    expect(formatSleepTimerRemaining(0)).toBe("0:00");
    expect(formatSleepTimerRemaining(1)).toBe("0:01");
    expect(formatSleepTimerRemaining(5_000)).toBe("0:05");
    expect(formatSleepTimerRemaining(60_000)).toBe("1:00");
    expect(formatSleepTimerRemaining(900_000)).toBe("15:00");
    expect(formatSleepTimerRemaining(3_600_000)).toBe("1:00:00");
    expect(formatSleepTimerRemaining(3_661_000)).toBe("1:01:01");
  });

  it("parses custom sleep minutes strictly in 1..=480", () => {
    expect(parseCustomSleepMinutes("1")).toBe(1);
    expect(parseCustomSleepMinutes(" 45 ")).toBe(45);
    expect(parseCustomSleepMinutes("480")).toBe(480);
    expect(parseCustomSleepMinutes("0")).toBeNull();
    expect(parseCustomSleepMinutes("-5")).toBeNull();
    expect(parseCustomSleepMinutes("481")).toBeNull();
    expect(parseCustomSleepMinutes("10.5")).toBeNull();
    expect(parseCustomSleepMinutes("")).toBeNull();
    expect(parseCustomSleepMinutes("abc")).toBeNull();
    expect(parseCustomSleepMinutes("15m")).toBeNull();
  });

  it("computes ring progress clamped to 0..1", () => {
    expect(computeSleepProgress(1000, 0)).toBe(0);
    expect(computeSleepProgress(1000, -100)).toBe(0);
    expect(computeSleepProgress(-50, 1000)).toBe(0);
    expect(computeSleepProgress(500, 1000)).toBeCloseTo(0.5);
    expect(computeSleepProgress(1500, 1000)).toBe(1);
  });

  it("formats local stop time as HH:MM", () => {
    const sample = new Date(2026, 11, 30, 8, 5, 0);
    expect(formatSleepStopTime(sample.getTime())).toBe("08:05");
    const late = new Date(2026, 11, 30, 23, 45, 0);
    expect(formatSleepStopTime(late.getTime())).toBe("23:45");
  });

  it("formats remaining track seconds or null when duration unavailable", () => {
    expect(formatTrackRemainingSec(10, 0)).toBeNull();
    expect(formatTrackRemainingSec(10, Number.NaN)).toBeNull();
    expect(formatTrackRemainingSec(30, 164)).toBe("2:14");
    expect(formatTrackRemainingSec(200, 164)).toBe("0:00");
  });
});
