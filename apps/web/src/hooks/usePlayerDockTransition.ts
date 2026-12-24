"use client";

import {
  type CSSProperties,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ActiveArtworkFlight } from "../components/PlayerArtworkFlight";
import {
  PLAYER_DOCK_ENTER_MS,
  PLAYER_DOCK_EXIT_MS,
  PLAYER_DOCK_PULSE_DELAY_MS,
  type PlayerDockMetrics,
  type PlayerDockTarget,
  type RectLike,
  buildPlayerDockCssVars,
  computeArtworkFlightGeometry,
  computeControlsFlightGeometry,
  computeTitleFlightGeometry,
  measurePlayerArtworkTarget,
  measurePlayerDockTarget,
  measurePlayerSharedTarget,
  setPlayerDockTargetHidden,
  setPlayerSharedTargetsHidden,
  triggerPlayerDockLandingPulse,
} from "../lib/playerDockAnimation";
import { useAnimatedPresence } from "./useAnimatedPresence";

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

interface PlayerDockTransitionOptions {
  getOpenArtworkRect?: () => RectLike | null;
  getLiveArtworkRect?: () => RectLike | null;
  getArtworkRadius?: () => number;
  getOpenTitleRect?: () => RectLike | null;
  getLiveTitleRect?: () => RectLike | null;
  getTitleText?: () => string;
  getOpenControlsRect?: () => RectLike | null;
  getLiveControlsRect?: () => RectLike | null;
  getShowSkipInMini?: () => boolean;
}

interface PlayerDockTransitionState {
  shouldRender: boolean;
  isVisible: boolean;
  isSettled: boolean;
  dockStyle: CSSProperties;
  isArtworkFlying: boolean;
  artworkFlight: ActiveArtworkFlight | null;
  handleArtworkFlightComplete: (flightId: number) => void;
}

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function usePlayerDockTransition(
  open: boolean,
  target: PlayerDockTarget,
  options?: PlayerDockTransitionOptions
): PlayerDockTransitionState {
  const presence = useAnimatedPresence(open, { durationMs: PLAYER_DOCK_EXIT_MS });
  const [metrics, setMetrics] = useState<PlayerDockMetrics | null>(null);
  const [isSettled, setIsSettled] = useState(false);
  const [isArtworkFlying, setIsArtworkFlying] = useState(false);
  const [artworkFlight, setArtworkFlight] = useState<ActiveArtworkFlight | null>(null);

  const optionsRef = useRef(options);
  optionsRef.current = options;

  const metricsRef = useRef<PlayerDockMetrics | null>(null);
  const flightIdRef = useRef(0);
  const pendingEnterFlightRef = useRef(false);
  const prevOpenRef = useRef(open);
  const pulseTimerRef = useRef<number | null>(null);

  const handleArtworkFlightComplete = useCallback(
    (flightId: number) => {
      if (flightId !== flightIdRef.current) {
        return;
      }
      setPlayerSharedTargetsHidden(target, false);
      setArtworkFlight(null);
      setIsArtworkFlying(false);
    },
    [target]
  );

  useIsomorphicLayoutEffect(() => {
    if (pulseTimerRef.current !== null) {
      window.clearTimeout(pulseTimerRef.current);
      pulseTimerRef.current = null;
    }

    if (open) {
      const nextMetrics = measurePlayerDockTarget(target);
      metricsRef.current = nextMetrics;
      setMetrics(nextMetrics);
      flightIdRef.current += 1;
      setArtworkFlight(null);
      setPlayerDockTargetHidden(target, true);
      setPlayerSharedTargetsHidden(target, false);

      if (!prefersReducedMotion() && optionsRef.current?.getOpenArtworkRect) {
        pendingEnterFlightRef.current = true;
        setIsArtworkFlying(true);
      } else {
        pendingEnterFlightRef.current = false;
        setIsArtworkFlying(false);
      }
    } else if (prevOpenRef.current) {
      const wasPendingEnter = pendingEnterFlightRef.current;
      pendingEnterFlightRef.current = false;

      const nextMetrics = measurePlayerDockTarget(target) ?? metricsRef.current;
      metricsRef.current = nextMetrics;
      setMetrics(nextMetrics);

      if (wasPendingEnter || prefersReducedMotion()) {
        flightIdRef.current += 1;
        setArtworkFlight(null);
        setPlayerDockTargetHidden(target, false);
        setPlayerSharedTargetsHidden(target, false);
        setIsArtworkFlying(false);
      } else {
        setPlayerDockTargetHidden(target, true);
        const opts = optionsRef.current;
        const heroRect = opts?.getLiveArtworkRect?.() ?? null;
        const mini = measurePlayerArtworkTarget(target);
        const geometry =
          heroRect && mini
            ? computeArtworkFlightGeometry(heroRect, mini.rect, {
                fromRadiusPx: opts?.getArtworkRadius?.() ?? 16,
                toRadiusPx: mini.borderRadius,
                direction: "exit",
              })
            : null;

        if (geometry) {
          const heroTitleRect = opts?.getLiveTitleRect?.() ?? null;
          const miniTitle = measurePlayerSharedTarget("data-player-title-target", target);
          const title =
            heroTitleRect && miniTitle
              ? computeTitleFlightGeometry(heroTitleRect, miniTitle.rect, {
                  fromFontPx: 20,
                  toFontPx: 13.5,
                  direction: "exit",
                  miniTextColor: miniTitle.color,
                })
              : null;

          const heroControlsRect = opts?.getLiveControlsRect?.() ?? null;
          const miniControls = measurePlayerSharedTarget(
            "data-player-controls-target",
            target
          );
          const controls =
            heroControlsRect && miniControls
              ? computeControlsFlightGeometry(heroControlsRect, miniControls.rect, {
                  direction: "exit",
                })
              : null;

          const id = ++flightIdRef.current;
          setPlayerSharedTargetsHidden(target, true);
          setIsArtworkFlying(true);
          setArtworkFlight({
            id,
            direction: "exit",
            geometry,
            title,
            controls,
            titleText: title ? opts?.getTitleText?.() : undefined,
            showSkipInMini: opts?.getShowSkipInMini?.() ?? true,
          });
        } else {
          flightIdRef.current += 1;
          setArtworkFlight(null);
          setPlayerSharedTargetsHidden(target, false);
          setIsArtworkFlying(false);
        }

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

  useIsomorphicLayoutEffect(() => {
    if (!presence.isVisible || !pendingEnterFlightRef.current) {
      return;
    }

    pendingEnterFlightRef.current = false;

    const opts = optionsRef.current;
    const mini = measurePlayerArtworkTarget(target);
    const heroOpenRect = opts?.getOpenArtworkRect?.() ?? null;
    const geometry =
      mini && heroOpenRect
        ? computeArtworkFlightGeometry(mini.rect, heroOpenRect, {
            fromRadiusPx: mini.borderRadius,
            toRadiusPx: opts?.getArtworkRadius?.() ?? 16,
            direction: "enter",
          })
        : null;

    if (geometry) {
      const miniTitle = measurePlayerSharedTarget("data-player-title-target", target);
      const heroOpenTitleRect = opts?.getOpenTitleRect?.() ?? null;
      const title =
        miniTitle && heroOpenTitleRect
          ? computeTitleFlightGeometry(miniTitle.rect, heroOpenTitleRect, {
              fromFontPx: 13.5,
              toFontPx: 20,
              direction: "enter",
              miniTextColor: miniTitle.color,
            })
          : null;

      const miniControls = measurePlayerSharedTarget(
        "data-player-controls-target",
        target
      );
      const heroOpenControlsRect = opts?.getOpenControlsRect?.() ?? null;
      const controls =
        miniControls && heroOpenControlsRect
          ? computeControlsFlightGeometry(miniControls.rect, heroOpenControlsRect, {
              direction: "enter",
            })
          : null;

      const id = ++flightIdRef.current;
      setPlayerSharedTargetsHidden(target, true);
      setIsArtworkFlying(true);
      setArtworkFlight({
        id,
        direction: "enter",
        geometry,
        title,
        controls,
        titleText: title ? opts?.getTitleText?.() : undefined,
        showSkipInMini: opts?.getShowSkipInMini?.() ?? true,
      });
    } else {
      setPlayerSharedTargetsHidden(target, false);
      setIsArtworkFlying(false);
    }
  }, [presence.isVisible, target]);

  useEffect(() => {
    return () => {
      setPlayerDockTargetHidden(target, false);
      setPlayerSharedTargetsHidden(target, false);
    };
  }, [target]);

  useEffect(() => {
    if (!open || !presence.isVisible) {
      setIsSettled(false);
      return;
    }

    if (prefersReducedMotion()) {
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
    isArtworkFlying,
    artworkFlight,
    handleArtworkFlightComplete,
  };
}
