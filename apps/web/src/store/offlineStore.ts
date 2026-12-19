"use client";

import type { Track } from "@musound/shared";
import { create } from "zustand";
import { getDesktopAuthToken, getTrackStreamUrl } from "../lib/api";
import { desktopBridge } from "../lib/desktopBridge";
import { type PlayableTrack, isLocalTrack } from "../lib/localLibrary";
import type {
  OfflineCacheIndex,
  OfflineClearResult,
  OfflineDownloadProgress,
  OfflineDownloadRequest,
  OfflineTrackRecord,
} from "../lib/offlineCache";

export type OfflineDownloadStatus = "idle" | "downloading" | "saved" | "error";

export interface OfflineCacheClient {
  isDesktop: () => boolean;
  getCache: () => Promise<OfflineCacheIndex>;
  getTrackPath: (trackId: string) => Promise<string | null>;
  downloadTrack: (request: OfflineDownloadRequest) => Promise<OfflineCacheIndex>;
  deleteTrack: (trackId: string) => Promise<OfflineCacheIndex>;
  clearCache: () => Promise<OfflineClearResult>;
  onDownloadProgress: (
    handler: (payload: OfflineDownloadProgress) => void
  ) => Promise<() => void>;
  getStreamUrl?: (trackId: string) => string;
  getAuthToken?: () => string | null;
}

const EMPTY_INDEX: OfflineCacheIndex = {
  tracks: [],
  totalSizeBytes: 0,
};

const defaultClient: OfflineCacheClient = {
  isDesktop: () => desktopBridge.isDesktop(),
  getCache: async () =>
    (await desktopBridge.invoke<OfflineCacheIndex>("get_offline_cache")) ?? EMPTY_INDEX,
  getTrackPath: async (trackId) =>
    desktopBridge.invoke<string | null>("get_offline_track_path", { trackId }),
  downloadTrack: async (request) =>
    (await desktopBridge.invoke<OfflineCacheIndex>("download_track_offline", { request })) ??
    EMPTY_INDEX,
  deleteTrack: async (trackId) =>
    (await desktopBridge.invoke<OfflineCacheIndex>("delete_offline_track", { trackId })) ??
    EMPTY_INDEX,
  clearCache: async () =>
    (await desktopBridge.invoke<OfflineClearResult>("clear_offline_cache")) ?? {
      freedBytes: 0,
      index: EMPTY_INDEX,
    },
  onDownloadProgress: async (handler) =>
    desktopBridge.listen<OfflineDownloadProgress>("offline-download-progress", handler),
  getStreamUrl: getTrackStreamUrl,
  getAuthToken: getDesktopAuthToken,
};

let customClient: OfflineCacheClient | null = null;

export function setOfflineCacheClient(client: OfflineCacheClient | null): void {
  customClient = client;
}

function getClient(): OfflineCacheClient {
  return customClient ?? defaultClient;
}

function toErrorMessage(error: unknown, fallback: string): string {
  if (typeof error === "string" && error.trim()) {
    return error.trim();
  }
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return fallback;
}

function buildManifestState(
  index: OfflineCacheIndex,
  prev: {
    statusesById: Record<string, OfflineDownloadStatus>;
    progressById: Record<string, number>;
    errorsById: Record<string, string>;
    pendingTracksById: Record<string, Track>;
  }
) {
  const tracks = index.tracks ?? [];
  const recordsById: Record<string, OfflineTrackRecord> = {};
  const statusesById: Record<string, OfflineDownloadStatus> = {};
  const progressById: Record<string, number> = {};
  const errorsById: Record<string, string> = {};
  const pendingTracksById: Record<string, Track> = {};

  for (const record of tracks) {
    recordsById[record.trackId] = record;
    statusesById[record.trackId] = "saved";
    progressById[record.trackId] = 100;
  }

  for (const [trackId, status] of Object.entries(prev.statusesById)) {
    if (recordsById[trackId]) {
      continue;
    }
    if (status === "downloading" || status === "error") {
      statusesById[trackId] = status;
      if (trackId in prev.progressById) {
        progressById[trackId] = prev.progressById[trackId]!;
      }
      if (trackId in prev.errorsById) {
        errorsById[trackId] = prev.errorsById[trackId]!;
      }
      if (trackId in prev.pendingTracksById) {
        pendingTracksById[trackId] = prev.pendingTracksById[trackId]!;
      }
    }
  }

  const totalSizeBytes =
    typeof index.totalSizeBytes === "number" && Number.isFinite(index.totalSizeBytes)
      ? index.totalSizeBytes
      : tracks.reduce((sum, item) => sum + (item.fileSizeBytes || 0), 0);

  return {
    tracks,
    recordsById,
    statusesById,
    progressById,
    errorsById,
    pendingTracksById,
    totalSizeBytes,
  };
}

export interface SavePlaylistSummary {
  savedCount: number;
  skippedCount: number;
  failedCount: number;
}

interface OfflineStoreState {
  tracks: OfflineTrackRecord[];
  recordsById: Record<string, OfflineTrackRecord>;
  statusesById: Record<string, OfflineDownloadStatus>;
  progressById: Record<string, number>;
  errorsById: Record<string, string>;
  pendingTracksById: Record<string, Track>;
  totalSizeBytes: number;
  loaded: boolean;
  loading: boolean;
  clearing: boolean;
  error: string | null;

  loadOfflineCache: () => Promise<void>;
  subscribeDownloadProgress: () => Promise<() => void>;
  saveTrackOffline: (track: PlayableTrack) => Promise<boolean>;
  savePlaylistOffline: (tracks: PlayableTrack[]) => Promise<SavePlaylistSummary>;
  deleteOfflineTrack: (trackId: string) => Promise<void>;
  clearAllOfflineCache: () => Promise<number>;
  lookupOfflineTrackPath: (trackId: string) => Promise<string | null>;
  getOfflinePath: (trackId: string) => string | null;
  getTrackStatus: (trackId: string) => OfflineDownloadStatus;
  getTrackProgress: (trackId: string) => number;
  handleDownloadProgress: (payload: OfflineDownloadProgress) => void;
  clearError: () => void;
  reset: () => void;
}

const initialState = {
  tracks: [] as OfflineTrackRecord[],
  recordsById: {} as Record<string, OfflineTrackRecord>,
  statusesById: {} as Record<string, OfflineDownloadStatus>,
  progressById: {} as Record<string, number>,
  errorsById: {} as Record<string, string>,
  pendingTracksById: {} as Record<string, Track>,
  totalSizeBytes: 0,
  loaded: false,
  loading: false,
  clearing: false,
  error: null as string | null,
};

function noopUnlisten(): void {}

export const useOfflineStore = create<OfflineStoreState>((set, get) => ({
  ...initialState,

  loadOfflineCache: async () => {
    const client = getClient();
    if (!client.isDesktop()) {
      set({ ...initialState });
      return;
    }

    set({ loading: true, error: null });
    try {
      const index = await client.getCache();
      set((state) => ({
        ...buildManifestState(index, state),
        loading: false,
        loaded: true,
        error: null,
      }));
    } catch (error) {
      set({
        loading: false,
        loaded: true,
        error: toErrorMessage(error, "Không thể đọc danh sách nhạc đã tải về"),
      });
    }
  },

  subscribeDownloadProgress: async () => {
    const client = getClient();
    if (!client.isDesktop()) {
      return noopUnlisten;
    }
    return client.onDownloadProgress((payload) => {
      get().handleDownloadProgress(payload);
    });
  },

  handleDownloadProgress: (payload) => {
    if (!payload || !payload.trackId) {
      return;
    }
    const clamped = Math.max(0, Math.min(100, Math.round(payload.progress)));
    set((state) => {
      if (state.statusesById[payload.trackId] === "saved") {
        return state;
      }
      return {
        statusesById: {
          ...state.statusesById,
          [payload.trackId]: "downloading",
        },
        progressById: {
          ...state.progressById,
          [payload.trackId]: clamped,
        },
      };
    });
  },

  saveTrackOffline: async (track) => {
    const client = getClient();
    if (!client.isDesktop() || isLocalTrack(track)) {
      return false;
    }

    const currentStatus = get().statusesById[track.id];
    if (currentStatus === "downloading" || currentStatus === "saved") {
      return false;
    }

    const getStreamUrl = client.getStreamUrl ?? getTrackStreamUrl;
    const getAuthToken = client.getAuthToken ?? getDesktopAuthToken;

    set((state) => {
      const nextErrors = { ...state.errorsById };
      delete nextErrors[track.id];
      return {
        statusesById: { ...state.statusesById, [track.id]: "downloading" },
        progressById: { ...state.progressById, [track.id]: 0 },
        errorsById: nextErrors,
        pendingTracksById: { ...state.pendingTracksById, [track.id]: track },
        error: null,
      };
    });

    try {
      const index = await client.downloadTrack({
        trackId: track.id,
        sourceType: track.sourceType,
        sourceId: track.sourceId,
        title: track.title,
        artist: track.artist,
        durationSec: track.durationSec,
        thumbnailUrl: track.thumbnailUrl,
        mimeType: track.mimeType ?? null,
        url: getStreamUrl(track.id),
        authToken: getAuthToken(),
      });

      set((state) => {
        const nextErrors = { ...state.errorsById };
        const nextPending = { ...state.pendingTracksById };
        delete nextErrors[track.id];
        delete nextPending[track.id];
        return {
          ...buildManifestState(index, {
            statusesById: { ...state.statusesById, [track.id]: "saved" },
            progressById: { ...state.progressById, [track.id]: 100 },
            errorsById: nextErrors,
            pendingTracksById: nextPending,
          }),
          loaded: true,
          error: null,
        };
      });
      return true;
    } catch (error) {
      const message = toErrorMessage(error, "Không thể lưu bài hát để nghe offline");
      set((state) => ({
        statusesById: { ...state.statusesById, [track.id]: "error" },
        errorsById: { ...state.errorsById, [track.id]: message },
        error: message,
      }));
      return false;
    }
  },

  savePlaylistOffline: async (tracks) => {
    const client = getClient();
    if (!client.isDesktop()) {
      return { savedCount: 0, skippedCount: 0, failedCount: 0 };
    }

    let savedCount = 0;
    let skippedCount = 0;
    let failedCount = 0;

    for (const track of tracks) {
      if (isLocalTrack(track)) {
        skippedCount += 1;
        continue;
      }
      const status = get().statusesById[track.id];
      if (status === "saved" || status === "downloading") {
        skippedCount += 1;
        continue;
      }
      const ok = await get().saveTrackOffline(track);
      if (ok) {
        savedCount += 1;
      } else {
        failedCount += 1;
      }
    }

    return { savedCount, skippedCount, failedCount };
  },

  deleteOfflineTrack: async (trackId) => {
    const client = getClient();
    if (!client.isDesktop()) {
      return;
    }

    set({ error: null });
    try {
      const index = await client.deleteTrack(trackId);
      set((state) => {
        const nextStatuses = { ...state.statusesById };
        const nextProgress = { ...state.progressById };
        const nextErrors = { ...state.errorsById };
        const nextPending = { ...state.pendingTracksById };
        delete nextStatuses[trackId];
        delete nextProgress[trackId];
        delete nextErrors[trackId];
        delete nextPending[trackId];
        return {
          ...buildManifestState(index, {
            statusesById: nextStatuses,
            progressById: nextProgress,
            errorsById: nextErrors,
            pendingTracksById: nextPending,
          }),
          loaded: true,
          error: null,
        };
      });
    } catch (error) {
      set({ error: toErrorMessage(error, "Không thể xóa bài hát offline") });
    }
  },

  clearAllOfflineCache: async () => {
    const client = getClient();
    if (!client.isDesktop()) {
      return 0;
    }

    set({ clearing: true, error: null });
    try {
      const result = await client.clearCache();
      set({
        ...buildManifestState(result.index ?? EMPTY_INDEX, {
          statusesById: {},
          progressById: {},
          errorsById: {},
          pendingTracksById: {},
        }),
        clearing: false,
        loaded: true,
        error: null,
      });
      return result.freedBytes;
    } catch (error) {
      set({
        clearing: false,
        error: toErrorMessage(error, "Không thể dọn bộ nhớ đệm offline"),
      });
      return 0;
    }
  },

  lookupOfflineTrackPath: async (trackId) => {
    const client = getClient();
    if (!client.isDesktop()) {
      return null;
    }
    try {
      return await client.getTrackPath(trackId);
    } catch {
      return null;
    }
  },

  getOfflinePath: (trackId) => {
    const record = get().recordsById[trackId];
    return record?.filePath ?? null;
  },

  getTrackStatus: (trackId) => get().statusesById[trackId] ?? "idle",

  getTrackProgress: (trackId) => get().progressById[trackId] ?? 0,

  clearError: () => set({ error: null }),

  reset: () => set({ ...initialState }),
}));
