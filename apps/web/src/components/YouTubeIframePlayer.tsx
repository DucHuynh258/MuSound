"use client";

import { useEffect, useRef } from "react";
import { isLocalTrack } from "../lib/localLibrary";
import { useLibraryStore } from "../store/libraryStore";
import { usePlayerStore } from "../store/playerStore";
import { useSleepTimerStore } from "../store/sleepTimerStore";

interface YTPlayerInstance {
  playVideo: () => void;
  pauseVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead: boolean) => void;
  loadVideoById: (videoId: string) => void;
  setVolume: (volume: number) => void;
  mute: () => void;
  unMute: () => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  destroy: () => void;
}

function syncYouTubePlayerVolume(
  player: YTPlayerInstance,
  volume: number,
  isMuted: boolean
): void {
  const clampedPercent = Math.round(Math.min(1, Math.max(0, volume)) * 100);
  player.setVolume(clampedPercent);
  if (isMuted) {
    player.mute();
  } else {
    player.unMute();
  }
}

interface YTPlayerEvent {
  data: number;
}

interface YTNamespace {
  Player: new (
    element: HTMLElement,
    options: {
      videoId: string;
      width?: string | number;
      height?: string | number;
      playerVars?: Record<string, string | number>;
      events?: {
        onReady?: () => void;
        onStateChange?: (event: YTPlayerEvent) => void;
        onError?: (event?: YTPlayerEvent) => void;
      };
    }
  ) => YTPlayerInstance;
  PlayerState?: {
    ENDED: number;
    PLAYING: number;
    PAUSED: number;
  };
}

declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let ytApiPromise: Promise<YTNamespace> | null = null;

function loadYouTubeIframeApi(): Promise<YTNamespace> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("Window unavailable"));
  }
  if (window.YT?.Player) {
    return Promise.resolve(window.YT);
  }
  if (ytApiPromise) {
    return ytApiPromise;
  }

  ytApiPromise = new Promise<YTNamespace>((resolve, reject) => {
    const previousReady = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      previousReady?.();
      if (window.YT?.Player) {
        resolve(window.YT);
      } else {
        reject(new Error("YouTube IFrame API failed to initialize"));
      }
    };

    const existingScript = document.querySelector<HTMLScriptElement>(
      'script[src="https://www.youtube.com/iframe_api"]'
    );
    if (!existingScript) {
      const script = document.createElement("script");
      script.src = "https://www.youtube.com/iframe_api";
      script.async = true;
      script.onerror = () => {
        ytApiPromise = null;
        reject(new Error("Không thể khởi tạo trình phát nhạc"));
      };
      document.head.appendChild(script);
    }
  });

  return ytApiPromise;
}

export function YouTubeIframePlayer() {
  const currentTrack = usePlayerStore((state) => state.currentTrack);
  const playbackMode = usePlayerStore((state) => state.playbackMode);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const volume = usePlayerStore((state) => state.volume);
  const isMuted = usePlayerStore((state) => state.isMuted);
  const sleepFadeGain = useSleepTimerStore((state) => state.fadeGain);
  const seekRequest = usePlayerStore((state) => state.seekRequest);
  const syncProgress = usePlayerStore((state) => state.syncProgress);
  const setIsPlaying = usePlayerStore((state) => state.setIsPlaying);
  const setPlaybackError = usePlayerStore((state) => state.setPlaybackError);

  const isActive =
    playbackMode === "youtube_iframe" &&
    currentTrack?.sourceType === "youtube" &&
    Boolean(currentTrack.sourceId);
  const videoId = isActive ? currentTrack!.sourceId! : null;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<YTPlayerInstance | null>(null);
  const readyRef = useRef(false);
  const recordedTrackIdRef = useRef<string | null>(null);
  const lastSeekSeqRef = useRef(0);

  useEffect(() => {
    if (!isActive || !videoId) {
      readyRef.current = false;
      recordedTrackIdRef.current = null;
      playerRef.current?.destroy();
      playerRef.current = null;
      return;
    }

    let cancelled = false;

    void loadYouTubeIframeApi()
      .then((YT) => {
        if (cancelled || !containerRef.current) {
          return;
        }
        containerRef.current.innerHTML = "";
        const mountNode = document.createElement("div");
        containerRef.current.appendChild(mountNode);

        playerRef.current = new YT.Player(mountNode, {
          videoId,
          width: "100%",
          height: "100%",
          playerVars: {
            autoplay: 1,
            playsinline: 1,
            rel: 0,
            modestbranding: 1,
            ...(typeof window !== "undefined" && window.location.origin.startsWith("http")
              ? { origin: window.location.origin }
              : {}),
          },
          events: {
            onReady: () => {
              if (cancelled) {
                return;
              }
              readyRef.current = true;
              const iframe = containerRef.current?.querySelector("iframe");
              if (iframe) {
                iframe.tabIndex = -1;
              }
              const player = playerRef.current;
              if (!player) {
                return;
              }
              const playerState = usePlayerStore.getState();
              syncYouTubePlayerVolume(
                player,
                playerState.volume * useSleepTimerStore.getState().fadeGain,
                playerState.isMuted
              );
              if (playerState.isPlaying) {
                player.playVideo();
              } else {
                player.pauseVideo();
              }
            },
            onStateChange: (event) => {
              if (cancelled) {
                return;
              }
              const stateCode = event.data;
              const playingCode = YT.PlayerState?.PLAYING ?? 1;
              const pausedCode = YT.PlayerState?.PAUSED ?? 2;
              const endedCode = YT.PlayerState?.ENDED ?? 0;

              if (stateCode === playingCode) {
                setIsPlaying(true);
                const activeTrack = usePlayerStore.getState().currentTrack;
                if (
                  activeTrack &&
                  !isLocalTrack(activeTrack) &&
                  recordedTrackIdRef.current !== activeTrack.id
                ) {
                  recordedTrackIdRef.current = activeTrack.id;
                  void useLibraryStore
                    .getState()
                    .recordPlay(activeTrack, { syncServer: true });
                }
              } else if (stateCode === pausedCode) {
                setIsPlaying(false);
              } else if (stateCode === endedCode) {
                usePlayerStore.getState().handleTrackEnded();
              }
            },
            onError: (event) => {
              if (!cancelled) {
                const code = event?.data;
                if (code === 101 || code === 150) {
                  setPlaybackError(
                    "Chủ sở hữu video không cho phép phát nhúng bài hát này trên web."
                  );
                } else {
                  setPlaybackError("Không thể phát bài hát này lúc này.");
                }
              }
            },
          },
        });
        const createdIframe = containerRef.current?.querySelector("iframe");
        if (createdIframe) {
          createdIframe.tabIndex = -1;
        }
      })
      .catch(() => {
        if (!cancelled) {
          setPlaybackError("Không thể phát bài hát này lúc này.");
        }
      });

    return () => {
      cancelled = true;
      readyRef.current = false;
      playerRef.current?.destroy();
      playerRef.current = null;
    };
  }, [isActive, videoId, setIsPlaying, setPlaybackError]);

  useEffect(() => {
    if (!isActive || !readyRef.current || !playerRef.current) {
      return;
    }
    if (isPlaying) {
      playerRef.current.playVideo();
    } else {
      playerRef.current.pauseVideo();
    }
  }, [isActive, isPlaying]);

  useEffect(() => {
    if (!isActive || !readyRef.current || !playerRef.current) {
      return;
    }
    syncYouTubePlayerVolume(playerRef.current, volume * sleepFadeGain, isMuted);
  }, [isActive, volume, isMuted, sleepFadeGain]);

  useEffect(() => {
    if (!isActive || !readyRef.current || !playerRef.current || !seekRequest) {
      return;
    }
    if (seekRequest.seq === lastSeekSeqRef.current) {
      return;
    }
    lastSeekSeqRef.current = seekRequest.seq;
    playerRef.current.seekTo(seekRequest.time, true);
  }, [isActive, seekRequest]);

  useEffect(() => {
    if (!isActive) {
      return;
    }
    const timer = window.setInterval(() => {
      const player = playerRef.current;
      if (!player || !readyRef.current) {
        return;
      }
      const time = player.getCurrentTime();
      const dur = player.getDuration();
      if (Number.isFinite(time) && time >= 0) {
        syncProgress(time, Number.isFinite(dur) && dur > 0 ? dur : undefined);
      }
    }, 500);

    return () => window.clearInterval(timer);
  }, [isActive, syncProgress]);

  if (!isActive || !currentTrack) {
    return null;
  }

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      className="pointer-events-none fixed bottom-0 right-0 -z-10 h-[200px] w-[200px] overflow-hidden opacity-0"
    />
  );
}
