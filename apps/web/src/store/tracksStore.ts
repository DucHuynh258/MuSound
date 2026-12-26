"use client";

import type { Track } from "@musound/shared";
import { create } from "zustand";
import { ApiError, type UploadTrackInput, fetchTracks, uploadTrack } from "../lib/api";

interface TracksState {
  tracks: Track[];
  loading: boolean;
  uploading: boolean;
  loaded: boolean;
  error: string | null;
  uploadError: string | null;
  loadTracks: () => Promise<void>;
  uploadTrack: (input: UploadTrackInput) => Promise<Track>;
  upsertTrack: (track: Track) => void;
  clearUploadError: () => void;
  reset: () => void;
}

function toErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    return error.message;
  }
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return fallback;
}

const initialState = {
  tracks: [] as Track[],
  loading: false,
  uploading: false,
  loaded: false,
  error: null as string | null,
  uploadError: null as string | null,
};

export const useTracksStore = create<TracksState>((set) => ({
  ...initialState,

  loadTracks: async () => {
    set({ loading: true, error: null });
    try {
      const rawTracks = await fetchTracks({ sourceType: "upload" });
      const tracks = rawTracks.filter((item) => item.sourceType === "upload");
      set({ tracks, loading: false, loaded: true, error: null });
    } catch (error) {
      set({
        loading: false,
        loaded: true,
        error: toErrorMessage(error, "Không thể tải danh sách bài hát"),
      });
    }
  },

  uploadTrack: async (input) => {
    set({ uploading: true, uploadError: null });
    try {
      const created = await uploadTrack(input);
      set((state) => ({
        tracks: [created, ...state.tracks.filter((item) => item.id !== created.id)],
        uploading: false,
        loaded: true,
        uploadError: null,
      }));
      return created;
    } catch (error) {
      const message = toErrorMessage(error, "Không thể tải lên tệp âm thanh");
      set({ uploading: false, uploadError: message });
      throw error;
    }
  },

  upsertTrack: (track) => {
    set((state) => {
      if (track.sourceType !== "upload") {
        return state;
      }
      const exists = state.tracks.some((item) => item.id === track.id);
      if (exists) {
        return {
          tracks: state.tracks.map((item) => (item.id === track.id ? track : item)),
        };
      }
      return {
        tracks: [track, ...state.tracks],
      };
    });
  },

  clearUploadError: () => set({ uploadError: null }),

  reset: () => set({ ...initialState }),
}));
