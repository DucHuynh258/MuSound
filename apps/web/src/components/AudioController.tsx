"use client";

import { useEffect, useRef } from "react";
import { getTrackStreamUrl, probeTrackStream } from "../lib/api";
import { type AudioSourceKind, isLocalTrack, resolveTrackAudioSource } from "../lib/localLibrary";
import {
  bindMediaSessionHandlers,
  syncMediaSessionMetadata,
  syncMediaSessionPlayback,
} from "../lib/mediaSession";
import { resolveAudioErrorFallback } from "../lib/playbackFallback";
import { useAuthStore } from "../store/authStore";
import { useLibraryStore } from "../store/libraryStore";
import { useOfflineStore } from "../store/offlineStore";
import { usePlayerStore } from "../store/playerStore";
import { useTracksStore } from "../store/tracksStore";
import { YouTubeIframePlayer } from "./YouTubeIframePlayer";

export function AudioController() {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const loadedTrackIdRef = useRef<string | null>(null);
  const loadedSourceRef = useRef<AudioSourceKind | null>(null);
  const recordedTrackIdRef = useRef<string | null>(null);
  const lastSeekSeqRef = useRef<number>(0);

  const currentTrack = usePlayerStore((state) => state.currentTrack);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const playbackMode = usePlayerStore((state) => state.playbackMode);
  const currentTime = usePlayerStore((state) => state.currentTime);
  const duration = usePlayerStore((state) => state.duration);
  const seekRequest = usePlayerStore((state) => state.seekRequest);
  const volume = usePlayerStore((state) => state.volume);
  const isMuted = usePlayerStore((state) => state.isMuted);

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

    if (!currentTrack || playbackMode === "youtube_iframe") {
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
      loadedTrackIdRef.current = null;
      loadedSourceRef.current = null;
      recordedTrackIdRef.current = null;
      return;
    }

    if (loadedTrackIdRef.current !== currentTrack.id) {
      loadedTrackIdRef.current = currentTrack.id;
      const resolved = resolveTrackAudioSource(currentTrack, {
        getOfflinePath: (trackId) => useOfflineStore.getState().getOfflinePath(trackId),
      });
      loadedSourceRef.current = resolved.source;
      audio.src = resolved.src;
      audio.load();
    }

    if (isPlaying) {
      const playPromise = audio.play();
      if (playPromise && typeof playPromise.catch === "function") {
        playPromise.catch(() => {
          setIsPlaying(false);
        });
      }
    } else {
      audio.pause();
    }
  }, [currentTrack, isPlaying, playbackMode, setIsPlaying]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) {
      return;
    }
    audio.volume = Math.min(1, Math.max(0, volume));
    audio.muted = isMuted;
  }, [volume, isMuted]);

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

    if (usePlayerStore.getState().isPlaying && audio.paused) {
      const playPromise = audio.play();
      if (playPromise && typeof playPromise.catch === "function") {
        playPromise.catch(() => {
          setIsPlaying(false);
        });
      }
    }
  }, [seekRequest, playbackMode, setIsPlaying]);

  useEffect(() => {
    syncMediaSessionMetadata(currentTrack);
  }, [currentTrack]);

  useEffect(() => {
    if (currentTrack && !isLocalTrack(currentTrack) && !useAuthStore.getState().isOfflineMode) {
      useLibraryStore.getState().syncTrack(currentTrack);
      if (currentTrack.isCached || currentTrack.cacheStatus === "cached") {
        useTracksStore.getState().upsertTrack(currentTrack);
      }
    }
  }, [currentTrack]);

  useEffect(() => {
    syncMediaSessionPlayback({
      track: currentTrack,
      isPlaying,
      currentTime,
      duration,
    });
  }, [currentTrack, isPlaying, currentTime, duration]);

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
          if (usePlayerStore.getState().playbackMode === "youtube_iframe") {
            return;
          }
          const audio = event.currentTarget;
          syncProgress(
            audio.currentTime,
            Number.isFinite(audio.duration) ? audio.duration : undefined
          );
        }}
        onDurationChange={(event) => {
          if (usePlayerStore.getState().playbackMode === "youtube_iframe") {
            return;
          }
          const audio = event.currentTarget;
          if (Number.isFinite(audio.duration) && audio.duration > 0) {
            syncProgress(audio.currentTime, audio.duration);
          }
        }}
        onTimeUpdate={(event) => {
          if (usePlayerStore.getState().playbackMode === "youtube_iframe") {
            return;
          }
          const audio = event.currentTarget;
          syncProgress(
            audio.currentTime,
            Number.isFinite(audio.duration) ? audio.duration : undefined
          );
        }}
        onPlay={() => {
          const state = usePlayerStore.getState();
          if (state.playbackMode === "audio") {
            setIsPlaying(true);
            if (
              state.currentTrack &&
              !isLocalTrack(state.currentTrack) &&
              recordedTrackIdRef.current !== state.currentTrack.id
            ) {
              recordedTrackIdRef.current = state.currentTrack.id;
              void useLibraryStore
                .getState()
                .recordPlay(state.currentTrack, { syncServer: false });
            }
          }
        }}
        onPause={() => {
          if (usePlayerStore.getState().playbackMode === "audio") {
            setIsPlaying(false);
          }
        }}
        onEnded={() => {
          if (usePlayerStore.getState().playbackMode === "audio") {
            handleTrackEnded();
          }
        }}
        onError={() => {
          const state = usePlayerStore.getState();
          if (state.currentTrack && state.playbackMode === "audio") {
            const failedTrack = state.currentTrack;
            const currentSource = loadedSourceRef.current;
            void resolveAudioErrorFallback(failedTrack, {
              probeStream: probeTrackStream,
              activateIframeFallback,
              setPlaybackError,
              isOfflineMode: useAuthStore.getState().isOfflineMode,
              isOfflineSrc: currentSource === "offline",
              fallbackToOnlineStream: () => {
                const audio = audioRef.current;
                if (!audio || loadedTrackIdRef.current !== failedTrack.id) {
                  return;
                }
                loadedSourceRef.current = "stream";
                audio.src = getTrackStreamUrl(failedTrack.id);
                audio.load();
                if (usePlayerStore.getState().isPlaying) {
                  const playPromise = audio.play();
                  if (playPromise && typeof playPromise.catch === "function") {
                    playPromise.catch(() => {
                      setIsPlaying(false);
                    });
                  }
                }
              },
            });
          }
        }}
      />
      <YouTubeIframePlayer />
    </>
  );
}
