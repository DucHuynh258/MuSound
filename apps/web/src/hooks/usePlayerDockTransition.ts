"use client";

import {
  type CSSProperties,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  PLAYER_DOCK_ENTER_MS,
  PLAYER_DOCK_EXIT_MS,
  PLAYER_DOCK_PULSE_DELAY_MS,
  type PlayerDockMetrics,
  type PlayerDockTarget,
  buildPlayerDockCssVars,
  measurePlayerDockTarget,
  setPlayerDockTargetHidden,
  triggerPlayerDockLandingPulse,
} from "../lib/playerDockAnimation";
import { useAnimatedPresence } from "./useAnimatedPresence";

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

interface PlayerDockTransitionState {
  shouldRender: boolean;
  isVisible: boolean;
  isSettled: boolean;
  dockStyle: CSSProperties;
}

export function usePlayerDockTransition(
  open: boolean,
  target: PlayerDockTarget
): PlayerDockTransitionState {
  const presence = useAnimatedPresence(open, { durationMs: PLAYER_DOCK_EXIT_MS });
  const [metrics, setMetrics] = useState<PlayerDockMetrics | null>(null);
  const [isSettled, setIsSettled] = useState(false);
  const prevOpenRef = useRef(open);
  const pulseTimerRef = useRef<number | null>(null);

  useIsomorphicLayoutEffect(() => {
    if (pulseTimerRef.current !== null) {
      window.clearTimeout(pulseTimerRef.current);
      pulseTimerRef.current = null;
    }

    if (open) {
      setMetrics(measurePlayerDockTarget(target));
      setPlayerDockTargetHidden(target, true);
    } else if (prevOpenRef.current) {
      setMetrics((prev) => measurePlayerDockTarget(target) ?? prev);
      setPlayerDockTargetHidden(target, true);
      if (window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) {
        setPlayerDockTargetHidden(target, false);
      } else {
        pulseTimerRef.current = window.setTimeout(() => {
          pulseTimerRef.current = null;
          setPlayerDockTargetHidden(target, false);
          triggerPlayerDockLandingPulse(target);
        }, PLAYER_DOCK_PULSE_DELAY_MS);
      }
    }

    prevOpenRef.current = open;

    return () => {
      if (pulseTimerRef.current !== null) {
        window.clearTimeout(pulseTimerRef.current);
        pulseTimerRef.current = null;
      }
    };
  }, [open, target]);

  useEffect(() => {
    return () => {
      setPlayerDockTargetHidden(target, false);
    };
  }, [target]);

  useEffect(() => {
    if (!open || !presence.isVisible) {
      setIsSettled(false);
      return;
    }

    if (window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) {
      setIsSettled(true);
      return;
    }

    const timer = window.setTimeout(() => {
      setIsSettled(true);
    }, PLAYER_DOCK_ENTER_MS);

    return () => {
      window.clearTimeout(timer);
    };
  }, [open, presence.isVisible]);

  const dockStyle = useMemo(
    () => buildPlayerDockCssVars(metrics, target) as CSSProperties,
    [metrics, target]
  );

  return {
    shouldRender: presence.shouldRender,
    isVisible: presence.isVisible,
    isSettled,
    dockStyle,
  };
}
