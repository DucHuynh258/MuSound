import type { AudioElementLike } from "./audioPlaybackSync";

export const SILENT_WAV_DATA_URI =
  "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA";

export interface RegisteredAudioEntry {
  audio: AudioElementLike;
  isIdle: () => boolean;
  clearLoaded: () => void;
}

export interface PrimeAudioOptions {
  forceWhenPaused?: boolean;
}

let activeEntry: RegisteredAudioEntry | null = null;
const unlockedElements = new WeakSet<AudioElementLike>();
const primingElements = new WeakSet<AudioElementLike>();

export function registerAudioElement(
  audio: AudioElementLike,
  callbacks: { isIdle: () => boolean; clearLoaded: () => void }
): () => void {
  const entry: RegisteredAudioEntry = {
    audio,
    isIdle: callbacks.isIdle,
    clearLoaded: callbacks.clearLoaded,
  };
  activeEntry = entry;
  return () => {
    if (activeEntry === entry) {
      activeEntry = null;
    }
  };
}

export function isAudioUnlocked(audio: AudioElementLike): boolean {
  return unlockedElements.has(audio);
}

export function markAudioUnlocked(audio: AudioElementLike): void {
  unlockedElements.add(audio);
}

export function resetAudioUnlock(audio: AudioElementLike): void {
  unlockedElements.delete(audio);
}

export function isPrimingAudio(audio: AudioElementLike): boolean {
  return primingElements.has(audio);
}

export function clearPrimingAudio(audio: AudioElementLike): void {
  primingElements.delete(audio);
}

export function primeAudioPlayback(options?: PrimeAudioOptions): void {
  const entry = activeEntry;
  if (!entry) {
    return;
  }

  const { audio, isIdle, clearLoaded } = entry;
  if (options?.forceWhenPaused) {
    if (!audio.paused) {
      return;
    }
    if (!isIdle()) {
      clearLoaded();
    }
  } else {
    if (unlockedElements.has(audio) || !isIdle()) {
      return;
    }
  }

  primingElements.add(audio);
  audio.src = SILENT_WAV_DATA_URI;

  let playResult: Promise<void> | void;
  try {
    playResult = audio.play();
  } catch {
    primingElements.delete(audio);
    return;
  }

  if (playResult && typeof playResult.then === "function") {
    playResult.then(
      () => {
        unlockedElements.add(audio);
        if (primingElements.has(audio)) {
          primingElements.delete(audio);
          if (isIdle()) {
            audio.pause();
          }
        }
      },
      () => {
        primingElements.delete(audio);
      }
    );
  } else {
    unlockedElements.add(audio);
    primingElements.delete(audio);
  }
}
