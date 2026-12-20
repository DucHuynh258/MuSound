const DEFAULT_BAR_COUNT = 56;
const MIN_AMPLITUDE = 0.18;
const MAX_AMPLITUDE = 1.0;

function hashTrackId(input: string): number {
  // FNV-1a 32-bit hash for deterministic seeding across all AudioSource IDs
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clampAmplitude(value: number): number {
  const clamped = Math.min(MAX_AMPLITUDE, Math.max(MIN_AMPLITUDE, value));
  return Number(clamped.toFixed(4));
}

function normalizeBarCount(barCount: number): number {
  if (!Number.isFinite(barCount)) {
    return DEFAULT_BAR_COUNT;
  }
  return Math.max(0, Math.floor(barCount));
}

/**
 * Generates a deterministic, organic waveform amplitude array for a track ID.
 * Works identically across direct streams, cached tracks, YouTube iframe fallback,
 * local files, and offline cache without decoding audio or making network requests.
 */
export function generateTrackWaveform(
  trackId: string,
  barCount = DEFAULT_BAR_COUNT,
): number[] {
  const count = normalizeBarCount(barCount);
  if (count === 0) {
    return [];
  }

  const rand = createMulberry32(hashTrackId(trackId));
  if (count === 1) {
    return [clampAmplitude(0.55 + rand() * 0.25)];
  }

  const phase1 = rand() * Math.PI * 2;
  const phase2 = rand() * Math.PI * 2;
  const phase3 = rand() * Math.PI * 2;
  const freq1 = 2.0 + rand() * 1.8;
  const freq2 = 4.5 + rand() * 3.5;
  const freq3 = 9.0 + rand() * 6.0;
  const targetFloor = MIN_AMPLITUDE + rand() * 0.04;
  const targetPeak = 0.9 + rand() * 0.1;

  const raw: number[] = new Array(count);
  for (let i = 0; i < count; i += 1) {
    const pos = i / (count - 1);
    const edgeFade = 0.58 + 0.42 * Math.sin(pos * Math.PI);
    const h1 = 0.5 + 0.5 * Math.sin(pos * Math.PI * freq1 + phase1);
    const h2 = 0.5 + 0.5 * Math.sin(pos * Math.PI * freq2 + phase2);
    const h3 = 0.5 + 0.5 * Math.sin(pos * Math.PI * freq3 + phase3);
    const jitter = rand();
    raw[i] = (h1 * 0.38 + h2 * 0.24 + h3 * 0.14 + jitter * 0.24) * edgeFade;
  }

  // Gentle neighbor smoothing keeps bar transitions fluid and musical
  const smoothed: number[] = new Array(count);
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < count; i += 1) {
    const prev = i > 0 ? raw[i - 1]! : raw[i]!;
    const curr = raw[i]!;
    const next = i < count - 1 ? raw[i + 1]! : raw[i]!;
    const value =
      i === 0 || i === count - 1 ? curr * 0.75 + (i === 0 ? next : prev) * 0.25 : prev * 0.2 + curr * 0.6 + next * 0.2;
    smoothed[i] = value;
    if (value < min) min = value;
    if (value > max) max = value;
  }

  const span = max - min;
  if (span <= 0) {
    return smoothed.map(() => clampAmplitude(0.6));
  }

  return smoothed.map((value) => {
    const normalized = (value - min) / span;
    return clampAmplitude(targetFloor + normalized * (targetPeak - targetFloor));
  });
}
