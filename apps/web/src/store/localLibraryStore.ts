"use client";

import { create } from "zustand";
import { desktopBridge } from "../lib/desktopBridge";
import {
  type LocalLibraryIndex,
  type LocalTrack,
  toLocalTrack,
} from "../lib/localLibrary";

export interface LocalLibraryClient {
  isDesktop: () => boolean;
  getLibrary: () => Promise<LocalLibraryIndex>;
  pickFolder: () => Promise<string | null>;
  addFolder: (folderPath: string) => Promise<LocalLibraryIndex>;
  removeFolder: (folderPath: string) => Promise<LocalLibraryIndex>;
  rescanLibrary: (folderPath?: string) => Promise<LocalLibraryIndex>;
  convertFileSrc?: (filePath: string) => string;
}

const EMPTY_INDEX: LocalLibraryIndex = {
  folders: [],
  tracks: [],
  lastScannedAt: null,
};

const defaultClient: LocalLibraryClient = {
  isDesktop: () => desktopBridge.isDesktop(),
  getLibrary: async () =>
    (await desktopBridge.invoke<LocalLibraryIndex>("get_local_library")) ?? EMPTY_INDEX,
  pickFolder: async () => desktopBridge.invoke<string | null>("pick_local_folder"),
  addFolder: async (folderPath) =>
    (await desktopBridge.invoke<LocalLibraryIndex>("add_local_folder", { folderPath })) ??
    EMPTY_INDEX,
  removeFolder: async (folderPath) =>
    (await desktopBridge.invoke<LocalLibraryIndex>("remove_local_folder", { folderPath })) ??
    EMPTY_INDEX,
  rescanLibrary: async (folderPath) =>
    (await desktopBridge.invoke<LocalLibraryIndex>("rescan_local_library", {
      folderPath: folderPath ?? null,
    })) ?? EMPTY_INDEX,
  convertFileSrc: (filePath) => desktopBridge.convertFileSrc(filePath),
};

let customClient: LocalLibraryClient | null = null;

export function setLocalLibraryClient(client: LocalLibraryClient | null): void {
  customClient = client;
}

function getClient(): LocalLibraryClient {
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

function mapIndex(
  index: LocalLibraryIndex,
  convertFileSrc?: (filePath: string) => string
): { folders: string[]; tracks: LocalTrack[]; lastScannedAt: string | null } {
  const convert = convertFileSrc ?? ((filePath) => desktopBridge.convertFileSrc(filePath));
  return {
    folders: index.folders ?? [],
    tracks: (index.tracks ?? []).map((record) => toLocalTrack(record, convert)),
    lastScannedAt: index.lastScannedAt ?? null,
  };
}

interface LocalLibraryState {
  folders: string[];
  tracks: LocalTrack[];
  lastScannedAt: string | null;
  loading: boolean;
  scanning: boolean;
  loaded: boolean;
  error: string | null;

  loadLibrary: () => Promise<void>;
  pickAndAddFolder: () => Promise<boolean>;
  removeFolder: (folderPath: string) => Promise<void>;
  rescanLibrary: (folderPath?: string) => Promise<void>;
  clearError: () => void;
  reset: () => void;
}

const initialState = {
  folders: [] as string[],
  tracks: [] as LocalTrack[],
  lastScannedAt: null as string | null,
  loading: false,
  scanning: false,
  loaded: false,
  error: null as string | null,
};

export const useLocalLibraryStore = create<LocalLibraryState>((set) => ({
  ...initialState,

  loadLibrary: async () => {
    const client = getClient();
    if (!client.isDesktop()) {
      set({ ...initialState });
      return;
    }

    set({ loading: true, error: null });
    try {
      const index = await client.getLibrary();
      set({
        ...mapIndex(index, client.convertFileSrc),
        loading: false,
        loaded: true,
        error: null,
      });
    } catch (error) {
      set({
        loading: false,
        loaded: true,
        error: toErrorMessage(error, "Không thể đọc thư viện nhạc trên máy"),
      });
    }
  },

  pickAndAddFolder: async () => {
    const client = getClient();
    if (!client.isDesktop()) {
      return false;
    }

    set({ error: null });
    try {
      const selected = await client.pickFolder();
      if (!selected || !selected.trim()) {
        return false;
      }

      set({ scanning: true, error: null });
      const index = await client.addFolder(selected.trim());
      set({
        ...mapIndex(index, client.convertFileSrc),
        scanning: false,
        loaded: true,
        error: null,
      });
      return true;
    } catch (error) {
      set({
        scanning: false,
        error: toErrorMessage(error, "Không thể quét thư mục nhạc đã chọn"),
      });
      return false;
    }
  },

  removeFolder: async (folderPath) => {
    const client = getClient();
    if (!client.isDesktop()) {
      return;
    }

    set({ scanning: true, error: null });
    try {
      const index = await client.removeFolder(folderPath);
      set({
        ...mapIndex(index, client.convertFileSrc),
        scanning: false,
        loaded: true,
        error: null,
      });
    } catch (error) {
      set({
        scanning: false,
        error: toErrorMessage(error, "Không thể gỡ thư mục khỏi thư viện"),
      });
    }
  },

  rescanLibrary: async (folderPath) => {
    const client = getClient();
    if (!client.isDesktop()) {
      return;
    }

    set({ scanning: true, error: null });
    try {
      const index = await client.rescanLibrary(folderPath);
      set({
        ...mapIndex(index, client.convertFileSrc),
        scanning: false,
        loaded: true,
        error: null,
      });
    } catch (error) {
      set({
        scanning: false,
        error: toErrorMessage(error, "Không thể quét lại thư viện nhạc trên máy"),
      });
    }
  },

  clearError: () => set({ error: null }),

  reset: () => set({ ...initialState }),
}));
