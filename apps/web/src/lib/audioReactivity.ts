import { generateTrackWaveform } from "./waveform";

export interface EnergySmoother {
  step: (rawEnergy: number, dtSec: number) => number;
  decay: (dtSec: number) => number;
  reset: () => void;
}

export interface BackdropLightFrame {
  veilOpacity: number;
  orbOpacity: number;
}

export interface BackdropLightOptions {
  isPlaying?: boolean;
  subdued?: boolean;
}

export interface ArtworkHaloFrame {
  opacity: number;
  scale: number;
}

const MAX_WAVEFORM_CACHE = 24;
const waveformCache = new Map<string, number[]>();

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function getCachedWaveform(trackId: string): number[] {
  const key = trackId || "idle";
  const existing = waveformCache.get(key);
  if (existing) {
    return existing;
  }
  const generated = generateTrackWaveform(key, 96);
  if (waveformCache.size >= MAX_WAVEFORM_CACHE) {
    const oldestKey = waveformCache.keys().next().value;
    if (oldestKey !== undefined) {
      waveformCache.delete(oldestKey);
    }
  }
  waveformCache.set(key, generated);
  return generated;
}

export function createEnergySmoother(): EnergySmoother {
  let smoothed = 0;
  let baseline = 0;
  let peak = 0.18;

  const decay = (dtSec: number): number => {
    const dt = clamp(Number.isFinite(dtSec) ? dtSec : 0.016, 0.001, 0.05);
    smoothed *= Math.exp(-dt * 4.5);
    if (smoothed < 0.002) {
      smoothed = 0;
    }
    return smoothed;
  };

  const step = (rawEnergy: number, dtSec: number): number => {
    const dt = clamp(Number.isFinite(dtSec) ? dtSec : 0.016, 0.001, 0.05);
    const raw = clamp(Number.isFinite(rawEnergy) ? rawEnergy : 0, 0, 1);
    if (raw < 0.004) {
      return decay(dt);
    }

    const baseAlpha = 1 - Math.exp(-dt * 1.4);
    baseline += (raw - baseline) * baseAlpha;
    peak = Math.max(raw, Math.max(0.14, peak * Math.exp(-dt * 0.45)));

    const steadyLevel = (raw / Math.max(0.14, peak)) * 0.55;
    const transientDelta =
      (Math.max(0, raw - baseline) / Math.max(0.08, peak - baseline * 0.65)) *
      0.65;
    const target = clamp(steadyLevel + transientDelta, 0, 1);

    const rate = target > smoothed ? 7.0 : 2.6;
    const alpha = 1 - Math.exp(-dt * rate);
    smoothed += (target - smoothed) * alpha;
    if (smoothed < 0.002) {
      smoothed = 0;
    }
    return smoothed;
  };

  const reset = (): void => {
    smoothed = 0;
    baseline = 0;
    peak = 0.18;
  };

  return { step, decay, reset };
}

export function computeMusicLightEnergy(
  trackId: string,
  currentTimeSec: number,
  durationSec: number,
  elapsedSec: number
): number {
  const safeDuration = Number.isFinite(durationSec) ? durationSec : 0;
  const safeTime = Number.isFinite(currentTimeSec) ? currentTimeSec : 0;
  const safeElapsed = Number.isFinite(elapsedSec) ? elapsedSec : 0;

  let localEnergy = 0.55;
  if (safeDuration > 0) {
    const waveform = getCachedWaveform(trackId);
    if (waveform.length > 0) {
      const progress = clamp(safeTime / safeDuration, 0, 1);
      const exactIndex = progress * (waveform.length - 1);
      const lowIdx = Math.floor(exactIndex);
      const highIdx = Math.min(waveform.length - 1, lowIdx + 1);
      const frac = exactIndex - lowIdx;
      const lowVal = waveform[lowIdx] ?? 0.55;
      const highVal = waveform[highIdx] ?? lowVal;
      localEnergy = lowVal + (highVal - lowVal) * frac;
    }
  }

  const wave1 = 0.5 + 0.5 * Math.sin(safeElapsed * 2.15);
  const wave2 = 0.5 + 0.5 * Math.sin(safeElapsed * 3.4 + 1.1);
  const rhythm = wave1 * 0.62 + wave2 * 0.38;

  return clamp(localEnergy * (0.42 + 0.58 * rhythm), 0.12, 0.85);
}

export function computeBackdropLightFrame(
  energy: number,
  options?: BackdropLightOptions
): BackdropLightFrame {
  const e = clamp(Number.isFinite(energy) ? energy : 0, 0, 1);
  const isPlaying = options?.isPlaying ?? e > 0.003;
  const subdued = options?.subdued ?? false;

  if (!isPlaying) {
    return {
      veilOpacity: subdued ? 0.92 : 0.85,
      orbOpacity: subdued ? 0.16 : 0.24,
    };
  }

  if (subdued) {
    return {
      veilOpacity: roundTo(0.66 - e * 0.14, 3),
      orbOpacity: roundTo(0.36 + e * 0.14, 3),
    };
  }

  return {
    veilOpacity: roundTo(0.38 - e * 0.28, 3),
    orbOpacity: roundTo(0.62 + e * 0.26, 3),
  };
}

export function computeArtworkHaloFrame(
  energy: number,
  isPlaying: boolean
): ArtworkHaloFrame {
  const e = clamp(Number.isFinite(energy) ? energy : 0, 0, 1);

  if (!isPlaying) {
    return {
      opacity: 0.16,
      scale: 0.92,
    };
  }

  return {
    opacity: roundTo(0.44 + e * 0.24, 3),
    scale: roundTo(1.02 + e * 0.07, 4),
  };
}
