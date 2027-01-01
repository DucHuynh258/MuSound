"use client";

import {
  type CacheTriggerResponse,
  type DiscoveryMode,
  type PrefetchTrackResponse,
  type RelatedTracksResponse,
  type Track,
  type TrackFeedbackEvent,
  computeCacheThresholdSec,
} from "@musound/shared";
import { create } from "zustand";
import {
  fetchRecommendations,
  fetchTrack,
  prefetchTrackStream,
  recordTrackFeedback,
  triggerTrackCache,
} from "../lib/api";
import { primeAudioPlayback } from "../lib/audioGestureUnlock";
import { getAllCachedHomeRecommendationIds } from "../lib/homeRecommendations";
import { type PlayableTrack, isLocalTrack } from "../lib/localLibrary";
import { usePreferencesStore } from "./preferencesStore";
import { useSleepTimerStore } from "./sleepTimerStore";
import { useToastStore } from "./toastStore";

const MAX_NATURAL_PROGRESS_STEP_SEC = 5;
const CACHE_REFRESH_DELAYS_MS = [4_000, 10_000, 20_000] as const;
export const AUTOPLAY_MAX_UPCOMING = 8;
export const AUTOPLAY_REFILL_THRESHOLD = 3;
const MAX_RECENTLY_PLAYED_IDS = 50;
const MAX_HISTORY_STACK = 50;
const MAX_COMPLETED_SEEDS = 5;
const MAX_REFRESHED_AUTOPLAY_EXCLUDES = 48;
const MAX_PREFETCHED_IDS = 20;
export const PREFETCH_REMAINING_SEC = 20;
const SKIP_MAX_LISTENED_SEC = 30;
const SKIP_MAX_RATIO = 0.4;
const COMPLETION_MIN_RATIO = 0.8;

export const AUTOPLAY_STORAGE_KEY = "musound:autoplay-enabled";

export interface PlayerCacheClient {
  triggerTrackCache?: (trackId: string) => Promise<CacheTriggerResponse>;
  fetchTrack?: (trackId: string) => Promise<Track>;
  onTrackRefreshed?: (track: Track) => void;
}

export interface PlayerAutoplayClient {
  fetchRecommendations?: (
    seeds: string[],
    options?: { exclude?: string[]; limit?: number; mode?: DiscoveryMode; radio?: boolean }
  ) => Promise<RelatedTracksResponse>;
  fetchRelatedTracks?: (
    trackId: string,
    options?: { exclude?: string[]; limit?: number }
  ) => Promise<RelatedTracksResponse>;
}

export interface PlayerFeedbackClient {
  recordTrackFeedback: (trackId: string, event: TrackFeedbackEvent) => Promise<unknown>;
}

export interface PlayerPrefetchClient {
  prefetchTrackStream: (trackId: string) => Promise<PrefetchTrackResponse>;
}

let customCacheClient: PlayerCacheClient | null = null;
let customAutoplayClient: PlayerAutoplayClient | null = null;
let customFeedbackClient: PlayerFeedbackClient | null = null;
let customPrefetchClient: PlayerPrefetchClient | null = null;
let autoplayRequestSeq = 0;
let pendingAutoAdvance = false;
const dismissedTrackIds = new Set<string>();
let refreshedAutoplayTrackIds: string[] = [];
const pendingRefreshTimers = new Set<ReturnType<typeof setTimeout>>();

function recordRefreshedAutoplayIds(ids: readonly string[]): void {
  if (ids.length === 0) {
    return;
  }
  const merged = new Set(refreshedAutoplayTrackIds);
  for (const id of ids) {
    if (!id) {
      continue;
    }
    merged.delete(id);
    merged.add(id);
  }
  const next = Array.from(merged);
  refreshedAutoplayTrackIds =
    next.length > MAX_REFRESHED_AUTOPLAY_EXCLUDES
      ? next.slice(next.length - MAX_REFRESHED_AUTOPLAY_EXCLUDES)
      : next;
}

export function setPlayerCacheClient(client: PlayerCacheClient | null): void {
  customCacheClient = client;
}

export function setPlayerAutoplayClient(client: PlayerAutoplayClient | null): void {
  customAutoplayClient = client;
}

export function setPlayerFeedbackClient(client: PlayerFeedbackClient | null): void {
  customFeedbackClient = client;
}

export function setPlayerPrefetchClient(client: PlayerPrefetchClient | null): void {
  customPrefetchClient = client;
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
  pendingAutoAdvance = false;
}

function dispatchTrackFeedback(trackId: string, event: TrackFeedbackEvent): void {
  const fn = customFeedbackClient?.recordTrackFeedback ?? recordTrackFeedback;
  void fn(trackId, event).catch(() => {
    // Feedback must never interrupt playback
  });
}

function dispatchTrackPrefetch(trackId: string): void {
  const fn = customPrefetchClient?.prefetchTrackStream ?? prefetchTrackStream;
  void fn(trackId).catch(() => {
    // Prefetch is best-effort only
  });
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

export interface PlayNowOptions {
  origin?: "user" | "suggestion";
  reasonTitle?: string;
}

export interface RemovedQueueResult {
  track: PlayableTrack;
  index: number;
  wasSuggested: boolean;
  reasonTitle?: string;
  undo: () => void;
}

export interface NotInterestedResult {
  trackId: string;
  undo: () => void;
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
  historyStack: PlayableTrack[];
  suggestedTrackIds: string[];
  suggestionReasons: Record<string, string>;
  suggestionReasonLabels: Record<string, string>;
  radioSeedTrack: PlayableTrack | null;
  completedSeedIds: string[];
  prefetchedTrackIds: string[];
  isShuffled: boolean;
  repeatMode: RepeatMode;
  autoplayEnabled: boolean;
  isFetchingAutoplay: boolean;
  volume: number;
  isMuted: boolean;
  isQueueOpen: boolean;
  isPlayerSheetOpen: boolean;
  isNowPlayingOpen: boolean;

  playTrack: (track: PlayableTrack) => void;
  playNow: (track: PlayableTrack, queue?: PlayableTrack[], options?: PlayNowOptions) => void;
  playQueueIndex: (index: number) => void;
  enqueue: (track: PlayableTrack) => void;
  playNext: (track: PlayableTrack) => void;
  removeFromQueue: (index: number) => RemovedQueueResult | null;
  reorderQueue: (fromIndex: number, toIndex: number) => void;
  clearUpcoming: () => void;
  clearQueue: () => void;
  refreshAutoplay: () => void;
  startRadio: (track: PlayableTrack) => void;
  clearRadioSeed: () => void;
  markNotInterested: (trackId: string) => NotInterestedResult;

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
  openNowPlaying: () => void;
  closeNowPlaying: () => void;
  setNowPlayingOpen: (open: boolean) => void;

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
  historyStack: [] as PlayableTrack[],
  suggestedTrackIds: [] as string[],
  suggestionReasons: {} as Record<string, string>,
  suggestionReasonLabels: {} as Record<string, string>,
  radioSeedTrack: null as PlayableTrack | null,
  completedSeedIds: [] as string[],
  prefetchedTrackIds: [] as string[],
  isShuffled: false,
  repeatMode: "off" as RepeatMode,
  autoplayEnabled: true,
  isFetchingAutoplay: false,
  volume: 1,
  isMuted: false,
  isQueueOpen: false,
  isPlayerSheetOpen: false,
  isNowPlayingOpen: false,
};

function pushHistory(
  existing: PlayableTrack[],
  track: PlayableTrack | null | undefined
): PlayableTrack[] {
  if (!track) {
    return existing;
  }
  const next = [...existing, track];
  return next.length > MAX_HISTORY_STACK
    ? next.slice(next.length - MAX_HISTORY_STACK)
    : next;
}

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

function pickUpcomingShuffledIndex(length: number): number {
  const upcomingCount = length - 1;
  if (upcomingCount <= 0) {
    return 0;
  }
  const picked = Math.floor(Math.random() * upcomingCount);
  return 1 + Math.min(picked, upcomingCount - 1);
}

function appendCompletedSeed(existing: string[], trackId: string): string[] {
  const next = [...existing.filter((id) => id !== trackId), trackId];
  return next.length > MAX_COMPLETED_SEEDS ? next.slice(next.length - MAX_COMPLETED_SEEDS) : next;
}

function findFirstSuggestedUpcomingIndex(
  queue: readonly PlayableTrack[],
  suggestedSet: ReadonlySet<string>
): number {
  for (let i = 1; i < queue.length; i += 1) {
    if (suggestedSet.has(queue[i]!.id)) {
      return i;
    }
  }
  return queue.length;
}

function removeSuggestedId(
  suggestedTrackIds: string[],
  suggestionReasons: Record<string, string>,
  trackId: string,
  suggestionReasonLabels?: Record<string, string>
): {
  suggestedTrackIds: string[];
  suggestionReasons: Record<string, string>;
  suggestionReasonLabels: Record<string, string>;
} {
  const nextIds = suggestedTrackIds.filter((id) => id !== trackId);
  let nextReasons = suggestionReasons;
  if (trackId in suggestionReasons) {
    nextReasons = { ...suggestionReasons };
    delete nextReasons[trackId];
  }
  let nextLabels = suggestionReasonLabels ?? {};
  if (suggestionReasonLabels && trackId in suggestionReasonLabels) {
    nextLabels = { ...suggestionReasonLabels };
    delete nextLabels[trackId];
  }
  return {
    suggestedTrackIds: nextIds,
    suggestionReasons: nextReasons,
    suggestionReasonLabels: nextLabels,
  };
}

function pruneSuggestionMetadata(
  queue: readonly PlayableTrack[],
  suggestedTrackIds: readonly string[],
  suggestionReasons: Record<string, string>,
  suggestionReasonLabels?: Record<string, string>
): {
  suggestedTrackIds: string[];
  suggestionReasons: Record<string, string>;
  suggestionReasonLabels: Record<string, string>;
} {
  const liveIds = new Set(queue.map((item) => item.id));
  const nextIds = suggestedTrackIds.filter((id) => liveIds.has(id));
  const nextReasons: Record<string, string> = {};
  const nextLabels: Record<string, string> = {};
  for (const id of nextIds) {
    if (suggestionReasons[id]) {
      nextReasons[id] = suggestionReasons[id]!;
    }
    if (suggestionReasonLabels?.[id]) {
      nextLabels[id] = suggestionReasonLabels[id]!;
    }
  }
  return {
    suggestedTrackIds: nextIds,
    suggestionReasons: nextReasons,
    suggestionReasonLabels: nextLabels,
  };
}

const NEXT_REPEAT_MODE: Record<RepeatMode, RepeatMode> = {
  off: "all",
  all: "one",
  one: "off",
};

export const usePlayerStore = create<PlayerState>((set, get) => {
  function settleOutgoingTrack(
    outgoing: PlayableTrack | null | undefined,
    options?: { fromEnded?: boolean }
  ): string[] {
    const state = get();
    if (!outgoing || isLocalTrack(outgoing)) {
      return state.completedSeedIds;
    }
    const effectiveDuration = outgoing.durationSec > 0 ? outgoing.durationSec : state.duration;
    const isCompleted =
      Boolean(options?.fromEnded) ||
      (effectiveDuration > 0 && state.activeListenedSeconds >= effectiveDuration * COMPLETION_MIN_RATIO);

    const nextCompleted = isCompleted
      ? appendCompletedSeed(state.completedSeedIds, outgoing.id)
      : state.completedSeedIds;

    if (state.suggestedTrackIds.includes(outgoing.id)) {
      if (isCompleted) {
        dispatchTrackFeedback(outgoing.id, "suggestion_completed");
      } else if (
        state.activeListenedSeconds < SKIP_MAX_LISTENED_SEC &&
        (effectiveDuration <= 0 || state.activeListenedSeconds < effectiveDuration * SKIP_MAX_RATIO)
      ) {
        dispatchTrackFeedback(outgoing.id, "suggestion_skipped");
      }
    }

    return nextCompleted;
  }

  function maybeRefillAutoplay(options?: {
    advanceWhenReady?: boolean;
    force?: boolean;
    fromRefresh?: boolean;
    skipHomeExclude?: boolean;
    lastStrippedIds?: string[];
  }): void {
    const state = get();
    if (
      !state.autoplayEnabled ||
      state.repeatMode !== "off" ||
      !state.currentTrack ||
      isLocalTrack(state.currentTrack)
    ) {
      if (options?.advanceWhenReady) {
        set({ isPlaying: false });
      }
      return;
    }

    if (state.isFetchingAutoplay) {
      if (options?.advanceWhenReady) {
        pendingAutoAdvance = true;
        set({ isPlaying: false });
      }
      return;
    }

    const upcoming = Math.max(0, state.queue.length - 1);
    if (
      !options?.advanceWhenReady &&
      ((!options?.force && upcoming > AUTOPLAY_REFILL_THRESHOLD) ||
        upcoming >= AUTOPLAY_MAX_UPCOMING)
    ) {
      return;
    }

    const need = AUTOPLAY_MAX_UPCOMING - upcoming;
    if (need <= 0) {
      return;
    }

    const requestId = ++autoplayRequestSeq;
    const advanceWhenReady = Boolean(options?.advanceWhenReady);
    pendingAutoAdvance = advanceWhenReady;

    const radioSeed = state.radioSeedTrack && !isLocalTrack(state.radioSeedTrack) ? state.radioSeedTrack : null;
    const discoveryMode: DiscoveryMode = radioSeed
      ? "discover"
      : usePreferencesStore.getState().discoveryMode;

    const seeds: string[] = [];
    if (radioSeed) {
      seeds.push(radioSeed.id);
    } else {
      const seedSet = new Set<string>([state.currentTrack.id]);
      for (const id of [...state.completedSeedIds].reverse()) {
        if (seedSet.size >= 3) {
          break;
        }
        seedSet.add(id);
      }
      seeds.push(...seedSet);
    }

    const homeCachedIds = options?.skipHomeExclude ? [] : getAllCachedHomeRecommendationIds();
    const exclude = Array.from(
      new Set([
        ...state.queue.filter((item) => !isLocalTrack(item)).map((item) => item.id),
        ...state.historyStack.filter((item) => !isLocalTrack(item)).map((item) => item.id),
        ...state.recentlyPlayedTrackIds,
        ...Array.from(dismissedTrackIds),
        ...refreshedAutoplayTrackIds,
        ...homeCachedIds,
      ])
    );

    const seedTitleById = new Map<string, string>();
    for (const item of [...state.historyStack, ...state.queue]) {
      seedTitleById.set(item.id, item.title);
    }
    if (radioSeed) {
      seedTitleById.set(radioSeed.id, radioSeed.title);
    }
    const primarySeedTitle = radioSeed ? radioSeed.title : state.currentTrack.title;

    const fetchOptions = radioSeed
      ? { exclude, limit: need, mode: "discover" as DiscoveryMode, radio: true }
      : { exclude, limit: need, mode: discoveryMode };

    const fetchPromise = customAutoplayClient?.fetchRecommendations
      ? customAutoplayClient.fetchRecommendations(seeds, fetchOptions)
      : customAutoplayClient?.fetchRelatedTracks
        ? customAutoplayClient.fetchRelatedTracks(state.currentTrack.id, { exclude, limit: need })
        : fetchRecommendations(seeds, fetchOptions);

    set(advanceWhenReady ? { isPlaying: false, isFetchingAutoplay: true } : { isFetchingAutoplay: true });

    void fetchPromise
      .then((response) => {
        if (requestId !== autoplayRequestSeq) {
          return;
        }
        const shouldAdvance = pendingAutoAdvance;
        pendingAutoAdvance = false;

        const live = get();
        const currentQueue = live.queue;
        const currentHistory = live.historyStack;
        const currentRecent = live.recentlyPlayedTrackIds;
        const existingIds = new Set([
          ...currentQueue.map((item) => item.id),
          ...currentHistory.map((item) => item.id),
          ...currentRecent,
          ...Array.from(dismissedTrackIds),
        ]);

        const remainingNeed = shouldAdvance
          ? AUTOPLAY_MAX_UPCOMING
          : AUTOPLAY_MAX_UPCOMING - Math.max(0, currentQueue.length - 1);

        const suggestions = (response?.tracks ?? [])
          .filter((track) => !existingIds.has(track.id))
          .slice(0, Math.max(0, remainingNeed));

        const nextReasons: Record<string, string> = { ...live.suggestionReasons };
        const nextReasonLabels: Record<string, string> = { ...live.suggestionReasonLabels };
        for (const track of suggestions) {
          const reasonSeedId = response?.reasonSeedByTrackId?.[track.id];
          const reasonTitle =
            (reasonSeedId ? seedTitleById.get(reasonSeedId) : undefined) ?? primarySeedTitle;
          if (reasonTitle) {
            nextReasons[track.id] = reasonTitle;
          }
          const richLabel = response?.reasonByTrackId?.[track.id]?.label;
          if (richLabel) {
            nextReasonLabels[track.id] = richLabel;
          } else if (radioSeed) {
            nextReasonLabels[track.id] = `Radio theo ${radioSeed.title}`;
          }
        }
        const nextSuggestedIds = Array.from(
          new Set([...live.suggestedTrackIds, ...suggestions.map((track) => track.id)])
        );

        if (shouldAdvance) {
          if (suggestions.length === 0) {
            set({ isFetchingAutoplay: false, isPlaying: false });
            return;
          }
          const finishedTrack = currentQueue[0] ?? live.currentTrack;
          if (currentQueue.length <= 1) {
            const nextSuggestedTrack = suggestions[0]!;
            set({
              queue: suggestions,
              queueIndex: 0,
              historyStack: pushHistory(currentHistory, finishedTrack),
              suggestedTrackIds: nextSuggestedIds,
              suggestionReasons: nextReasons,
              suggestionReasonLabels: nextReasonLabels,
              isFetchingAutoplay: false,
              recentlyPlayedTrackIds: appendRecentlyPlayed(
                live.recentlyPlayedTrackIds,
                nextSuggestedTrack
              ),
              ...trackActivationState(nextSuggestedTrack),
            });
            return;
          }
          const nextQueue = [...currentQueue, ...suggestions];
          const targetTrack = nextQueue[1]!;
          set({
            queue: nextQueue.slice(1),
            queueIndex: 0,
            historyStack: pushHistory(currentHistory, finishedTrack),
            suggestedTrackIds: nextSuggestedIds,
            suggestionReasons: nextReasons,
            suggestionReasonLabels: nextReasonLabels,
            isFetchingAutoplay: false,
            recentlyPlayedTrackIds: appendRecentlyPlayed(live.recentlyPlayedTrackIds, targetTrack),
            ...trackActivationState(targetTrack),
          });
          return;
        }

        if (suggestions.length === 0) {
          if (
            !options?.skipHomeExclude &&
            (refreshedAutoplayTrackIds.length > 0 || homeCachedIds.length > 0)
          ) {
            refreshedAutoplayTrackIds =
              options?.lastStrippedIds &&
              options.lastStrippedIds.length > 0 &&
              refreshedAutoplayTrackIds.length > options.lastStrippedIds.length
                ? [...options.lastStrippedIds]
                : [];
            set({ isFetchingAutoplay: false });
            maybeRefillAutoplay({ force: options?.force, fromRefresh: false, skipHomeExclude: true });
            return;
          }
          set({ isFetchingAutoplay: false });
          return;
        }

        set({
          queue: [...currentQueue, ...suggestions],
          queueIndex: currentQueue.length > 0 ? 0 : -1,
          suggestedTrackIds: nextSuggestedIds,
          suggestionReasons: nextReasons,
          suggestionReasonLabels: nextReasonLabels,
          isFetchingAutoplay: false,
        });
      })
      .catch(() => {
        if (requestId !== autoplayRequestSeq) {
          return;
        }
        const wasAdvancing = pendingAutoAdvance;
        pendingAutoAdvance = false;
        set(wasAdvancing ? { isFetchingAutoplay: false, isPlaying: false } : { isFetchingAutoplay: false });
      });
  }

  return {
  ...initialState,
  autoplayEnabled: readPersistedAutoplay(),

  playTrack: (track) => {
    primeAudioPlayback();
    cancelInFlightAutoplay();
    const {
      currentTrack,
      queue,
      historyStack,
      recentlyPlayedTrackIds,
      suggestedTrackIds,
      suggestionReasons,
    } = get();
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

    const nextCompleted = settleOutgoingTrack(currentTrack);
    const existingIndex = queue.findIndex((item) => item.id === track.id);
    if (existingIndex > 0) {
      const priorCurrent = queue[0] ?? currentTrack;
      const targetTrack = queue[existingIndex]!;
      const nextQueue = [
        targetTrack,
        ...queue.slice(1, existingIndex),
        ...queue.slice(existingIndex + 1),
      ];
      const pruned = pruneSuggestionMetadata(nextQueue, suggestedTrackIds, suggestionReasons);
      set({
        queue: nextQueue,
        queueIndex: 0,
        historyStack: pushHistory(historyStack, priorCurrent),
        completedSeedIds: nextCompleted,
        suggestedTrackIds: pruned.suggestedTrackIds,
        suggestionReasons: pruned.suggestionReasons,
        isFetchingAutoplay: false,
        recentlyPlayedTrackIds: nextRecent,
        ...trackActivationState(targetTrack),
      });
      maybeRefillAutoplay();
      return;
    }

    set({
      queue: [track],
      queueIndex: 0,
      historyStack: pushHistory(historyStack, currentTrack),
      completedSeedIds: nextCompleted,
      suggestedTrackIds: [],
      suggestionReasons: {},
      suggestionReasonLabels: {},
      radioSeedTrack: null,
      isFetchingAutoplay: false,
      recentlyPlayedTrackIds: nextRecent,
      ...trackActivationState(track),
    });
    maybeRefillAutoplay();
  },

  playNow: (track, list, options) => {
    primeAudioPlayback();
    cancelInFlightAutoplay();
    const { currentTrack, historyStack, recentlyPlayedTrackIds } = get();
    const nextCompleted =
      currentTrack && currentTrack.id !== track.id
        ? settleOutgoingTrack(currentTrack)
        : get().completedSeedIds;
    const nextHistory =
      currentTrack && currentTrack.id !== track.id
        ? pushHistory(historyStack, currentTrack)
        : historyStack;
    const nextRecent = appendRecentlyPlayed(recentlyPlayedTrackIds, track);
    const isSuggestionOrigin = options?.origin === "suggestion";
    const nextQueue =
      list && list.length > 0
        ? (() => {
            const foundIndex = list.findIndex((item) => item.id === track.id);
            return foundIndex >= 0 ? list.slice(foundIndex) : [track, ...list];
          })()
        : [track];

    const nextSuggestedIds = isSuggestionOrigin ? nextQueue.map((item) => item.id) : [];
    const nextReasons: Record<string, string> = {};
    if (isSuggestionOrigin && options?.reasonTitle) {
      for (const item of nextQueue) {
        nextReasons[item.id] = options.reasonTitle;
      }
    }

    set({
      queue: nextQueue,
      queueIndex: 0,
      historyStack: nextHistory,
      completedSeedIds: nextCompleted,
      suggestedTrackIds: nextSuggestedIds,
      suggestionReasons: nextReasons,
      suggestionReasonLabels: {},
      radioSeedTrack: null,
      isFetchingAutoplay: false,
      recentlyPlayedTrackIds: nextRecent,
      ...trackActivationState(nextQueue[0]!),
    });
    maybeRefillAutoplay();
  },

  playQueueIndex: (index) => {
    const { queue, historyStack, recentlyPlayedTrackIds, suggestedTrackIds, suggestionReasons } =
      get();
    if (index <= 0 || index >= queue.length) {
      return;
    }
    cancelInFlightAutoplay();
    const playedTrack = queue[0];
    const nextCompleted = settleOutgoingTrack(playedTrack);
    const targetTrack = queue[index]!;
    const nextQueue = [
      targetTrack,
      ...queue.slice(1, index),
      ...queue.slice(index + 1),
    ];
    const pruned = pruneSuggestionMetadata(nextQueue, suggestedTrackIds, suggestionReasons);
    set({
      queue: nextQueue,
      queueIndex: 0,
      historyStack: pushHistory(historyStack, playedTrack),
      completedSeedIds: nextCompleted,
      suggestedTrackIds: pruned.suggestedTrackIds,
      suggestionReasons: pruned.suggestionReasons,
      isFetchingAutoplay: false,
      recentlyPlayedTrackIds: appendRecentlyPlayed(recentlyPlayedTrackIds, targetTrack),
      ...trackActivationState(targetTrack),
    });
    maybeRefillAutoplay();
  },

  enqueue: (track) => {
    set((state) => {
      const cleaned = removeSuggestedId(state.suggestedTrackIds, state.suggestionReasons, track.id);
      const suggestedSet = new Set(cleaned.suggestedTrackIds);
      const insertAt = findFirstSuggestedUpcomingIndex(state.queue, suggestedSet);
      const nextQueue = [...state.queue];
      nextQueue.splice(insertAt, 0, track);
      return {
        queue: nextQueue,
        suggestedTrackIds: cleaned.suggestedTrackIds,
        suggestionReasons: cleaned.suggestionReasons,
      };
    });
  },

  playNext: (track) => {
    set((state) => {
      const cleaned = removeSuggestedId(state.suggestedTrackIds, state.suggestionReasons, track.id);
      const nextQueue = [...state.queue];
      const insertAt = state.queue.length > 0 ? 1 : 0;
      nextQueue.splice(insertAt, 0, track);
      return {
        queue: nextQueue,
        suggestedTrackIds: cleaned.suggestedTrackIds,
        suggestionReasons: cleaned.suggestionReasons,
      };
    });
  },

  removeFromQueue: (index) => {
    const { queue, isPlaying, suggestedTrackIds, suggestionReasons } = get();
    if (index < 0 || index >= queue.length) {
      return null;
    }

    const removedTrack = queue[index]!;
    const wasSuggested = suggestedTrackIds.includes(removedTrack.id);
    const reasonTitle = suggestionReasons[removedTrack.id];
    const nextQueue = queue.filter((_, idx) => idx !== index);

    if (index === 0) {
      const nextCompleted = settleOutgoingTrack(removedTrack);
      if (nextQueue.length === 0) {
        cancelInFlightAutoplay();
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
          suggestedTrackIds: [],
          suggestionReasons: {},
          completedSeedIds: nextCompleted,
        });
      } else {
        const nextTrack = nextQueue[0]!;
        const pruned = pruneSuggestionMetadata(nextQueue, suggestedTrackIds, suggestionReasons);
        set({
          queue: nextQueue,
          queueIndex: 0,
          completedSeedIds: nextCompleted,
          suggestedTrackIds: pruned.suggestedTrackIds,
          suggestionReasons: pruned.suggestionReasons,
          recentlyPlayedTrackIds: appendRecentlyPlayed(get().recentlyPlayedTrackIds, nextTrack),
          ...trackActivationState(nextTrack),
          isPlaying,
        });
        maybeRefillAutoplay();
      }
      return {
        track: removedTrack,
        index,
        wasSuggested,
        reasonTitle,
        undo: () => {},
      };
    }

    const pruned = pruneSuggestionMetadata(nextQueue, suggestedTrackIds, suggestionReasons);
    set({
      queue: nextQueue,
      queueIndex: 0,
      suggestedTrackIds: pruned.suggestedTrackIds,
      suggestionReasons: pruned.suggestionReasons,
    });

    if (wasSuggested && !isLocalTrack(removedTrack)) {
      dismissedTrackIds.add(removedTrack.id);
      dispatchTrackFeedback(removedTrack.id, "suggestion_removed");
    }

    maybeRefillAutoplay();

    return {
      track: removedTrack,
      index,
      wasSuggested,
      reasonTitle,
      undo: () => {
        dismissedTrackIds.delete(removedTrack.id);
        set((state) => {
          if (state.queue.some((item) => item.id === removedTrack.id)) {
            return state;
          }
          const restoredQueue = [...state.queue];
          const targetIdx = Math.min(Math.max(1, index), restoredQueue.length);
          const suggestedSet = new Set(state.suggestedTrackIds);
          const insertAt = wasSuggested
            ? Math.max(targetIdx, findFirstSuggestedUpcomingIndex(restoredQueue, suggestedSet))
            : targetIdx;
          restoredQueue.splice(insertAt, 0, removedTrack);
          const nextSuggested = wasSuggested
            ? Array.from(new Set([...state.suggestedTrackIds, removedTrack.id]))
            : state.suggestedTrackIds;
          const nextReasons =
            wasSuggested && reasonTitle
              ? { ...state.suggestionReasons, [removedTrack.id]: reasonTitle }
              : state.suggestionReasons;
          return {
            queue: restoredQueue,
            queueIndex: restoredQueue.length > 0 ? 0 : -1,
            suggestedTrackIds: nextSuggested,
            suggestionReasons: nextReasons,
          };
        });
        if (wasSuggested && !isLocalTrack(removedTrack)) {
          dispatchTrackFeedback(removedTrack.id, "undo_removed");
        }
      },
    };
  },

  reorderQueue: (fromIndex, toIndex) => {
    const { queue, suggestedTrackIds, suggestionReasons } = get();
    if (
      queue.length === 0 ||
      fromIndex <= 0 ||
      fromIndex >= queue.length ||
      toIndex <= 0 ||
      toIndex >= queue.length ||
      fromIndex === toIndex
    ) {
      return;
    }

    const nextQueue = [...queue];
    const [moved] = nextQueue.splice(fromIndex, 1);
    nextQueue.splice(toIndex, 0, moved!);

    // Preserve two-zone invariant: any suggested track at or before the last user upcoming track is promoted.
    const suggestedSet = new Set(suggestedTrackIds);
    let lastUserIndex = 0;
    for (let i = 1; i < nextQueue.length; i += 1) {
      if (!suggestedSet.has(nextQueue[i]!.id)) {
        lastUserIndex = i;
      }
    }
    let nextSuggested = suggestedTrackIds;
    let nextReasons = suggestionReasons;
    for (let i = 1; i < lastUserIndex; i += 1) {
      const id = nextQueue[i]!.id;
      if (suggestedSet.has(id)) {
        const cleaned = removeSuggestedId(nextSuggested, nextReasons, id);
        nextSuggested = cleaned.suggestedTrackIds;
        nextReasons = cleaned.suggestionReasons;
        suggestedSet.delete(id);
      }
    }

    set({
      queue: nextQueue,
      queueIndex: 0,
      suggestedTrackIds: nextSuggested,
      suggestionReasons: nextReasons,
    });
  },

  clearUpcoming: () => {
    cancelInFlightAutoplay();
    set((state) => {
      const nextQueue = state.queue.slice(0, 1);
      const pruned = pruneSuggestionMetadata(
        nextQueue,
        state.suggestedTrackIds,
        state.suggestionReasons
      );
      return {
        queue: nextQueue,
        queueIndex: state.queue.length > 0 ? 0 : -1,
        suggestedTrackIds: pruned.suggestedTrackIds,
        suggestionReasons: pruned.suggestionReasons,
        isFetchingAutoplay: false,
      };
    });
  },

  clearQueue: () => {
    cancelInFlightAutoplay();
    set({
      queue: [],
      queueIndex: -1,
      historyStack: [],
      suggestedTrackIds: [],
      suggestionReasons: {},
      suggestionReasonLabels: {},
      radioSeedTrack: null,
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

  refreshAutoplay: () => {
    cancelInFlightAutoplay();
    const current = get();
    const currentSuggestedSet = new Set(current.suggestedTrackIds);
    const strippedIds = current.queue
      .slice(1)
      .filter((item) => !isLocalTrack(item) && currentSuggestedSet.has(item.id))
      .map((item) => item.id);
    recordRefreshedAutoplayIds(strippedIds);

    set((state) => {
      const suggestedSet = new Set(state.suggestedTrackIds);
      const keptUpcoming = state.queue.slice(1).filter((item) => !suggestedSet.has(item.id));
      const nextQueue = state.queue.length > 0 ? [state.queue[0]!, ...keptUpcoming] : [];
      const pruned = pruneSuggestionMetadata(
        nextQueue,
        state.suggestedTrackIds,
        state.suggestionReasons,
        state.suggestionReasonLabels
      );
      return {
        queue: nextQueue,
        queueIndex: nextQueue.length > 0 ? 0 : -1,
        suggestedTrackIds: pruned.suggestedTrackIds,
        suggestionReasons: pruned.suggestionReasons,
        suggestionReasonLabels: pruned.suggestionReasonLabels,
        isFetchingAutoplay: false,
      };
    });
    maybeRefillAutoplay({ force: true, fromRefresh: true, lastStrippedIds: strippedIds });
  },

  startRadio: (track) => {
    if (!track || isLocalTrack(track)) {
      return;
    }
    cancelInFlightAutoplay();
    writePersistedAutoplay(true);
    const state = get();
    const isSameTrack = state.currentTrack?.id === track.id;
    const nextHistory =
      state.currentTrack && !isSameTrack
        ? pushHistory(state.historyStack, state.currentTrack)
        : state.historyStack;
    const nextCompleted =
      state.currentTrack && !isSameTrack
        ? settleOutgoingTrack(state.currentTrack)
        : state.completedSeedIds;
    const nextRecent = appendRecentlyPlayed(state.recentlyPlayedTrackIds, track);
    const suggestedSet = new Set(state.suggestedTrackIds);
    const keptUserUpcoming = isSameTrack
      ? state.queue.slice(1).filter((item) => !suggestedSet.has(item.id))
      : [];

    set({
      queue: [track, ...keptUserUpcoming],
      queueIndex: 0,
      historyStack: nextHistory,
      completedSeedIds: nextCompleted,
      suggestedTrackIds: [],
      suggestionReasons: {},
      suggestionReasonLabels: {},
      radioSeedTrack: track,
      autoplayEnabled: true,
      isFetchingAutoplay: false,
      recentlyPlayedTrackIds: nextRecent,
      ...(isSameTrack ? { isPlaying: true, playbackError: null } : trackActivationState(track)),
    });
    maybeRefillAutoplay();
  },

  clearRadioSeed: () => {
    if (!get().radioSeedTrack) {
      return;
    }
    set({ radioSeedTrack: null });
    get().refreshAutoplay();
  },

  markNotInterested: (trackId) => {
    const state = get();
    const index = state.queue.findIndex((item) => item.id === trackId);
    const removedTrack = index > 0 ? state.queue[index]! : null;
    const reasonTitle = state.suggestionReasons[trackId];

    dismissedTrackIds.add(trackId);
    dispatchTrackFeedback(trackId, "not_interested");

    if (removedTrack && index > 0) {
      const nextQueue = state.queue.filter((_, idx) => idx !== index);
      const pruned = pruneSuggestionMetadata(
        nextQueue,
        state.suggestedTrackIds,
        state.suggestionReasons
      );
      set({
        queue: nextQueue,
        queueIndex: nextQueue.length > 0 ? 0 : -1,
        suggestedTrackIds: pruned.suggestedTrackIds,
        suggestionReasons: pruned.suggestionReasons,
      });
      maybeRefillAutoplay();
    }

    return {
      trackId,
      undo: () => {
        dismissedTrackIds.delete(trackId);
        dispatchTrackFeedback(trackId, "undo_not_interested");
        if (removedTrack && index > 0) {
          set((live) => {
            if (live.queue.some((item) => item.id === trackId)) {
              return live;
            }
            const restoredQueue = [...live.queue];
            const suggestedSet = new Set(live.suggestedTrackIds);
            const insertAt = Math.max(
              Math.min(index, restoredQueue.length),
              findFirstSuggestedUpcomingIndex(restoredQueue, suggestedSet)
            );
            restoredQueue.splice(insertAt, 0, removedTrack);
            return {
              queue: restoredQueue,
              queueIndex: restoredQueue.length > 0 ? 0 : -1,
              suggestedTrackIds: Array.from(new Set([...live.suggestedTrackIds, trackId])),
              suggestionReasons: reasonTitle
                ? { ...live.suggestionReasons, [trackId]: reasonTitle }
                : live.suggestionReasons,
            };
          });
        }
      },
    };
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
    maybeRefillAutoplay();
  },

  nextTrack: (options) => {
    const {
      queue,
      historyStack,
      isShuffled,
      repeatMode,
      autoplayEnabled,
      currentTrack,
      seekRequest,
      recentlyPlayedTrackIds,
      suggestedTrackIds,
      suggestionReasons,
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
      const playedTrack = queue[0]!;
      const nextCompleted = settleOutgoingTrack(playedTrack, options);
      const targetIndex = pickUpcomingShuffledIndex(queue.length);
      const targetTrack = queue[targetIndex]!;
      const remainingUpcoming = [
        ...queue.slice(1, targetIndex),
        ...queue.slice(targetIndex + 1),
      ];
      const nextQueue =
        repeatMode === "all"
          ? [targetTrack, ...remainingUpcoming, playedTrack]
          : [targetTrack, ...remainingUpcoming];
      const pruned = pruneSuggestionMetadata(nextQueue, suggestedTrackIds, suggestionReasons);
      set({
        queue: nextQueue,
        queueIndex: 0,
        historyStack: pushHistory(historyStack, playedTrack),
        completedSeedIds: nextCompleted,
        suggestedTrackIds: pruned.suggestedTrackIds,
        suggestionReasons: pruned.suggestionReasons,
        recentlyPlayedTrackIds: appendRecentlyPlayed(recentlyPlayedTrackIds, targetTrack),
        ...trackActivationState(targetTrack),
      });
      maybeRefillAutoplay();
      return;
    }

    if (queue.length > 1) {
      const playedTrack = queue[0]!;
      const nextCompleted = settleOutgoingTrack(playedTrack, options);
      const remainingUpcoming = queue.slice(1);
      const targetTrack = remainingUpcoming[0]!;
      const nextQueue =
        repeatMode === "all" ? [...remainingUpcoming, playedTrack] : remainingUpcoming;
      const pruned = pruneSuggestionMetadata(nextQueue, suggestedTrackIds, suggestionReasons);
      set({
        queue: nextQueue,
        queueIndex: 0,
        historyStack: pushHistory(historyStack, playedTrack),
        completedSeedIds: nextCompleted,
        suggestedTrackIds: pruned.suggestedTrackIds,
        suggestionReasons: pruned.suggestionReasons,
        recentlyPlayedTrackIds: appendRecentlyPlayed(recentlyPlayedTrackIds, targetTrack),
        ...trackActivationState(targetTrack),
      });
      maybeRefillAutoplay();
      return;
    }

    if (repeatMode === "all") {
      const targetTrack = queue[0]!;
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
      return;
    }

    if (
      options?.fromEnded &&
      repeatMode === "off" &&
      autoplayEnabled &&
      currentTrack &&
      !isLocalTrack(currentTrack)
    ) {
      const nextCompleted = settleOutgoingTrack(currentTrack, { fromEnded: true });
      set({ completedSeedIds: nextCompleted });
      maybeRefillAutoplay({ advanceWhenReady: true });
      return;
    }

    set({ isPlaying: false });
  },

  prevTrack: () => {
    const {
      queue,
      historyStack,
      currentTime,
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

    if (historyStack.length > 0) {
      cancelInFlightAutoplay();
      const nextCompleted = settleOutgoingTrack(currentTrack);
      const prev = historyStack[historyStack.length - 1]!;
      const nextHistory = historyStack.slice(0, -1);
      set({
        queue: [prev, ...queue],
        queueIndex: 0,
        historyStack: nextHistory,
        completedSeedIds: nextCompleted,
        isFetchingAutoplay: false,
        recentlyPlayedTrackIds: appendRecentlyPlayed(recentlyPlayedTrackIds, prev),
        ...trackActivationState(prev),
      });
      return;
    }

    if (repeatMode === "all" && queue.length > 1) {
      cancelInFlightAutoplay();
      const lastIndex = queue.length - 1;
      const prev = queue[lastIndex];
      set({
        queue: [prev, ...queue.slice(0, lastIndex)],
        queueIndex: 0,
        isFetchingAutoplay: false,
        recentlyPlayedTrackIds: appendRecentlyPlayed(recentlyPlayedTrackIds, prev),
        ...trackActivationState(prev),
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
    if (useSleepTimerStore.getState().consumeEndOfTrack()) {
      set({ isPlaying: false });
      useToastStore
        .getState()
        .showToast("Đã hết bài hiện tại · Đã tạm dừng nhạc");
      return;
    }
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
  openNowPlaying: () => set({ isNowPlayingOpen: true, isQueueOpen: false }),
  closeNowPlaying: () => set({ isNowPlayingOpen: false }),
  setNowPlayingOpen: (open) =>
    set((state) => ({
      isNowPlayingOpen: open,
      isQueueOpen: open ? false : state.isQueueOpen,
    })),

  togglePlayPause: () => {
    const { currentTrack, isPlaying } = get();
    if (!currentTrack) {
      return;
    }
    if (!isPlaying) {
      primeAudioPlayback();
    }
    set({ isPlaying: !isPlaying, playbackError: null });
  },

  pause: () => set({ isPlaying: false }),

  resume: () => {
    if (!get().currentTrack) {
      return;
    }
    primeAudioPlayback();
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
    let trackIdToPrefetch: string | null = null;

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

      let nextPrefetchedIds = state.prefetchedTrackIds;
      const nextUp = state.queue[1];
      if (
        state.isPlaying &&
        nextUp &&
        !isLocalTrack(nextUp) &&
        nextUp.sourceType === "youtube" &&
        !nextUp.isCached &&
        nextUp.cacheStatus !== "cached" &&
        effectiveDuration > 0 &&
        effectiveDuration - safeTime <= PREFETCH_REMAINING_SEC &&
        !state.prefetchedTrackIds.includes(nextUp.id)
      ) {
        trackIdToPrefetch = nextUp.id;
        const appended = [...state.prefetchedTrackIds, nextUp.id];
        nextPrefetchedIds =
          appended.length > MAX_PREFETCHED_IDS
            ? appended.slice(appended.length - MAX_PREFETCHED_IDS)
            : appended;
      }

      return {
        currentTime: safeTime,
        duration: nextDuration,
        activeListenedSeconds: nextListened,
        lastProgressTime: safeTime,
        cacheTriggeredTrackIds: nextTriggeredIds,
        prefetchedTrackIds: nextPrefetchedIds,
      };
    });

    if (trackIdToCache) {
      dispatchBackgroundCacheTrigger(trackIdToCache);
    }
    if (trackIdToPrefetch) {
      dispatchTrackPrefetch(trackIdToPrefetch);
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
    dismissedTrackIds.clear();
    refreshedAutoplayTrackIds = [];
    useSleepTimerStore.getState().reset();
    set({ ...initialState, autoplayEnabled: readPersistedAutoplay() });
  },
};
});
