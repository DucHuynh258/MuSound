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

export type AuthStatus = "idle" | "loading" | "authenticated" | "unauthenticated";

interface AuthState {
  user: User | null;
  status: AuthStatus;
  error: string | null;
  hydrated: boolean;
  hydrate: () => Promise<void>;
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
        set({ user, status: "authenticated", hydrated: true, error: null });
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) {
          clearDesktopAuthToken();
          set({ user: null, status: "unauthenticated", hydrated: true, error: null });
        } else {
          set({
            user: null,
            status: "unauthenticated",
            hydrated: true,
            error: toErrorMessage(error),
          });
        }
      } finally {
        inFlightHydration = null;
      }
    })();

    return inFlightHydration;
  },

  login: async (input) => {
    set({ status: "loading", error: null });
    try {
      const user = await loginUser(input);
      set({ user, status: "authenticated", hydrated: true, error: null });
      return user;
    } catch (error) {
      const message = toErrorMessage(error);
      set({ user: null, status: "unauthenticated", error: message });
      throw error;
    }
  },

  register: async (input) => {
    set({ status: "loading", error: null });
    try {
      const user = await registerUser(input);
      set({ user, status: "authenticated", hydrated: true, error: null });
      return user;
    } catch (error) {
      const message = toErrorMessage(error);
      set({ user: null, status: "unauthenticated", error: message });
      throw error;
    }
  },

  logout: async () => {
    try {
      await logoutUser();
    } finally {
      set({ user: null, status: "unauthenticated", hydrated: true, error: null });
    }
  },

  clearError: () => set({ error: null }),
}));
