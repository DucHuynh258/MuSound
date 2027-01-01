export const SLEEP_TIMER_PRESET_MINUTES = [5, 10, 15, 30, 45, 60] as const;
export const SLEEP_TIMER_EXTEND_MINUTES = 5;
export const SLEEP_TIMER_MIN_CUSTOM_MINUTES = 1;
export const SLEEP_TIMER_MAX_CUSTOM_MINUTES = 480;
export const SLEEP_TIMER_FADE_OUT_MS = 5_000;

export type SleepTimerMode = "off" | "countdown" | "end_of_track";

export function computeRemainingMs(endsAtMs: number | null, nowMs: number): number {
  if (endsAtMs === null) {
    return 0;
  }
  return Math.max(0, endsAtMs - nowMs);
}

export function computeSleepFadeGain(
  mode: SleepTimerMode,
  remainingMs: number,
  isPlaying: boolean
): number {
  if (mode !== "countdown" || !isPlaying || remainingMs >= SLEEP_TIMER_FADE_OUT_MS) {
    return 1;
  }
  return Math.max(0, Math.min(1, remainingMs / SLEEP_TIMER_FADE_OUT_MS));
}

export function formatSleepTimerRemaining(remainingMs: number): string {
  const totalSeconds = Math.ceil(Math.max(0, remainingMs) / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const paddedSeconds = String(seconds).padStart(2, "0");

  if (hours > 0) {
    const paddedMinutes = String(minutes).padStart(2, "0");
    return `${hours}:${paddedMinutes}:${paddedSeconds}`;
  }
  return `${minutes}:${paddedSeconds}`;
}

export function parseCustomSleepMinutes(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return null;
  }
  const value = Number.parseInt(trimmed, 10);
  if (value < SLEEP_TIMER_MIN_CUSTOM_MINUTES || value > SLEEP_TIMER_MAX_CUSTOM_MINUTES) {
    return null;
  }
  return value;
}

export function computeSleepProgress(remainingMs: number, totalDurationMs: number): number {
  if (!Number.isFinite(totalDurationMs) || totalDurationMs <= 0) {
    return 0;
  }
  return Math.max(0, Math.min(1, remainingMs / totalDurationMs));
}

export function formatSleepStopTime(timestampMs: number): string {
  const date = new Date(timestampMs);
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${hours}:${minutes}`;
}

export function formatTrackRemainingSec(
  currentTimeSec: number,
  durationSec: number
): string | null {
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    return null;
  }
  const safeCurrent = Number.isFinite(currentTimeSec) ? Math.max(0, currentTimeSec) : 0;
  const remMs = Math.max(0, (durationSec - safeCurrent) * 1000);
  return formatSleepTimerRemaining(remMs);
}
