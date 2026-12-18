"use client";

import { useEffect, useRef } from "react";
import { getTrackStreamUrl, probeTrackStream } from "../lib/api";
import { resolveAudioErrorFallback } from "../lib/playbackFallback";
import { usePlayerStore } from "../store/playerStore";
import { YouTubeIframePlayer } from "./YouTubeIframePlayer";

export function AudioController() {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const loadedTrackIdRef = useRef<string | null>(null);
  const lastSeekSeqRef = useRef<number>(0);

  const currentTrack = usePlayerStore((state) => state.currentTrack);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const playbackMode = usePlayerStore((state) => state.playbackMode);
  const seekRequest = usePlayerStore((state) => state.seekRequest);
  const syncProgress = usePlayerStore((state) => state.syncProgress);
  const setIsPlaying = usePlayerStore((state) => state.setIsPlaying);
  const setPlaybackError = usePlayerStore((state) => state.setPlaybackError);
  const activateIframeFallback = usePlayerStore((state) => state.activateIframeFallback);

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
      return;
    }

    if (loadedTrackIdRef.current !== currentTrack.id) {
      loadedTrackIdRef.current = currentTrack.id;
      audio.src = getTrackStreamUrl(currentTrack.id);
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
    if (!audio || !seekRequest || playbackMode === "youtube_iframe") {
      return;
    }
    if (seekRequest.seq === lastSeekSeqRef.current) {
      return;
    }
    lastSeekSeqRef.current = seekRequest.seq;
    audio.currentTime = seekRequest.time;
  }, [seekRequest, playbackMode]);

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
          syncProgress(audio.currentTime, Number.isFinite(audio.duration) ? audio.duration : undefined);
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
          syncProgress(audio.currentTime, Number.isFinite(audio.duration) ? audio.duration : undefined);
        }}
        onPlay={() => {
          if (usePlayerStore.getState().playbackMode === "audio") {
            setIsPlaying(true);
          }
        }}
        onPause={() => {
          if (usePlayerStore.getState().playbackMode === "audio") {
            setIsPlaying(false);
          }
        }}
        onEnded={() => {
          if (usePlayerStore.getState().playbackMode === "audio") {
            setIsPlaying(false);
          }
        }}
        onError={() => {
          const state = usePlayerStore.getState();
          if (state.currentTrack && state.playbackMode === "audio") {
            void resolveAudioErrorFallback(state.currentTrack, {
              probeStream: probeTrackStream,
              activateIframeFallback,
              setPlaybackError,
            });
          }
        }}
      />
      <YouTubeIframePlayer />
    </>
  );
}
