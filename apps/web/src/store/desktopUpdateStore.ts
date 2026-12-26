"use client";

import { create } from "zustand";
import { desktopBridge } from "../lib/desktopBridge";

export type DesktopUpdateStatus =
  | "idle"
  | "checking"
  | "available"
  | "up-to-date"
  | "downloading"
  | "installing"
  | "error"
  | "unconfigured";

export interface DesktopAppInfo {
  version: string;
  updaterConfigured: boolean;
}

export interface DesktopUpdateInfo {
  currentVersion: string;
  version: string;
  body: string | null;
  date: string | null;
}

export interface DesktopUpdateCheckResult {
  status: "available" | "up-to-date" | "unconfigured";
  currentVersion: string;
  update: DesktopUpdateInfo | null;
}

export interface DesktopUpdateProgress {
  downloadedBytes: number;
  totalBytes: number | null;
  progress: number | null;
  stage: "downloading" | "installing";
}

export interface DesktopUpdateClient {
  isDesktop: () => boolean;
  getAppInfo: () => Promise<DesktopAppInfo | null>;
  checkForUpdate: () => Promise<DesktopUpdateCheckResult | null>;
  installUpdate: () => Promise<void>;
  onProgress: (handler: (payload: DesktopUpdateProgress) => void) => Promise<() => void>;
}

const defaultClient: DesktopUpdateClient = {
  isDesktop: () => desktopBridge.isDesktop(),
  getAppInfo: () => desktopBridge.invoke<DesktopAppInfo>("get_desktop_app_info"),
  checkForUpdate: () =>
    desktopBridge.invoke<DesktopUpdateCheckResult>("check_desktop_update"),
  installUpdate: async () => {
    await desktopBridge.invoke<void>("install_desktop_update");
  },
  onProgress: (handler) =>
    desktopBridge.listen<DesktopUpdateProgress>("desktop-update-progress", handler),
};

let customClient: DesktopUpdateClient | null = null;

export function setDesktopUpdateClient(client: DesktopUpdateClient | null): void {
  customClient = client;
}

function getClient(): DesktopUpdateClient {
  return customClient ?? defaultClient;
}

function toErrorMessage(error: unknown, fallback: string): string {
  if (typeof error === "string" && error.trim()) {
    return error.trim();
  }
  if (error instanceof Error && error.message.trim()) {
    return error.message.trim();
  }
  return fallback;
}

interface DesktopUpdateState {
  currentVersion: string | null;
  updaterConfigured: boolean;
  status: DesktopUpdateStatus;
  availableUpdate: DesktopUpdateInfo | null;
  progress: number | null;
  downloadedBytes: number;
  totalBytes: number | null;
  error: string | null;
  dismissed: boolean;
  loadAppInfo: () => Promise<void>;
  checkForUpdate: (options?: { silent?: boolean }) => Promise<void>;
  installUpdate: () => Promise<void>;
  dismissBanner: () => void;
  subscribeProgress: () => Promise<() => void>;
  reset: () => void;
}

const INITIAL_STATE = {
  currentVersion: null,
  updaterConfigured: false,
  status: "idle" as DesktopUpdateStatus,
  availableUpdate: null,
  progress: null,
  downloadedBytes: 0,
  totalBytes: null,
  error: null,
  dismissed: false,
};

export const useDesktopUpdateStore = create<DesktopUpdateState>((set, get) => ({
  ...INITIAL_STATE,

  loadAppInfo: async () => {
    const client = getClient();
    if (!client.isDesktop()) {
      return;
    }
    try {
      const info = await client.getAppInfo();
      if (!info) {
        return;
      }
      set({
        currentVersion: info.version,
        updaterConfigured: info.updaterConfigured,
      });
    } catch {
      // Best-effort metadata lookup
    }
  },

  checkForUpdate: async (options) => {
    const client = getClient();
    if (!client.isDesktop()) {
      return;
    }

    const currentStatus = get().status;
    if (
      currentStatus === "checking" ||
      currentStatus === "downloading" ||
      currentStatus === "installing"
    ) {
      return;
    }

    const silent = options?.silent ?? false;
    if (!silent) {
      set({ status: "checking", error: null });
    }

    try {
      const result = await client.checkForUpdate();
      if (!result) {
        if (!silent) {
          set({ status: "idle" });
        }
        return;
      }

      if (result.status === "available" && result.update) {
        set({
          currentVersion: result.currentVersion,
          updaterConfigured: true,
          status: "available",
          availableUpdate: result.update,
          progress: null,
          downloadedBytes: 0,
          totalBytes: null,
          error: null,
          dismissed: false,
        });
        return;
      }

      if (result.status === "unconfigured") {
        set({
          currentVersion: result.currentVersion,
          updaterConfigured: false,
          availableUpdate: null,
          status: silent ? "idle" : "unconfigured",
          error: null,
        });
        return;
      }

      set({
        currentVersion: result.currentVersion,
        updaterConfigured: true,
        availableUpdate: null,
        status: silent ? "idle" : "up-to-date",
        error: null,
      });
    } catch (error) {
      if (silent) {
        return;
      }
      set({
        status: "error",
        error: toErrorMessage(error, "Không thể kiểm tra bản cập nhật."),
      });
    }
  },

  installUpdate: async () => {
    const client = getClient();
    if (!client.isDesktop()) {
      return;
    }

    const currentStatus = get().status;
    if (currentStatus === "downloading" || currentStatus === "installing") {
      return;
    }

    set({
      status: "downloading",
      progress: 0,
      downloadedBytes: 0,
      totalBytes: null,
      error: null,
      dismissed: false,
    });

    try {
      await client.installUpdate();
    } catch (error) {
      set({
        status: "error",
        error: toErrorMessage(error, "Không thể tải hoặc cài đặt bản cập nhật."),
      });
    }
  },

  dismissBanner: () => {
    set({ dismissed: true });
  },

  subscribeProgress: async () => {
    const client = getClient();
    if (!client.isDesktop()) {
      return () => {};
    }
    return client.onProgress((payload) => {
      if (payload.stage === "installing") {
        set({
          status: "installing",
          progress: 100,
          error: null,
        });
        return;
      }
      set({
        status: "downloading",
        downloadedBytes: payload.downloadedBytes,
        totalBytes: payload.totalBytes,
        progress: payload.progress,
      });
    });
  },

  reset: () => {
    set({ ...INITIAL_STATE });
  },
}));
