"use client";

import {
  type CacheTriggerResponse,
  type RelatedTracksResponse,
  type Track,
  computeCacheThresholdSec,
} from "@musound/shared";
import { create } from "zustand";
import { fetchRelatedTracks, fetchTrack, triggerTrackCache } from "../lib/api";
import { type PlayableTrack, isLocalTrack } from "../lib/localLibrary";

const MAX_NATURAL_PROGRESS_STEP_SEC = 5;
const CACHE_REFRESH_DELAYS_MS = [4_000, 10_000, 20_000] as const;
const AUTOPLAY_FETCH_LIMIT = 10;
const MAX_RECENTLY_PLAYED_IDS = 50;

export const AUTOPLAY_STORAGE_KEY = "musound:autoplay-enabled";

export interface PlayerCacheClient {
  triggerTrackCache?: (trackId: string) => Promise<CacheTriggerResponse>;
  fetchTrack?: (trackId: string) => Promise<Track>;
  onTrackRefreshed?: (track: Track) => void;
}

export interface PlayerAutoplayClient {
  fetchRelatedTracks: (
    trackId: string,
    options?: { exclude?: string[]; limit?: number }
  ) => Promise<RelatedTracksResponse>;
}

let customCacheClient: PlayerCacheClient | null = null;
let customAutoplayClient: PlayerAutoplayClient | null = null;
let autoplayRequestSeq = 0;
const pendingRefreshTimers = new Set<ReturnType<typeof setTimeout>>();

export function setPlayerCacheClient(client: PlayerCacheClient | null): void {
  customCacheClient = client;
}

export function setPlayerAutoplayClient(client: PlayerAutoplayClient | null): void {
  customAutoplayClient = client;
}

function readPersistedAutoplay(): boolean {
  if (typeof window === "undefined") {
    return true;
  }
  try {
    return window.localStorage.getItem(AUTOPLAY_STORAGE_KEY) !== "false";
  } catch {
    return true;
  }
}

function writePersistedAutoplay(enabled: boolean): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.setItem(AUTOPLAY_STORAGE_KEY, String(enabled));
  } catch {
    // Ignore storage quota or access errors
  }
}

function cancelInFlightAutoplay(): void {
  autoplayRequestSeq += 1;
}

function clearPendingRefreshTimers(): void {
  for (const timer of pendingRefreshTimers) {
    clearTimeout(timer);
  }
  pendingRefreshTimers.clear();
}

export type PlaybackMode = "audio" | "youtube_iframe";
export type RepeatMode = "off" | "all" | "one";

export interface SeekRequest {
  time: number;
  seq: number;
}

export interface NextTrackOptions {
  fromEnded?: boolean;
}

interface PlayerState {
  currentTrack: PlayableTrack | null;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  seekRequest: SeekRequest | null;
  playbackError: string | null;
  playbackMode: PlaybackMode;
  fallbackReason: string | null;
  activeListenedSeconds: number;
  lastProgressTime: number | null;
  cacheTriggeredTrackIds: string[];
  recentlyPlayedTrackIds: string[];

  queue: PlayableTrack[];
  queueIndex: number;
  isShuffled: boolean;
  repeatMode: RepeatMode;
  autoplayEnabled: boolean;
  isFetchingAutoplay: boolean;
  volume: number;
  isMuted: boolean;
  isQueueOpen: boolean;
  isPlayerSheetOpen: boolean;

  playTrack: (track: PlayableTrack) => void;
  playNow: (track: PlayableTrack, queue?: PlayableTrack[]) => void;
  playQueueIndex: (index: number) => void;
  enqueue: (track: PlayableTrack) => void;
  playNext: (track: PlayableTrack) => void;
  removeFromQueue: (index: number) => void;
  reorderQueue: (fromIndex: number, toIndex: number) => void;
  clearQueue: () => void;

  toggleShuffle: () => void;
  cycleRepeatMode: () => void;
  toggleAutoplay: () => void;
  setAutoplayEnabled: (enabled: boolean) => void;
  nextTrack: (options?: NextTrackOptions) => void;
  prevTrack: () => void;
  handleTrackEnded: () => void;

  setVolume: (volume: number) => void;
  toggleMute: () => void;

  toggleQueue: () => void;
  setQueueOpen: (open: boolean) => void;
  openPlayerSheet: () => void;
  closePlayerSheet: () => void;
  setPlayerSheetOpen: (open: boolean) => void;

  togglePlayPause: () => void;
  pause: () => void;
  resume: () => void;
  seekTo: (seconds: number) => void;
  syncProgress: (currentTime: number, duration?: number) => void;
  setIsPlaying: (playing: boolean) => void;
  setPlaybackError: (message: string | null) => void;
  activateIframeFallback: (reason?: string) => void;
  updateTrack: (track: PlayableTrack) => void;
  reset: () => void;
}

const initialState = {
  currentTrack: null as PlayableTrack | null,
  isPlaying: false,
  currentTime: 0,
  duration: 0,
  seekRequest: null as SeekRequest | null,
  playbackError: null as string | null,
  playbackMode: "audio" as PlaybackMode,
  fallbackReason: null as string | null,
  activeListenedSeconds: 0,
  lastProgressTime: null as number | null,
  cacheTriggeredTrackIds: [] as string[],
  recentlyPlayedTrackIds: [] as string[],
  queue: [] as PlayableTrack[],
  queueIndex: -1,
  isShuffled: false,
  repeatMode: "off" as RepeatMode,
  autoplayEnabled: true,
  isFetchingAutoplay: false,
  volume: 1,
  isMuted: false,
  isQueueOpen: false,
  isPlayerSheetOpen: false,
};

function appendRecentlyPlayed(
  existing: string[],
  track: PlayableTrack | null | undefined
): string[] {
  if (!track || isLocalTrack(track)) {
    return existing;
  }
  const filtered = existing.filter((id) => id !== track.id);
  const next = [...filtered, track.id];
  return next.length > MAX_RECENTLY_PLAYED_IDS
    ? next.slice(next.length - MAX_RECENTLY_PLAYED_IDS)
    : next;
}

function trackActivationState(track: PlayableTrack) {
  return {
    currentTrack: track,
    isPlaying: true,
    currentTime: 0,
    duration: track.durationSec > 0 ? track.durationSec : 0,
    seekRequest: null as SeekRequest | null,
    playbackError: null as string | null,
    playbackMode: "audio" as PlaybackMode,
    fallbackReason: null as string | null,
    activeListenedSeconds: 0,
    lastProgressTime: 0 as number | null,
  };
}

function scheduleTrackRefresh(trackId: string, attemptIndex = 0): void {
  if (attemptIndex >= CACHE_REFRESH_DELAYS_MS.length) {
    return;
  }

  const timer = setTimeout(() => {
    pendingRefreshTimers.delete(timer);
    const fetchFn = customCacheClient?.fetchTrack ?? fetchTrack;

    void fetchFn(trackId)
      .then((refreshed) => {
        usePlayerStore.getState().updateTrack(refreshed);
        customCacheClient?.onTrackRefreshed?.(refreshed);

        if (!refreshed.isCached && refreshed.cacheStatus === "caching") {
          scheduleTrackRefresh(trackId, attemptIndex + 1);
        }
      })
      .catch(() => {
        // Ignore transient polling failures
      });
  }, CACHE_REFRESH_DELAYS_MS[attemptIndex]);

  pendingRefreshTimers.add(timer);
}

function dispatchBackgroundCacheTrigger(trackId: string): void {
  const triggerFn = customCacheClient?.triggerTrackCache ?? triggerTrackCache;

  void triggerFn(trackId)
    .then((result) => {
      if (result?.track) {
        usePlayerStore.getState().updateTrack(result.track);
        customCacheClient?.onTrackRefreshed?.(result.track);
      }

      if (
        result?.accepted &&
        result.track &&
        !result.track.isCached &&
        result.track.cacheStatus !== "cached" &&
        result.track.cacheStatus !== "failed"
      ) {
        scheduleTrackRefresh(trackId, 0);
      }
    })
    .catch(() => {
      // Background caching must never interrupt active playback
    });
}

function pickShuffledIndex(length: number, currentIndex: number): number {
  const candidates: number[] = [];
  for (let i = 0; i < length; i += 1) {
    if (i !== currentIndex) {
      candidates.push(i);
    }
  }
  if (candidates.length === 0) {
    return 0;
  }
  const picked = Math.floor(Math.random() * candidates.length);
  return candidates[Math.min(picked, candidates.length - 1)];
}

const NEXT_REPEAT_MODE: Record<RepeatMode, RepeatMode> = {
  off: "all",
  all: "one",
  one: "off",
};

export const usePlayerStore = create<PlayerState>((set, get) => ({
  ...initialState,
  autoplayEnabled: readPersistedAutoplay(),

  playTrack: (track) => {
    cancelInFlightAutoplay();
    const { currentTrack, queue, recentlyPlayedTrackIds } = get();
    const nextRecent = appendRecentlyPlayed(recentlyPlayedTrackIds, track);
    if (currentTrack?.id === track.id) {
      set({
        isPlaying: true,
        isFetchingAutoplay: false,
        playbackError: null,
        playbackMode: "audio",
        fallbackReason: null,
        recentlyPlayedTrackIds: nextRecent,
      });
      return;
    }

    const existingIndex = queue.findIndex((item) => item.id === track.id);
    if (existingIndex >= 0) {
      set({
        queueIndex: existingIndex,
        isFetchingAutoplay: false,
        recentlyPlayedTrackIds: nextRecent,
        ...trackActivationState(queue[existingIndex]),
      });
      return;
    }

    set({
      queue: [track],
      queueIndex: 0,
      isFetchingAutoplay: false,
      recentlyPlayedTrackIds: nextRecent,
      ...trackActivationState(track),
    });
  },

  playNow: (track, queue) => {
    cancelInFlightAutoplay();
    const nextRecent = appendRecentlyPlayed(get().recentlyPlayedTrackIds, track);
    if (queue && queue.length > 0) {
      const nextQueue = [...queue];
      let index = nextQueue.findIndex((item) => item.id === track.id);
      if (index === -1) {
        nextQueue.unshift(track);
        index = 0;
      }
      set({
        queue: nextQueue,
        queueIndex: index,
        isFetchingAutoplay: false,
        recentlyPlayedTrackIds: nextRecent,
        ...trackActivationState(nextQueue[index]),
      });
      return;
    }

    set({
      queue: [track],
      queueIndex: 0,
      isFetchingAutoplay: false,
      recentlyPlayedTrackIds: nextRecent,
      ...trackActivationState(track),
    });
  },

  playQueueIndex: (index) => {
    const { queue, recentlyPlayedTrackIds } = get();
    if (index < 0 || index >= queue.length) {
      return;
    }
    cancelInFlightAutoplay();
    const targetTrack = queue[index];
    set({
      queueIndex: index,
      isFetchingAutoplay: false,
      recentlyPlayedTrackIds: appendRecentlyPlayed(recentlyPlayedTrackIds, targetTrack),
      ...trackActivationState(targetTrack),
    });
  },

  enqueue: (track) => {
    set((state) => ({
      queue: [...state.queue, track],
    }));
  },

  playNext: (track) => {
    set((state) => {
      const nextQueue = [...state.queue];
      const insertAt = state.queueIndex >= 0 ? state.queueIndex + 1 : 0;
      nextQueue.splice(insertAt, 0, track);
      return { queue: nextQueue };
    });
  },

  removeFromQueue: (index) => {
    const { queue, queueIndex, isPlaying } = get();
    if (index < 0 || index >= queue.length) {
      return;
    }

    const nextQueue = queue.filter((_, idx) => idx !== index);
    if (nextQueue.length === 0) {
      set({
        queue: [],
        queueIndex: -1,
        currentTrack: null,
        isPlaying: false,
        currentTime: 0,
        duration: 0,
        seekRequest: null,
        playbackError: null,
        activeListenedSeconds: 0,
        lastProgressTime: null,
      });
      return;
    }

    if (index < queueIndex) {
      set({
        queue: nextQueue,
        queueIndex: queueIndex - 1,
      });
      return;
    }

    if (index === queueIndex) {
      const nextIndex = Math.min(index, nextQueue.length - 1);
      const nextTrack = nextQueue[nextIndex];
      set({
        queue: nextQueue,
        queueIndex: nextIndex,
        recentlyPlayedTrackIds: appendRecentlyPlayed(get().recentlyPlayedTrackIds, nextTrack),
        ...trackActivationState(nextTrack),
        isPlaying,
      });
      return;
    }

    set({ queue: nextQueue });
  },

  reorderQueue: (fromIndex, toIndex) => {
    const { queue, queueIndex } = get();
    if (
      fromIndex < 0 ||
      fromIndex >= queue.length ||
      toIndex < 0 ||
      toIndex >= queue.length ||
      fromIndex === toIndex
    ) {
      return;
    }

    const nextQueue = [...queue];
    const [moved] = nextQueue.splice(fromIndex, 1);
    nextQueue.splice(toIndex, 0, moved);

    let nextIndex = queueIndex;
    if (queueIndex === fromIndex) {
      nextIndex = toIndex;
    } else if (fromIndex < queueIndex && toIndex >= queueIndex) {
      nextIndex = queueIndex - 1;
    } else if (fromIndex > queueIndex && toIndex <= queueIndex) {
      nextIndex = queueIndex + 1;
    }

    set({
      queue: nextQueue,
      queueIndex: nextIndex,
    });
  },

  clearQueue: () => {
    cancelInFlightAutoplay();
    set({
      queue: [],
      queueIndex: -1,
      currentTrack: null,
      isPlaying: false,
      isFetchingAutoplay: false,
      currentTime: 0,
      duration: 0,
      seekRequest: null,
      playbackError: null,
      playbackMode: "audio",
      fallbackReason: null,
      activeListenedSeconds: 0,
      lastProgressTime: null,
    });
  },

  toggleShuffle: () => set((state) => ({ isShuffled: !state.isShuffled })),

  cycleRepeatMode: () =>
    set((state) => ({
      repeatMode: NEXT_REPEAT_MODE[state.repeatMode],
    })),

  toggleAutoplay: () => {
    const next = !get().autoplayEnabled;
    get().setAutoplayEnabled(next);
  },

  setAutoplayEnabled: (enabled) => {
    writePersistedAutoplay(enabled);
    if (!enabled) {
      cancelInFlightAutoplay();
      set({ autoplayEnabled: false, isFetchingAutoplay: false });
      return;
    }
    set({ autoplayEnabled: true });
  },

  nextTrack: (options) => {
    const {
      queue,
      queueIndex,
      isShuffled,
      repeatMode,
      autoplayEnabled,
      isFetchingAutoplay,
      currentTrack,
      seekRequest,
      recentlyPlayedTrackIds,
    } = get();
    if (queue.length === 0) {
      if (options?.fromEnded) {
        set({ isPlaying: false });
      }
      return;
    }

    if (options?.fromEnded && repeatMode === "one" && currentTrack) {
      const nextSeq = (seekRequest?.seq ?? 0) + 1;
      set({
        currentTime: 0,
        lastProgressTime: 0,
        seekRequest: { time: 0, seq: nextSeq },
        isPlaying: true,
        playbackError: null,
      });
      return;
    }

    if (isShuffled && queue.length > 1) {
      const targetIndex = pickShuffledIndex(queue.length, queueIndex);
      const targetTrack = queue[targetIndex];
      set({
        queueIndex: targetIndex,
        recentlyPlayedTrackIds: appendRecentlyPlayed(recentlyPlayedTrackIds, targetTrack),
        ...trackActivationState(targetTrack),
      });
      return;
    }

    if (queueIndex < queue.length - 1) {
      const targetIndex = queueIndex + 1;
      const targetTrack = queue[targetIndex];
      set({
        queueIndex: targetIndex,
        recentlyPlayedTrackIds: appendRecentlyPlayed(recentlyPlayedTrackIds, targetTrack),
        ...trackActivationState(targetTrack),
      });
      return;
    }

    if (repeatMode === "all") {
      const targetTrack = queue[0];
      if (queue.length === 1) {
        const nextSeq = (seekRequest?.seq ?? 0) + 1;
        set({
          queueIndex: 0,
          currentTrack: targetTrack,
          currentTime: 0,
          lastProgressTime: 0,
          seekRequest: { time: 0, seq: nextSeq },
          isPlaying: true,
          playbackError: null,
          recentlyPlayedTrackIds: appendRecentlyPlayed(recentlyPlayedTrackIds, targetTrack),
        });
      } else {
        set({
          queueIndex: 0,
          recentlyPlayedTrackIds: appendRecentlyPlayed(recentlyPlayedTrackIds, targetTrack),
          ...trackActivationState(targetTrack),
        });
      }
      return;
    }

    if (
      options?.fromEnded &&
      repeatMode === "off" &&
      autoplayEnabled &&
      currentTrack &&
      !isLocalTrack(currentTrack) &&
      !isFetchingAutoplay
    ) {
      const requestId = ++autoplayRequestSeq;
      const exclude = Array.from(
        new Set([
          ...queue.filter((item) => !isLocalTrack(item)).map((item) => item.id),
          ...recentlyPlayedTrackIds,
        ])
      );
      const fetchFn = customAutoplayClient?.fetchRelatedTracks ?? fetchRelatedTracks;

      set({ isPlaying: false, isFetchingAutoplay: true });

      void fetchFn(currentTrack.id, { exclude, limit: AUTOPLAY_FETCH_LIMIT })
        .then((response) => {
          if (requestId !== autoplayRequestSeq) {
            return;
          }
          const currentQueue = get().queue;
          const existingIds = new Set(currentQueue.map((item) => item.id));
          const suggestions = (response?.tracks ?? []).filter(
            (track) => !existingIds.has(track.id)
          );
          if (suggestions.length === 0) {
            set({ isFetchingAutoplay: false, isPlaying: false });
            return;
          }
          const nextIndex = currentQueue.length;
          const nextSuggestedTrack = suggestions[0];
          set({
            queue: [...currentQueue, ...suggestions],
            queueIndex: nextIndex,
            isFetchingAutoplay: false,
            recentlyPlayedTrackIds: appendRecentlyPlayed(
              get().recentlyPlayedTrackIds,
              nextSuggestedTrack
            ),
            ...trackActivationState(nextSuggestedTrack),
          });
        })
        .catch(() => {
          if (requestId !== autoplayRequestSeq) {
            return;
          }
          set({ isFetchingAutoplay: false, isPlaying: false });
        });
      return;
    }

    set({ isPlaying: false });
  },

  prevTrack: () => {
    const {
      queue,
      queueIndex,
      currentTime,
      isShuffled,
      repeatMode,
      currentTrack,
      seekRequest,
      recentlyPlayedTrackIds,
    } = get();
    if (queue.length === 0 || !currentTrack) {
      return;
    }

    if (currentTime > 3) {
      const nextSeq = (seekRequest?.seq ?? 0) + 1;
      set({
        currentTime: 0,
        lastProgressTime: 0,
        seekRequest: { time: 0, seq: nextSeq },
        isPlaying: true,
        playbackError: null,
      });
      return;
    }

    if (isShuffled && queue.length > 1) {
      const targetIndex = pickShuffledIndex(queue.length, queueIndex);
      const targetTrack = queue[targetIndex];
      set({
        queueIndex: targetIndex,
        recentlyPlayedTrackIds: appendRecentlyPlayed(recentlyPlayedTrackIds, targetTrack),
        ...trackActivationState(targetTrack),
      });
      return;
    }

    if (queueIndex > 0) {
      const targetIndex = queueIndex - 1;
      const targetTrack = queue[targetIndex];
      set({
        queueIndex: targetIndex,
        recentlyPlayedTrackIds: appendRecentlyPlayed(recentlyPlayedTrackIds, targetTrack),
        ...trackActivationState(targetTrack),
      });
      return;
    }

    if (repeatMode === "all" && queue.length > 1) {
      const targetIndex = queue.length - 1;
      const targetTrack = queue[targetIndex];
      set({
        queueIndex: targetIndex,
        recentlyPlayedTrackIds: appendRecentlyPlayed(recentlyPlayedTrackIds, targetTrack),
        ...trackActivationState(targetTrack),
      });
      return;
    }

    const nextSeq = (seekRequest?.seq ?? 0) + 1;
    set({
      currentTime: 0,
      lastProgressTime: 0,
      seekRequest: { time: 0, seq: nextSeq },
      isPlaying: true,
      playbackError: null,
    });
  },

  handleTrackEnded: () => {
    get().nextTrack({ fromEnded: true });
  },

  setVolume: (volume) => {
    const safe = Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 1;
    set((state) => ({
      volume: safe,
      isMuted: safe > 0 ? false : state.isMuted,
    }));
  },

  toggleMute: () => set((state) => ({ isMuted: !state.isMuted })),

  toggleQueue: () => set((state) => ({ isQueueOpen: !state.isQueueOpen })),
  setQueueOpen: (open) => set({ isQueueOpen: open }),
  openPlayerSheet: () => set({ isPlayerSheetOpen: true }),
  closePlayerSheet: () => set({ isPlayerSheetOpen: false }),
  setPlayerSheetOpen: (open) => set({ isPlayerSheetOpen: open }),

  togglePlayPause: () => {
    const { currentTrack, isPlaying } = get();
    if (!currentTrack) {
      return;
    }
    set({ isPlaying: !isPlaying, playbackError: null });
  },

  pause: () => set({ isPlaying: false }),

  resume: () => {
    if (!get().currentTrack) {
      return;
    }
    set({ isPlaying: true, playbackError: null });
  },

  seekTo: (seconds) => {
    const { duration, seekRequest } = get();
    const safeInput = Number.isFinite(seconds) ? seconds : 0;
    const clamped =
      duration > 0 ? Math.min(Math.max(0, safeInput), duration) : Math.max(0, safeInput);
    const nextSeq = (seekRequest?.seq ?? 0) + 1;
    set({
      currentTime: clamped,
      lastProgressTime: clamped,
      seekRequest: { time: clamped, seq: nextSeq },
    });
  },

  syncProgress: (currentTime, duration) => {
    const safeTime = Number.isFinite(currentTime) && currentTime >= 0 ? currentTime : 0;
    let trackIdToCache: string | null = null;

    set((state) => {
      const nextDuration =
        typeof duration === "number" && Number.isFinite(duration) && duration > 0
          ? duration
          : state.duration;

      let nextListened = state.activeListenedSeconds;
      if (state.isPlaying && state.currentTrack && state.lastProgressTime !== null) {
        const delta = safeTime - state.lastProgressTime;
        if (delta > 0 && delta <= MAX_NATURAL_PROGRESS_STEP_SEC) {
          nextListened += delta;
        }
      }

      const track = state.currentTrack;
      const effectiveDuration =
        track && track.durationSec > 0 ? track.durationSec : nextDuration;
      const thresholdSec = computeCacheThresholdSec(effectiveDuration);
      const alreadyTriggered = track
        ? state.cacheTriggeredTrackIds.includes(track.id)
        : false;

      let nextTriggeredIds = state.cacheTriggeredTrackIds;
      if (
        track &&
        state.isPlaying &&
        track.sourceType === "youtube" &&
        !track.isCached &&
        track.cacheStatus !== "cached" &&
        effectiveDuration > 0 &&
        thresholdSec > 0 &&
        nextListened >= thresholdSec &&
        !alreadyTriggered
      ) {
        trackIdToCache = track.id;
        nextTriggeredIds = [...state.cacheTriggeredTrackIds, track.id];
      }

      return {
        currentTime: safeTime,
        duration: nextDuration,
        activeListenedSeconds: nextListened,
        lastProgressTime: safeTime,
        cacheTriggeredTrackIds: nextTriggeredIds,
      };
    });

    if (trackIdToCache) {
      dispatchBackgroundCacheTrigger(trackIdToCache);
    }
  },

  setIsPlaying: (playing) => set({ isPlaying: playing }),

  setPlaybackError: (message) =>
    set((state) => ({
      playbackError: message,
      isPlaying: message ? false : state.isPlaying,
    })),

  activateIframeFallback: (reason) => {
    const current = get().currentTrack;
    if (!current || current.sourceType !== "youtube" || !current.sourceId) {
      return;
    }
    set({
      playbackMode: "youtube_iframe",
      fallbackReason: reason?.trim() || "Đang phát qua trình phát dự phòng YouTube",
      playbackError: null,
      isPlaying: true,
    });
  },

  updateTrack: (track) =>
    set((state) => ({
      currentTrack: state.currentTrack?.id === track.id ? track : state.currentTrack,
      queue: state.queue.map((item) => (item.id === track.id ? track : item)),
    })),

  reset: () => {
    clearPendingRefreshTimers();
    cancelInFlightAutoplay();
    set({ ...initialState, autoplayEnabled: readPersistedAutoplay() });
  },
}));
