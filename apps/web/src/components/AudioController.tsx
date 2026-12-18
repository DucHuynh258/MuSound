"use client";

import { useEffect, useRef } from "react";
import { getTrackStreamUrl } from "../lib/api";
import { usePlayerStore } from "../store/playerStore";

export function AudioController() {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const loadedTrackIdRef = useRef<string | null>(null);
  const lastSeekSeqRef = useRef<number>(0);

  const currentTrack = usePlayerStore((state) => state.currentTrack);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const seekRequest = usePlayerStore((state) => state.seekRequest);
  const syncProgress = usePlayerStore((state) => state.syncProgress);
  const setIsPlaying = usePlayerStore((state) => state.setIsPlaying);
  const setPlaybackError = usePlayerStore((state) => state.setPlaybackError);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) {
      return;
    }

    if (!currentTrack) {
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
  }, [currentTrack, isPlaying, setIsPlaying]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !seekRequest) {
      return;
    }
    if (seekRequest.seq === lastSeekSeqRef.current) {
      return;
    }
    lastSeekSeqRef.current = seekRequest.seq;
    audio.currentTime = seekRequest.time;
  }, [seekRequest]);

  return (
    <audio
      ref={audioRef}
      preload="metadata"
      onLoadedMetadata={(event) => {
        const audio = event.currentTarget;
        syncProgress(audio.currentTime, Number.isFinite(audio.duration) ? audio.duration : undefined);
      }}
      onDurationChange={(event) => {
        const audio = event.currentTarget;
        if (Number.isFinite(audio.duration) && audio.duration > 0) {
          syncProgress(audio.currentTime, audio.duration);
        }
      }}
      onTimeUpdate={(event) => {
        const audio = event.currentTarget;
        syncProgress(audio.currentTime, Number.isFinite(audio.duration) ? audio.duration : undefined);
      }}
      onPlay={() => setIsPlaying(true)}
      onPause={() => setIsPlaying(false)}
      onEnded={() => setIsPlaying(false)}
      onError={() => {
        if (usePlayerStore.getState().currentTrack) {
          setPlaybackError("Không thể phát tệp âm thanh này. Vui lòng thử lại.");
        }
      }}
    />
  );
}
