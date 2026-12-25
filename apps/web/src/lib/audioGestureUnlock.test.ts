import { describe, expect, it, vi } from "vitest";
import {
  SILENT_WAV_DATA_URI,
  clearPrimingAudio,
  isAudioUnlocked,
  isPrimingAudio,
  markAudioUnlocked,
  primeAudioPlayback,
  registerAudioElement,
  resetAudioUnlock,
} from "./audioGestureUnlock";
import type { AudioElementLike } from "./audioPlaybackSync";

function createMockAudio(overrides: Partial<AudioElementLike> = {}) {
  const audio: AudioElementLike = {
    src: "",
    paused: true,
    currentTime: 0,
    load: vi.fn(),
    play: vi.fn(() => Promise.resolve()),
    pause: vi.fn(() => {
      audio.paused = true;
    }),
    removeAttribute: vi.fn((name: string) => {
      if (name === "src") {
        audio.src = "";
      }
    }),
    ...overrides,
  };
  return audio;
}

describe("audioGestureUnlock", () => {
  it("primes an idle element with the silent WAV data URI, marks it unlocked, and pauses when still idle", async () => {
    let resolvePlay!: () => void;
    const playPromise = new Promise<void>((resolve) => {
      resolvePlay = resolve;
    });
    const audio = createMockAudio({
      play: vi.fn(() => {
        audio.paused = false;
        return playPromise;
      }),
    });
    const clearLoaded = vi.fn();
    const unregister = registerAudioElement(audio, {
      isIdle: () => true,
      clearLoaded,
    });

    try {
      primeAudioPlayback();
      expect(audio.src).toBe(SILENT_WAV_DATA_URI);
      expect(audio.play).toHaveBeenCalledTimes(1);
      expect(isPrimingAudio(audio)).toBe(true);
      expect(clearLoaded).not.toHaveBeenCalled();

      resolvePlay();
      await playPromise;

      expect(isAudioUnlocked(audio)).toBe(true);
      expect(isPrimingAudio(audio)).toBe(false);
      expect(audio.pause).toHaveBeenCalledTimes(1);
    } finally {
      unregister();
    }
  });

  it("is a no-op in default mode when already unlocked or not idle", () => {
    const audio = createMockAudio();
    let idle = false;
    const unregister = registerAudioElement(audio, {
      isIdle: () => idle,
      clearLoaded: vi.fn(),
    });

    try {
      primeAudioPlayback();
      expect(audio.play).not.toHaveBeenCalled();

      idle = true;
      markAudioUnlocked(audio);
      primeAudioPlayback();
      expect(audio.play).not.toHaveBeenCalled();
    } finally {
      unregister();
    }
  });

  it("handles forceWhenPaused: leaves playing element untouched, clears loaded and primes when paused", async () => {
    const audio = createMockAudio({ paused: false, src: "http://example.com/track.m4a" });
    let loaded = true;
    const clearLoaded = vi.fn(() => {
      loaded = false;
    });
    const unregister = registerAudioElement(audio, {
      isIdle: () => !loaded,
      clearLoaded,
    });

    try {
      primeAudioPlayback({ forceWhenPaused: true });
      expect(clearLoaded).not.toHaveBeenCalled();
      expect(audio.play).not.toHaveBeenCalled();
      expect(audio.src).toBe("http://example.com/track.m4a");

      audio.paused = true;
      primeAudioPlayback({ forceWhenPaused: true });
      expect(clearLoaded).toHaveBeenCalledTimes(1);
      expect(audio.src).toBe(SILENT_WAV_DATA_URI);
      expect(audio.play).toHaveBeenCalledTimes(1);

      await Promise.resolve();
      expect(isAudioUnlocked(audio)).toBe(true);
    } finally {
      unregister();
    }
  });

  it("prevents a late-resolving priming promise from pausing a real track after clearPrimingAudio", async () => {
    let resolvePlay!: () => void;
    const playPromise = new Promise<void>((resolve) => {
      resolvePlay = resolve;
    });
    const audio = createMockAudio({
      play: vi.fn(() => playPromise),
    });
    const unregister = registerAudioElement(audio, {
      isIdle: () => true,
      clearLoaded: vi.fn(),
    });

    try {
      primeAudioPlayback();
      expect(isPrimingAudio(audio)).toBe(true);

      clearPrimingAudio(audio);
      expect(isPrimingAudio(audio)).toBe(false);

      resolvePlay();
      await playPromise;

      expect(isAudioUnlocked(audio)).toBe(true);
      expect(audio.pause).not.toHaveBeenCalled();
    } finally {
      unregister();
    }
  });

  it("allows re-priming after resetAudioUnlock", async () => {
    const audio = createMockAudio();
    const unregister = registerAudioElement(audio, {
      isIdle: () => true,
      clearLoaded: vi.fn(),
    });

    try {
      primeAudioPlayback();
      await Promise.resolve();
      expect(isAudioUnlocked(audio)).toBe(true);

      primeAudioPlayback();
      expect(audio.play).toHaveBeenCalledTimes(1);

      resetAudioUnlock(audio);
      expect(isAudioUnlocked(audio)).toBe(false);

      primeAudioPlayback();
      await Promise.resolve();
      expect(audio.play).toHaveBeenCalledTimes(2);
    } finally {
      unregister();
    }
  });
});
