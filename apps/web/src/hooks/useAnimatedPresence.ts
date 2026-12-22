"use client";

import { useEffect, useState } from "react";

interface UseAnimatedPresenceOptions {
  /** Exit transition duration in milliseconds. Defaults to 260ms (`--duration-normal`). */
  durationMs?: number;
}

interface AnimatedPresenceState {
  shouldRender: boolean;
  isVisible: boolean;
}

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

const UNMOUNT_BUFFER_MS = 30;

/**
 * Manages mount/unmount lifecycle so modals, drawers, sheets, and inline panels
 * complete CSS exit transitions before unmounting from the DOM.
 */
export function useAnimatedPresence(
  open: boolean,
  options?: UseAnimatedPresenceOptions
): AnimatedPresenceState {
  const durationMs = options?.durationMs ?? 280;
  const [shouldRender, setShouldRender] = useState(open);
  const [isVisible, setIsVisible] = useState(false);

  useEffect(() => {
    if (open) {
      setShouldRender(true);
      if (prefersReducedMotion()) {
        setIsVisible(true);
        return;
      }

      let raf2 = 0;
      const raf1 = window.requestAnimationFrame(() => {
        raf2 = window.requestAnimationFrame(() => {
          setIsVisible(true);
        });
      });

      return () => {
        window.cancelAnimationFrame(raf1);
        if (raf2) {
          window.cancelAnimationFrame(raf2);
        }
      };
    }

    setIsVisible(false);

    if (prefersReducedMotion()) {
      setShouldRender(false);
      return;
    }

    const timer = window.setTimeout(() => {
      setShouldRender(false);
    }, durationMs + UNMOUNT_BUFFER_MS);

    return () => {
      window.clearTimeout(timer);
    };
  }, [open, durationMs]);

  const effectiveShouldRender = open || shouldRender;

  return {
    shouldRender: effectiveShouldRender,
    isVisible: effectiveShouldRender && isVisible,
  };
}
