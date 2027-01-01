"use client";

import { useEffect, useRef } from "react";
import { getTrackPreloadStreamUrl, getTrackStreamUrl, probeTrackStream } from "../lib/api";
import {
  clearPrimingAudio,
  isPrimingAudio,
  markAudioUnlocked,
  primeAudioPlayback,
  registerAudioElement,
  resetAudioUnlock,
} from "../lib/audioGestureUnlock";
import { createAudioPlaybackController } from "../lib/audioPlaybackSync";
import { isLocalTrack, resolveTrackAudioSource } from "../lib/localLibrary";
import {
  bindMediaSessionHandlers,
  syncMediaSessionMetadata,
  syncMediaSessionPlayback,
} from "../lib/mediaSession";
import { resolveAudioErrorFallback } from "../lib/playbackFallback";
import { useAuthStore } from "../store/authStore";
import { useLibraryStore } from "../store/libraryStore";
import { useOfflineStore } from "../store/offlineStore";
import { PREFETCH_REMAINING_SEC, usePlayerStore } from "../store/playerStore";
import { useSleepTimerStore } from "../store/sleepTimerStore";
import { useToastStore } from "../store/toastStore";
import { useTracksStore } from "../store/tracksStore";
import { YouTubeIframePlayer } from "./YouTubeIframePlayer";

export function AudioController() {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const preloadAudioRef = useRef<HTMLAudioElement | null>(null);
  const preloadedTrackIdRef = useRef<string | null>(null);
  const playbackControllerRef = useRef(createAudioPlaybackController());
  const recordedTrackIdRef = useRef<string | null>(null);
  const lastSeekSeqRef = useRef<number>(0);
  const lastSyncedMediaTimeRef = useRef<number>(-Infinity);

  const currentTrack = usePlayerStore((state) => state.currentTrack);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const playbackMode = usePlayerStore((state) => state.playbackMode);
  const seekRequest = usePlayerStore((state) => state.seekRequest);
  const volume = usePlayerStore((state) => state.volume);
  const isMuted = usePlayerStore((state) => state.isMuted);
  const sleepMode = useSleepTimerStore((state) => state.mode);
  const sleepFadeGain = useSleepTimerStore((state) => state.fadeGain);

  const syncProgress = usePlayerStore((state) => state.syncProgress);
  const setIsPlaying = usePlayerStore((state) => state.setIsPlaying);
  const setPlaybackError = usePlayerStore((state) => state.setPlaybackError);
  const activateIframeFallback = usePlayerStore((state) => state.activateIframeFallback);
  const handleTrackEnded = usePlayerStore((state) => state.handleTrackEnded);
  const resume = usePlayerStore((state) => state.resume);
  const pause = usePlayerStore((state) => state.pause);
  const prevTrack = usePlayerStore((state) => state.prevTrack);
  const nextTrack = usePlayerStore((state) => state.nextTrack);
  const seekTo = usePlayerStore((state) => state.seekTo);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) {
      return;
    }

    const unregister = registerAudioElement(audio, {
      isIdle: () => playbackControllerRef.current.getLoadedTrackId() === null,
      clearLoaded: () => playbackControllerRef.current.reset(),
    });

    const handleGesture = () => {
      primeAudioPlayback();
    };
    window.addEventListener("click", handleGesture, { capture: true, passive: true });
    window.addEventListener("touchend", handleGesture, { capture: true, passive: true });

    return () => {
      window.removeEventListener("click", handleGesture, { capture: true });
      window.removeEventListener("touchend", handleGesture, { capture: true });
      unregister();
    };
  }, []);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) {
      return;
    }

    if (!currentTrack || playbackMode === "youtube_iframe") {
      recordedTrackIdRef.current = null;
      clearPrimingAudio(audio);
      resetAudioUnlock(audio);
    } else {
      clearPrimingAudio(audio);
    }

    playbackControllerRef.current.syncPlayback(audio, {
      track: currentTrack,
      isPlaying,
      playbackMode,
      resolveSource: (track) =>
        resolveTrackAudioSource(track, {
          getOfflinePath: (trackId) => useOfflineStore.getState().getOfflinePath(trackId),
        }),
      onPlayRejected: () => {
        setIsPlaying(false);
      },
    });
  }, [currentTrack, isPlaying, playbackMode, setIsPlaying]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) {
      return;
    }
    audio.volume = Math.min(1, Math.max(0, volume * sleepFadeGain));
    audio.muted = isMuted;
  }, [volume, isMuted, sleepFadeGain]);

  useEffect(() => {
    if (sleepMode !== "countdown") {
      return;
    }
    const runTick = () => {
      const wasPlaying = usePlayerStore.getState().isPlaying;
      const { expired } = useSleepTimerStore.getState().tick(Date.now(), wasPlaying);
      if (expired) {
        usePlayerStore.getState().pause();
        useToastStore
          .getState()
          .showToast(
            wasPlaying
              ? "Đã hết hẹn giờ ngủ · Đã tạm dừng nhạc"
              : "Đã kết thúc hẹn giờ ngủ"
          );
      }
    };
    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        runTick();
      }
    };
    runTick();
    const timer = window.setInterval(runTick, 250);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [sleepMode]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !seekRequest || playbackMode === "youtube_iframe") {
      return;
    }
    if (seekRequest.seq === lastSeekSeqRef.current) {
      return;
    }
    lastSeekSeqRef.current = seekRequest.seq;
    audio.currentTime = seekRequest.time;

    const state = usePlayerStore.getState();
    if (state.isPlaying && audio.paused && state.currentTrack) {
      playbackControllerRef.current.requestPlay(audio, state.currentTrack.id, () => {
        setIsPlaying(false);
      });
    }
  }, [seekRequest, playbackMode, setIsPlaying]);

  useEffect(() => {
    syncMediaSessionMetadata(currentTrack);
  }, [currentTrack]);

  useEffect(() => {
    if (currentTrack && !isLocalTrack(currentTrack) && !useAuthStore.getState().isOfflineMode) {
      useLibraryStore.getState().syncTrack(currentTrack);
      if (currentTrack.sourceType === "upload") {
        useTracksStore.getState().upsertTrack(currentTrack);
      }
    }
  }, [currentTrack]);

  useEffect(() => {
    const state = usePlayerStore.getState();
    lastSyncedMediaTimeRef.current = state.currentTime;
    syncMediaSessionPlayback({
      track: currentTrack,
      isPlaying,
      currentTime: state.currentTime,
      duration: state.duration,
    });
  }, [currentTrack, isPlaying, seekRequest]);

  useEffect(() => {
    return usePlayerStore.subscribe((state, prev) => {
      const durationChanged = state.duration !== prev.duration;
      const timeDrifted = Math.abs(state.currentTime - lastSyncedMediaTimeRef.current) >= 2;
      if (!durationChanged && !timeDrifted) {
        return;
      }
      lastSyncedMediaTimeRef.current = state.currentTime;
      syncMediaSessionPlayback({
        track: state.currentTrack,
        isPlaying: state.isPlaying,
        currentTime: state.currentTime,
        duration: state.duration,
      });
    });
  }, []);

  useEffect(() => {
    const clearPreload = (preloadAudio: HTMLAudioElement | null) => {
      if (preloadedTrackIdRef.current !== null) {
        preloadedTrackIdRef.current = null;
        if (preloadAudio) {
          preloadAudio.removeAttribute("src");
          preloadAudio.load();
        }
      }
    };

    const evaluatePreload = (state: ReturnType<typeof usePlayerStore.getState>) => {
      const preloadAudio = preloadAudioRef.current;
      if (!preloadAudio) {
        return;
      }
      if (
        !state.currentTrack ||
        state.playbackMode !== "audio" ||
        useAuthStore.getState().isOfflineMode
      ) {
        clearPreload(preloadAudio);
        return;
      }

      const nextUp = state.queue[1];
      if (!nextUp || isLocalTrack(nextUp)) {
        clearPreload(preloadAudio);
        return;
      }

      if (preloadedTrackIdRef.current && preloadedTrackIdRef.current !== nextUp.id) {
        clearPreload(preloadAudio);
      }

      const isCachedNext = nextUp.isCached || nextUp.cacheStatus === "cached";
      if (!state.isPlaying || !isCachedNext) {
        return;
      }
      if (useOfflineStore.getState().getOfflinePath(nextUp.id)) {
        clearPreload(preloadAudio);
        return;
      }

      const effectiveDuration =
        state.currentTrack.durationSec > 0 ? state.currentTrack.durationSec : state.duration;
      const shouldPreload =
        effectiveDuration > 0 &&
        effectiveDuration - state.currentTime <= PREFETCH_REMAINING_SEC;

      if (shouldPreload && preloadedTrackIdRef.current !== nextUp.id) {
        preloadedTrackIdRef.current = nextUp.id;
        preloadAudio.src = getTrackPreloadStreamUrl(nextUp.id);
        preloadAudio.load();
      }
    };

    evaluatePreload(usePlayerStore.getState());
    const unsubscribe = usePlayerStore.subscribe((state) => {
      evaluatePreload(state);
    });
    return () => {
      unsubscribe();
      clearPreload(preloadAudioRef.current);
    };
  }, []);

  useEffect(() => {
    return bindMediaSessionHandlers({
      play: resume,
      pause,
      previoustrack: prevTrack,
      nexttrack: () => nextTrack(),
      seekTo,
    });
  }, [resume, pause, prevTrack, nextTrack, seekTo]);

  return (
    <>
      <audio
        ref={audioRef}
        preload="metadata"
        onLoadedMetadata={(event) => {
          if (
            isPrimingAudio(event.currentTarget) ||
            !playbackControllerRef.current.getLoadedTrackId() ||
            usePlayerStore.getState().playbackMode === "youtube_iframe"
          ) {
            return;
          }
          const audio = event.currentTarget;
          syncProgress(
            audio.currentTime,
            Number.isFinite(audio.duration) ? audio.duration : undefined
          );
        }}
        onDurationChange={(event) => {
          if (
            isPrimingAudio(event.currentTarget) ||
            !playbackControllerRef.current.getLoadedTrackId() ||
            usePlayerStore.getState().playbackMode === "youtube_iframe"
          ) {
            return;
          }
          const audio = event.currentTarget;
          if (Number.isFinite(audio.duration) && audio.duration > 0) {
            syncProgress(audio.currentTime, audio.duration);
          }
        }}
        onTimeUpdate={(event) => {
          if (
            isPrimingAudio(event.currentTarget) ||
            !playbackControllerRef.current.getLoadedTrackId() ||
            usePlayerStore.getState().playbackMode === "youtube_iframe"
          ) {
            return;
          }
          const audio = event.currentTarget;
          syncProgress(
            audio.currentTime,
            Number.isFinite(audio.duration) ? audio.duration : undefined
          );
        }}
        onPlay={(event) => {
          if (isPrimingAudio(event.currentTarget)) {
            return;
          }
          const state = usePlayerStore.getState();
          if (
            state.playbackMode === "audio" &&
            state.currentTrack &&
            playbackControllerRef.current.getLoadedTrackId() === state.currentTrack.id
          ) {
            markAudioUnlocked(event.currentTarget);
          }
          const result = playbackControllerRef.current.handlePlayEvent(event.currentTarget, {
            playbackMode: state.playbackMode,
            currentTrackId: state.currentTrack?.id ?? null,
            isPlaying: state.isPlaying,
          });
          if (result.shouldSyncPlaying) {
            setIsPlaying(true);
          }
          if (
            result.shouldRecordPlay &&
            state.currentTrack &&
            !isLocalTrack(state.currentTrack) &&
            recordedTrackIdRef.current !== state.currentTrack.id
          ) {
            recordedTrackIdRef.current = state.currentTrack.id;
            void useLibraryStore
              .getState()
              .recordPlay(state.currentTrack, { syncServer: false });
          }
        }}
        onPause={(event) => {
          const state = usePlayerStore.getState();
          const shouldSyncPaused = playbackControllerRef.current.handlePauseEvent(
            event.currentTarget,
            {
              playbackMode: state.playbackMode,
              currentTrackId: state.currentTrack?.id ?? null,
              isPlaying: state.isPlaying,
            }
          );
          if (shouldSyncPaused) {
            setIsPlaying(false);
          }
        }}
        onEnded={(event) => {
          if (
            isPrimingAudio(event.currentTarget) ||
            !playbackControllerRef.current.getLoadedTrackId()
          ) {
            return;
          }
          if (usePlayerStore.getState().playbackMode === "audio") {
            handleTrackEnded();
          }
        }}
        onError={(event) => {
          if (
            isPrimingAudio(event.currentTarget) ||
            !playbackControllerRef.current.getLoadedTrackId()
          ) {
            return;
          }
          const state = usePlayerStore.getState();
          if (state.currentTrack && state.playbackMode === "audio") {
            const failedTrack = state.currentTrack;
            const currentSource = playbackControllerRef.current.getLoadedSource();
            const isStillActiveTrack = () =>
              playbackControllerRef.current.getLoadedTrackId() === failedTrack.id &&
              usePlayerStore.getState().currentTrack?.id === failedTrack.id;
            void resolveAudioErrorFallback(failedTrack, {
              probeStream: probeTrackStream,
              activateIframeFallback: (reason) => {
                if (isStillActiveTrack()) {
                  activateIframeFallback(reason);
                }
              },
              setPlaybackError: (message) => {
                if (isStillActiveTrack()) {
                  setPlaybackError(message);
                }
              },
              isOfflineMode: useAuthStore.getState().isOfflineMode,
              isOfflineSrc: currentSource === "offline",
              fallbackToOnlineStream: () => {
                const audio = audioRef.current;
                if (!audio || !isStillActiveTrack()) {
                  return;
                }
                playbackControllerRef.current.setLoadedSource("stream");
                audio.src = getTrackStreamUrl(failedTrack.id);
                audio.load();
                if (usePlayerStore.getState().isPlaying) {
                  playbackControllerRef.current.requestPlay(audio, failedTrack.id, () => {
                    setIsPlaying(false);
                  });
                }
              },
            });
          }
        }}
      />
      <audio
        ref={preloadAudioRef}
        preload="auto"
        muted
        aria-hidden="true"
        tabIndex={-1}
      />
      <YouTubeIframePlayer />
    </>
  );
}
