"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  MOBILE_DOCK_EXPAND_LOCK_MS,
  type MobileDockScrollState,
  createInitialDockScrollState,
  stepMobileDockScroll,
} from "../lib/mobileDockScroll";

const MOBILE_QUERY = "(max-width: 899px)";

function getNowMs(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}

export function useMobileDockScroll({ activeTab }: { activeTab: string }) {
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [isMobileViewport, setIsMobileViewport] = useState(false);
  const stateRef = useRef<MobileDockScrollState>(createInitialDockScrollState(0));
  const rafRef = useRef<number | null>(null);

  const expandDock = useCallback(() => {
    const currentY = typeof window !== "undefined" ? window.scrollY : 0;
    stateRef.current = {
      isCollapsed: false,
      lastScrollY: Math.max(0, currentY),
      accumulatedDelta: 0,
      lockedUntilMs: getNowMs() + MOBILE_DOCK_EXPAND_LOCK_MS,
    };
    setIsCollapsed(false);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }

    const mediaQuery = window.matchMedia(MOBILE_QUERY);
    const updateViewport = () => {
      const mobile = mediaQuery.matches;
      setIsMobileViewport(mobile);
      if (!mobile) {
        expandDock();
      }
    };

    updateViewport();
    mediaQuery.addEventListener("change", updateViewport);
    return () => {
      mediaQuery.removeEventListener("change", updateViewport);
    };
  }, [expandDock]);

  useEffect(() => {
    expandDock();
  }, [activeTab, expandDock]);

  useEffect(() => {
    if (!isMobileViewport || typeof window === "undefined") {
      return;
    }

    stateRef.current = createInitialDockScrollState(window.scrollY);

    const handleScroll = () => {
      if (rafRef.current !== null) {
        return;
      }
      rafRef.current = window.requestAnimationFrame(() => {
        rafRef.current = null;
        const docEl = document.documentElement;
        const nextState = stepMobileDockScroll(stateRef.current, {
          scrollY: window.scrollY,
          scrollHeight: docEl.scrollHeight,
          viewportHeight: window.innerHeight,
          nowMs: getNowMs(),
        });
        stateRef.current = nextState;
        setIsCollapsed((prev) => (prev === nextState.isCollapsed ? prev : nextState.isCollapsed));
      });
    };

    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", handleScroll);
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [isMobileViewport]);

  return { isCollapsed, expandDock };
}
