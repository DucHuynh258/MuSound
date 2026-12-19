"use client";

import type { LoginInput, RegisterInput, User } from "@musound/shared";
import { create } from "zustand";
import {
  ApiError,
  clearDesktopAuthToken,
  fetchCurrentUser,
  loginUser,
  logoutUser,
  registerUser,
} from "../lib/api";
import { desktopBridge } from "../lib/desktopBridge";

export type AuthStatus = "idle" | "loading" | "authenticated" | "unauthenticated" | "offline";

interface AuthState {
  user: User | null;
  status: AuthStatus;
  error: string | null;
  hydrated: boolean;
  isOfflineMode: boolean;
  hydrate: () => Promise<void>;
  enterOfflineMode: () => void;
  retryOnline: () => Promise<void>;
  login: (input: LoginInput) => Promise<User>;
  register: (input: RegisterInput) => Promise<User>;
  logout: () => Promise<void>;
  clearError: () => void;
}

let inFlightHydration: Promise<void> | null = null;

function toErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    return error.message;
  }
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return "Đã xảy ra lỗi không xác định";
}

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  status: "idle",
  error: null,
  hydrated: false,
  isOfflineMode: false,

  hydrate: async () => {
    if (get().hydrated) {
      return;
    }
    if (inFlightHydration) {
      return inFlightHydration;
    }

    set({ status: "loading", error: null });

    inFlightHydration = (async () => {
      try {
        const user = await fetchCurrentUser();
        set({
          user,
          status: "authenticated",
          hydrated: true,
          error: null,
          isOfflineMode: false,
        });
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) {
          clearDesktopAuthToken();
          set({
            user: null,
            status: "unauthenticated",
            hydrated: true,
            error: null,
            isOfflineMode: false,
          });
        } else if (
          desktopBridge.isDesktop() &&
          error instanceof ApiError &&
          error.code === "NETWORK_ERROR"
        ) {
          set({
            user: null,
            status: "offline",
            hydrated: true,
            error: toErrorMessage(error),
            isOfflineMode: true,
          });
        } else {
          set({
            user: null,
            status: "unauthenticated",
            hydrated: true,
            error: toErrorMessage(error),
            isOfflineMode: false,
          });
        }
      } finally {
        inFlightHydration = null;
      }
    })();

    return inFlightHydration;
  },

  enterOfflineMode: () => {
    if (!desktopBridge.isDesktop()) {
      return;
    }
    set({
      user: null,
      status: "offline",
      hydrated: true,
      isOfflineMode: true,
    });
  },

  retryOnline: async () => {
    set({ hydrated: false, isOfflineMode: false, status: "idle", error: null });
    await get().hydrate();
  },

  login: async (input) => {
    set({ status: "loading", error: null });
    try {
      const user = await loginUser(input);
      set({
        user,
        status: "authenticated",
        hydrated: true,
        error: null,
        isOfflineMode: false,
      });
      return user;
    } catch (error) {
      const message = toErrorMessage(error);
      set({ user: null, status: "unauthenticated", error: message, isOfflineMode: false });
      throw error;
    }
  },

  register: async (input) => {
    set({ status: "loading", error: null });
    try {
      const user = await registerUser(input);
      set({
        user,
        status: "authenticated",
        hydrated: true,
        error: null,
        isOfflineMode: false,
      });
      return user;
    } catch (error) {
      const message = toErrorMessage(error);
      set({ user: null, status: "unauthenticated", error: message, isOfflineMode: false });
      throw error;
    }
  },

  logout: async () => {
    try {
      await logoutUser();
    } finally {
      set({
        user: null,
        status: "unauthenticated",
        hydrated: true,
        error: null,
        isOfflineMode: false,
      });
    }
  },

  clearError: () => set({ error: null }),
}));
