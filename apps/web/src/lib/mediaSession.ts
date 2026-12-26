import { resolveAbsoluteApiBaseUrl } from "./api";
import { getMediaSessionArtwork } from "./artworkUrl";
import type { PlayableTrack } from "./localLibrary";

export interface MediaMetadataInitLike {
  title: string;
  artist: string;
  album: string;
  artwork: Array<{ src: string; sizes?: string; type?: string }>;
}

export interface MediaSessionLike {
  metadata: unknown;
  playbackState?: "none" | "paused" | "playing";
  setActionHandler?: (
    action: string,
    handler: ((details?: { seekTime?: number }) => void) | null
  ) => void;
  setPositionState?: (state: {
    duration?: number;
    playbackRate?: number;
    position?: number;
  }) => void;
}

export interface MediaSessionActions {
  play: () => void;
  pause: () => void;
  previoustrack: () => void;
  nexttrack: () => void;
  seekTo: (seconds: number) => void;
}

export function getBrowserMediaSession(): MediaSessionLike | null {
  if (typeof navigator === "undefined" || !("mediaSession" in navigator)) {
    return null;
  }
  return (navigator.mediaSession as unknown as MediaSessionLike) ?? null;
}

export function syncMediaSessionMetadata(
  track: PlayableTrack | null,
  session: MediaSessionLike | null = getBrowserMediaSession(),
  createMetadata?: (init: MediaMetadataInitLike) => unknown,
  apiBaseUrl: string = resolveAbsoluteApiBaseUrl()
): void {
  if (!session) {
    return;
  }

  if (!track) {
    session.metadata = null;
    return;
  }

  const init: MediaMetadataInitLike = {
    title: track.title,
    artist: track.artist,
    album: "MuSound",
    artwork: getMediaSessionArtwork(track.thumbnailUrl, apiBaseUrl),
  };

  if (createMetadata) {
    session.metadata = createMetadata(init);
    return;
  }

  if (typeof MediaMetadata !== "undefined") {
    session.metadata = new MediaMetadata(init);
  }
}

export function syncMediaSessionPlayback(
  input: {
    track: PlayableTrack | null;
    isPlaying: boolean;
    currentTime: number;
    duration: number;
  },
  session: MediaSessionLike | null = getBrowserMediaSession()
): void {
  if (!session) {
    return;
  }

  session.playbackState = !input.track ? "none" : input.isPlaying ? "playing" : "paused";

  if (!input.track || typeof session.setPositionState !== "function") {
    return;
  }

  const effectiveDuration =
    input.duration > 0 ? input.duration : input.track.durationSec > 0 ? input.track.durationSec : 0;

  if (effectiveDuration <= 0 || !Number.isFinite(effectiveDuration)) {
    return;
  }

  const safePosition = Number.isFinite(input.currentTime)
    ? Math.min(Math.max(0, input.currentTime), effectiveDuration)
    : 0;

  try {
    session.setPositionState({
      duration: effectiveDuration,
      playbackRate: 1,
      position: safePosition,
    });
  } catch {
    // Ignore browsers that reject transient position states during metadata load
  }
}

export function bindMediaSessionHandlers(
  actions: MediaSessionActions,
  session: MediaSessionLike | null = getBrowserMediaSession()
): () => void {
  if (!session || typeof session.setActionHandler !== "function") {
    return () => {};
  }

  const bindings: Array<[string, (details?: { seekTime?: number }) => void]> = [
    ["play", () => actions.play()],
    ["pause", () => actions.pause()],
    ["previoustrack", () => actions.previoustrack()],
    ["nexttrack", () => actions.nexttrack()],
    [
      "seekto",
      (details) => {
        if (typeof details?.seekTime === "number" && Number.isFinite(details.seekTime)) {
          actions.seekTo(details.seekTime);
        }
      },
    ],
  ];

  const registered: string[] = [];
  for (const [action, handler] of bindings) {
    try {
      session.setActionHandler(action, handler);
      registered.push(action);
    } catch {
      // Unsupported Media Session action on this browser
    }
  }

  return () => {
    for (const action of registered) {
      try {
        session.setActionHandler?.(action, null);
      } catch {
        // Ignore cleanup failure
      }
    }
  };
}
