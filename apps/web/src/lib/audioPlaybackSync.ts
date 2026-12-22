import type { AudioSourceKind, PlayableTrack } from "./localLibrary";

export interface AudioElementLike {
  src: string;
  paused: boolean;
  currentTime: number;
  load: () => void;
  play: () => Promise<void> | void;
  pause: () => void;
  removeAttribute: (name: string) => void;
}

export interface SyncPlaybackInput {
  track: PlayableTrack | null;
  isPlaying: boolean;
  playbackMode: "audio" | "youtube_iframe";
  resolveSource: (track: PlayableTrack) => { src: string; source: AudioSourceKind };
  onPlayRejected: (error: unknown) => void;
}

export interface PlaybackEventState {
  playbackMode: "audio" | "youtube_iframe";
  currentTrackId: string | null;
  isPlaying: boolean;
}

export interface PlayEventResult {
  shouldSyncPlaying: boolean;
  shouldRecordPlay: boolean;
}

export interface AudioPlaybackController {
  syncPlayback: (audio: AudioElementLike, input: SyncPlaybackInput) => void;
  requestPlay: (
    audio: AudioElementLike,
    expectedTrackId: string,
    onPlayRejected: (error: unknown) => void
  ) => void;
  handlePlayEvent: (audio: AudioElementLike, state: PlaybackEventState) => PlayEventResult;
  handlePauseEvent: (audio: AudioElementLike, state: PlaybackEventState) => boolean;
  getLoadedTrackId: () => string | null;
  getLoadedSource: () => AudioSourceKind | null;
  setLoadedSource: (source: AudioSourceKind | null) => void;
  reset: () => void;
}

export function isAbortError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }
  const maybeError = error as { name?: unknown; code?: unknown };
  if (maybeError.name === "AbortError") {
    return true;
  }
  return typeof DOMException !== "undefined" && error instanceof DOMException && maybeError.code === 20;
}

export function createAudioPlaybackController(): AudioPlaybackController {
  let loadedTrackId: string | null = null;
  let loadedSource: AudioSourceKind | null = null;
  let playRequestSeq = 0;
  let desiredPlaying = false;

  function requestPlay(
    audio: AudioElementLike,
    expectedTrackId: string,
    onPlayRejected: (error: unknown) => void
  ): void {
    const seq = ++playRequestSeq;
    const playPromise = audio.play();
    if (playPromise && typeof playPromise.catch === "function") {
      playPromise.catch((error: unknown) => {
        if (
          seq !== playRequestSeq ||
          isAbortError(error) ||
          loadedTrackId !== expectedTrackId ||
          !desiredPlaying
        ) {
          return;
        }
        desiredPlaying = false;
        onPlayRejected(error);
      });
    }
  }

  function syncPlayback(audio: AudioElementLike, input: SyncPlaybackInput): void {
    const { track, isPlaying, playbackMode, resolveSource, onPlayRejected } = input;

    if (!track || playbackMode === "youtube_iframe") {
      playRequestSeq += 1;
      desiredPlaying = false;
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
      loadedTrackId = null;
      loadedSource = null;
      return;
    }

    const trackChanged = loadedTrackId !== track.id;
    desiredPlaying = isPlaying;

    if (trackChanged) {
      playRequestSeq += 1;
      loadedTrackId = track.id;
      const resolved = resolveSource(track);
      loadedSource = resolved.source;
      audio.src = resolved.src;
      audio.load();
    }

    if (isPlaying) {
      if (trackChanged || audio.paused) {
        requestPlay(audio, track.id, onPlayRejected);
      }
    } else {
      playRequestSeq += 1;
      if (!audio.paused) {
        audio.pause();
      }
    }
  }

  function handlePlayEvent(audio: AudioElementLike, state: PlaybackEventState): PlayEventResult {
    if (
      state.playbackMode !== "audio" ||
      !state.currentTrackId ||
      loadedTrackId !== state.currentTrackId ||
      audio.paused ||
      state.isPlaying !== desiredPlaying
    ) {
      return { shouldSyncPlaying: false, shouldRecordPlay: false };
    }

    desiredPlaying = true;
    return {
      shouldSyncPlaying: !state.isPlaying,
      shouldRecordPlay: true,
    };
  }

  function handlePauseEvent(audio: AudioElementLike, state: PlaybackEventState): boolean {
    if (
      state.playbackMode !== "audio" ||
      !state.currentTrackId ||
      loadedTrackId !== state.currentTrackId ||
      !audio.paused ||
      state.isPlaying !== desiredPlaying
    ) {
      return false;
    }

    desiredPlaying = false;
    return state.isPlaying;
  }

  return {
    syncPlayback,
    requestPlay,
    handlePlayEvent,
    handlePauseEvent,
    getLoadedTrackId: () => loadedTrackId,
    getLoadedSource: () => loadedSource,
    setLoadedSource: (source) => {
      loadedSource = source;
    },
    reset: () => {
      loadedTrackId = null;
      loadedSource = null;
      playRequestSeq += 1;
      desiredPlaying = false;
    },
  };
}
