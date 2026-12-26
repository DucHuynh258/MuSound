"use client";

import { useSyncExternalStore } from "react";
import { desktopBridge } from "../lib/desktopBridge";

const listeners = new Set<() => void>();

let browserVisible = true;
let desktopWindowVisible = true;
let combinedVisible = true;
let attached = false;
let unlistenDesktop: (() => void) | null = null;
let desktopSubscriptionGen = 0;

function syncDocumentHiddenFlag(visible: boolean): void {
  if (typeof document === "undefined") {
    return;
  }
  if (visible) {
    delete document.documentElement.dataset.appHidden;
  } else {
    document.documentElement.dataset.appHidden = "true";
  }
}

function recomputeVisibility(): void {
  const next = browserVisible && desktopWindowVisible;
  if (next === combinedVisible) {
    return;
  }
  combinedVisible = next;
  syncDocumentHiddenFlag(next);
  for (const listener of listeners) {
    listener();
  }
}

function handleVisibilityChange(): void {
  if (typeof document === "undefined") {
    return;
  }
  browserVisible = document.visibilityState !== "hidden";
  recomputeVisibility();
}

function attachSources(): void {
  if (attached || typeof document === "undefined") {
    return;
  }
  attached = true;
  browserVisible = document.visibilityState !== "hidden";
  desktopWindowVisible = true;
  combinedVisible = browserVisible && desktopWindowVisible;
  syncDocumentHiddenFlag(combinedVisible);

  document.addEventListener("visibilitychange", handleVisibilityChange);

  if (desktopBridge.isDesktop()) {
    const gen = ++desktopSubscriptionGen;
    void desktopBridge.onWindowVisibilityChange((visible) => {
      if (gen !== desktopSubscriptionGen) {
        return;
      }
      desktopWindowVisible = visible;
      recomputeVisibility();
    }).then((unlisten) => {
      if (gen !== desktopSubscriptionGen) {
        unlisten();
      } else {
        unlistenDesktop = unlisten;
      }
    });
  }
}

function detachSources(): void {
  if (!attached) {
    return;
  }
  attached = false;
  desktopSubscriptionGen += 1;
  if (typeof document !== "undefined") {
    document.removeEventListener("visibilitychange", handleVisibilityChange);
  }
  unlistenDesktop?.();
  unlistenDesktop = null;
  browserVisible = true;
  desktopWindowVisible = true;
  combinedVisible = true;
  syncDocumentHiddenFlag(true);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  attachSources();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      detachSources();
    }
  };
}

function getSnapshot(): boolean {
  return combinedVisible;
}

function getServerSnapshot(): boolean {
  return true;
}

/**
 * Returns whether the app window is currently visible to the user,
 * combining browser `visibilityState` and Tauri desktop hide/minimize events.
 */
export function useAppVisibility(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

/**
 * Imperative visibility check suitable for `requestAnimationFrame` loops.
 */
export function isAppCurrentlyVisible(): boolean {
  if (typeof document !== "undefined" && document.visibilityState === "hidden") {
    return false;
  }
  return combinedVisible;
}
