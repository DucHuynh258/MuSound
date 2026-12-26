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
  computeButtonFlightGeometry,
  computeShellFlightGeometry,
  computeTitleFlightGeometry,
  measurePlayerArtworkTarget,
  measurePlayerDockTarget,
  measurePlayerDockTargetRect,
  measurePlayerSharedTarget,
  setPlayerArtworkTargetHidden,
  setPlayerDockTargetHidden,
  setPlayerSharedTargetsHidden,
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
  getOpenPlayRect?: () => RectLike | null;
  getLivePlayRect?: () => RectLike | null;
  getPlayAccentColor?: () => string;
  getOpenNextRect?: () => RectLike | null;
  getLiveNextRect?: () => RectLike | null;
  getShowSkipInMini?: () => boolean;
  getSubdued?: () => boolean;
  getLiveShellRect?: () => { rect: RectLike; borderRadius: number } | null;
}

interface PlayerDockTransitionState {
  shouldRender: boolean;
  isVisible: boolean;
  isSettled: boolean;
  motionPhase: "enter" | "exit";
  dockStyle: CSSProperties;
  isArtworkFlying: boolean;
  isShellFlightActive: boolean;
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
  const [exitShellActive, setExitShellActive] = useState(false);
  const [artworkFlight, setArtworkFlight] = useState<ActiveArtworkFlight | null>(null);

  const optionsRef = useRef(options);
  optionsRef.current = options;

  const metricsRef = useRef<PlayerDockMetrics | null>(null);
  const flightIdRef = useRef(0);
  const pendingEnterFlightRef = useRef(false);
  const prevOpenRef = useRef(open);
  const pulseTimerRef = useRef<number | null>(null);
  const sharedRevealTimerRef = useRef<number | null>(null);

  const handleArtworkFlightComplete = useCallback(
    (flightId: number) => {
      if (flightId !== flightIdRef.current) {
        return;
      }
      if (pulseTimerRef.current !== null) {
        window.clearTimeout(pulseTimerRef.current);
        pulseTimerRef.current = null;
      }
      if (sharedRevealTimerRef.current !== null) {
        window.clearTimeout(sharedRevealTimerRef.current);
        sharedRevealTimerRef.current = null;
      }
      if (!prevOpenRef.current) {
        setPlayerDockTargetHidden(target, false);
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
    if (sharedRevealTimerRef.current !== null) {
      window.clearTimeout(sharedRevealTimerRef.current);
      sharedRevealTimerRef.current = null;
    }

    if (open) {
      const nextMetrics = measurePlayerDockTarget(target);
      metricsRef.current = nextMetrics;
      setMetrics(nextMetrics);
      flightIdRef.current += 1;
      setExitShellActive(false);
      setArtworkFlight(null);
      // Keep the real bar visible during the initial 2-rAF closed mount frames
      // so there is zero blank gap before expansion begins.
      setPlayerDockTargetHidden(target, false);
      setPlayerSharedTargetsHidden(target, false);

      if (!prefersReducedMotion()) {
        pendingEnterFlightRef.current = true;
        setIsArtworkFlying(Boolean(optionsRef.current?.getOpenArtworkRect));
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
        setExitShellActive(false);
        setArtworkFlight(null);
        setPlayerDockTargetHidden(target, false);
        setPlayerSharedTargetsHidden(target, false);
        setIsArtworkFlying(false);
      } else {
        setPlayerDockTargetHidden(target, true);
        const opts = optionsRef.current;
        const dockTarget = measurePlayerDockTargetRect(target);
        const liveShell = opts?.getLiveShellRect?.() ?? null;
        const shell = dockTarget
          ? computeShellFlightGeometry(
              dockTarget.rect,
              { width: window.innerWidth, height: window.innerHeight },
              {
                dockRadiusPx: dockTarget.borderRadius,
                direction: "exit",
                fromRect: liveShell?.rect ?? null,
                fromRadiusPx: liveShell?.borderRadius,
              }
            )
          : null;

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

        if (shell || geometry) {
          const heroTitleRect = opts?.getLiveTitleRect?.() ?? null;
          const miniTitle = measurePlayerSharedTarget("data-player-title-target", target);
          const title =
            geometry && heroTitleRect && miniTitle
              ? computeTitleFlightGeometry(heroTitleRect, miniTitle.rect, {
                  fromFontPx: 20,
                  toFontPx: 13.5,
                  direction: "exit",
                  miniTextColor: miniTitle.color,
                })
              : null;

          const showSkipInMini = opts?.getShowSkipInMini?.() ?? true;

          const heroPlayRect = opts?.getLivePlayRect?.() ?? null;
          const miniPlay = measurePlayerSharedTarget("data-player-play-target", target);
          const playButton =
            geometry && heroPlayRect && miniPlay
              ? computeButtonFlightGeometry(heroPlayRect, miniPlay.rect, {
                  direction: "exit",
                  accentBg: opts?.getPlayAccentColor?.() ?? "rgb(214, 26, 64)",
                })
              : null;

          const heroNextRect = showSkipInMini ? opts?.getLiveNextRect?.() ?? null : null;
          const miniNext = showSkipInMini
            ? measurePlayerSharedTarget("data-player-next-target", target)
            : null;
          const nextButton =
            geometry && heroNextRect && miniNext
              ? computeButtonFlightGeometry(heroNextRect, miniNext.rect, {
                  direction: "exit",
                })
              : null;

          const id = ++flightIdRef.current;
          setExitShellActive(Boolean(shell));
          setPlayerSharedTargetsHidden(target, Boolean(geometry), {
            artwork: Boolean(geometry),
            title: Boolean(title),
            play: Boolean(playButton),
            next: Boolean(nextButton),
          });
          setIsArtworkFlying(Boolean(geometry));
          setArtworkFlight({
            id,
            direction: "exit",
            target,
            shell,
            geometry,
            title,
            playButton,
            playButtonColor: miniPlay?.color,
            nextButton,
            nextButtonColor: miniNext?.color,
            titleText: title ? opts?.getTitleText?.() : undefined,
            subdued: opts?.getSubdued?.() ?? false,
          });
        } else {
          flightIdRef.current += 1;
          setExitShellActive(false);
          setArtworkFlight(null);
          setPlayerSharedTargetsHidden(target, false);
          setIsArtworkFlying(false);
        }

        // Reveal the real dock bar at full opacity while the flying shell is still
        // 100% opaque and covering it (before shell fade-out starts at 76% ≈ 289ms).
        // Avoid running a WAAPI opacity/scale pulse on the glass dock bar, which
        // causes a backdrop-filter compositor flash when the pulse ends after exit.
        pulseTimerRef.current = window.setTimeout(() => {
          pulseTimerRef.current = null;
          setPlayerDockTargetHidden(target, false);
        }, Math.min(PLAYER_DOCK_PULSE_DELAY_MS, 240));

        // Reveal only the opaque dock artwork just before the flying artwork
        // cross-dissolves out (88% ≈ 334ms). Keep transparent-bg title/play/next
        // hidden until onfinish so they never double-expose with the flying icons.
        sharedRevealTimerRef.current = window.setTimeout(() => {
          sharedRevealTimerRef.current = null;
          setPlayerArtworkTargetHidden(target, false);
        }, Math.round(PLAYER_DOCK_EXIT_MS * 0.86));
      }
    }

    prevOpenRef.current = open;

    return () => {
      if (pulseTimerRef.current !== null) {
        window.clearTimeout(pulseTimerRef.current);
        pulseTimerRef.current = null;
      }
      if (sharedRevealTimerRef.current !== null) {
        window.clearTimeout(sharedRevealTimerRef.current);
        sharedRevealTimerRef.current = null;
      }
    };
  }, [open, target]);

  useIsomorphicLayoutEffect(() => {
    if (!presence.isVisible || !open) {
      return;
    }

    if (!pendingEnterFlightRef.current) {
      setPlayerDockTargetHidden(target, true);
      return;
    }

    pendingEnterFlightRef.current = false;

    const opts = optionsRef.current;
    const dockTarget = measurePlayerDockTargetRect(target);
    const shell = dockTarget
      ? computeShellFlightGeometry(
          dockTarget.rect,
          { width: window.innerWidth, height: window.innerHeight },
          { dockRadiusPx: dockTarget.borderRadius, direction: "enter" }
        )
      : null;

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

    if (shell || geometry) {
      const miniTitle = measurePlayerSharedTarget("data-player-title-target", target);
      const heroOpenTitleRect = opts?.getOpenTitleRect?.() ?? null;
      const title =
        geometry && miniTitle && heroOpenTitleRect
          ? computeTitleFlightGeometry(miniTitle.rect, heroOpenTitleRect, {
              fromFontPx: 13.5,
              toFontPx: 20,
              direction: "enter",
              miniTextColor: miniTitle.color,
            })
          : null;

      const showSkipInMini = opts?.getShowSkipInMini?.() ?? true;

      const miniPlay = measurePlayerSharedTarget("data-player-play-target", target);
      const heroOpenPlayRect = opts?.getOpenPlayRect?.() ?? null;
      const playButton =
        geometry && miniPlay && heroOpenPlayRect
          ? computeButtonFlightGeometry(miniPlay.rect, heroOpenPlayRect, {
              direction: "enter",
              accentBg: opts?.getPlayAccentColor?.() ?? "rgb(214, 26, 64)",
            })
          : null;

      const miniNext = showSkipInMini
        ? measurePlayerSharedTarget("data-player-next-target", target)
        : null;
      const heroOpenNextRect = showSkipInMini ? opts?.getOpenNextRect?.() ?? null : null;
      const nextButton =
        geometry && miniNext && heroOpenNextRect
          ? computeButtonFlightGeometry(miniNext.rect, heroOpenNextRect, {
              direction: "enter",
            })
          : null;

      setPlayerDockTargetHidden(target, true);
      const id = ++flightIdRef.current;
      setPlayerSharedTargetsHidden(target, Boolean(geometry), {
        artwork: Boolean(geometry),
        title: Boolean(title),
        play: Boolean(playButton),
        next: Boolean(nextButton),
      });
      setIsArtworkFlying(Boolean(geometry));
      setArtworkFlight({
        id,
        direction: "enter",
        target,
        shell,
        geometry,
        title,
        playButton,
        playButtonColor: miniPlay?.color,
        nextButton,
        nextButtonColor: miniNext?.color,
        titleText: title ? opts?.getTitleText?.() : undefined,
        subdued: opts?.getSubdued?.() ?? false,
      });
    } else {
      setPlayerDockTargetHidden(target, true);
      setPlayerSharedTargetsHidden(target, false);
      setIsArtworkFlying(false);
    }
  }, [presence.isVisible, open, target]);

  useEffect(() => {
    if (!presence.shouldRender) {
      setExitShellActive(false);
    }
  }, [presence.shouldRender]);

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
    motionPhase: open ? "enter" : "exit",
    dockStyle,
    isArtworkFlying,
    isShellFlightActive:
      (artworkFlight?.direction === "enter" && Boolean(artworkFlight.shell)) ||
      (!open && exitShellActive),
    artworkFlight,
    handleArtworkFlightComplete,
  };
}
