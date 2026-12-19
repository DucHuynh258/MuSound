"use client";

import { ChevronDown, ChevronUp, Youtube } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { isLocalTrack } from "../lib/localLibrary";
import { useLibraryStore } from "../store/libraryStore";
import { usePlayerStore } from "../store/playerStore";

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
        onError?: () => void;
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
        reject(new Error("Không thể tải trình phát dự phòng YouTube"));
      };
      document.head.appendChild(script);
    }
  });

  return ytApiPromise;
}

export function YouTubeIframePlayer() {
  const currentTrack = usePlayerStore((state) => state.currentTrack);
  const playbackMode = usePlayerStore((state) => state.playbackMode);
  const fallbackReason = usePlayerStore((state) => state.fallbackReason);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const volume = usePlayerStore((state) => state.volume);
  const isMuted = usePlayerStore((state) => state.isMuted);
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
  const [collapsed, setCollapsed] = useState(false);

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
          },
          events: {
            onReady: () => {
              if (cancelled) {
                return;
              }
              readyRef.current = true;
              const player = playerRef.current;
              if (!player) {
                return;
              }
              const playerState = usePlayerStore.getState();
              syncYouTubePlayerVolume(player, playerState.volume, playerState.isMuted);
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
            onError: () => {
              if (!cancelled) {
                setPlaybackError("Trình phát dự phòng YouTube không thể phát video này.");
              }
            },
          },
        });
      })
      .catch(() => {
        if (!cancelled) {
          setPlaybackError("Không thể tải trình phát dự phòng YouTube.");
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
    syncYouTubePlayerVolume(playerRef.current, volume, isMuted);
  }, [isActive, volume, isMuted]);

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
    <aside
      aria-label="Trình phát dự phòng YouTube"
      className="apple-glass fixed bottom-36 right-3 z-20 w-72 overflow-hidden rounded-2xl p-2.5 min-[900px]:bottom-24 min-[900px]:right-6"
    >
      <div className="flex items-center justify-between gap-2 px-1 pb-1.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <Youtube className="h-4 w-4 shrink-0 text-[var(--accent-text)]" aria-hidden="true" />
          <span className="truncate text-[12px] font-semibold text-[var(--label)]">
            Dự phòng YouTube
          </span>
        </div>

        <button
          type="button"
          onClick={() => setCollapsed((prev) => !prev)}
          aria-label={collapsed ? "Mở rộng trình phát YouTube" : "Thu gọn trình phát YouTube"}
          className="flex h-11 w-11 items-center justify-center rounded-lg text-[var(--label-2)] transition-colors hover:bg-[var(--fill-subtle)] hover:text-[var(--label)] min-[900px]:h-7 min-[900px]:w-7"
        >
          {collapsed ? (
            <ChevronUp className="h-4 w-4" aria-hidden="true" />
          ) : (
            <ChevronDown className="h-4 w-4" aria-hidden="true" />
          )}
        </button>
      </div>

      {fallbackReason && !collapsed ? (
        <p className="px-1 pb-2 text-[11px] leading-snug text-[var(--label-2)]">
          {fallbackReason}
        </p>
      ) : null}

      <div
        ref={containerRef}
        className={
          collapsed
            ? "pointer-events-none h-px w-px overflow-hidden opacity-0"
            : "aspect-video w-full overflow-hidden rounded-xl bg-black"
        }
      />
    </aside>
  );
}
