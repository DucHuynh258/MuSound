"use client";

import { Pause, Play, SkipForward } from "lucide-react";
import { useEffect, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import type { PlayableTrack } from "../lib/localLibrary";
import {
  type ArtworkFlightGeometry,
  type ButtonFlightGeometry,
  PLAYER_DOCK_ENTER_MS,
  PLAYER_DOCK_EXIT_MS,
  type PlayerDockTarget,
  type ShellFlightGeometry,
  type TitleFlightGeometry,
  resolveDockEasing,
} from "../lib/playerDockAnimation";
import { NowPlayingBackdrop } from "./NowPlayingBackdrop";
import { TrackArtwork } from "./TrackArtwork";

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

export interface ActiveArtworkFlight {
  id: number;
  direction: "enter" | "exit";
  target?: PlayerDockTarget;
  shell?: ShellFlightGeometry | null;
  geometry?: ArtworkFlightGeometry | null;
  title?: TitleFlightGeometry | null;
  playButton?: ButtonFlightGeometry | null;
  playButtonColor?: string;
  nextButton?: ButtonFlightGeometry | null;
  nextButtonColor?: string;
  titleText?: string;
  subdued?: boolean;
}

interface PlayerArtworkFlightProps {
  flight: ActiveArtworkFlight | null;
  track: PlayableTrack | null;
  isPlaying: boolean;
  onComplete: (flightId: number) => void;
}

interface ArtworkFlightSurfaceProps {
  flight: ActiveArtworkFlight;
  track: PlayableTrack | null;
  isPlaying: boolean;
  onComplete: (flightId: number) => void;
}

function ArtworkFlightSurface({
  flight,
  track,
  isPlaying,
  onComplete,
}: ArtworkFlightSurfaceProps) {
  const shellRef = useRef<HTMLDivElement | null>(null);
  const shellGlassRef = useRef<HTMLDivElement | null>(null);
  const artworkRef = useRef<HTMLDivElement | null>(null);
  const titleRef = useRef<HTMLDivElement | null>(null);
  const playRef = useRef<HTMLDivElement | null>(null);
  const playIconRef = useRef<HTMLSpanElement | null>(null);
  const nextRef = useRef<HTMLDivElement | null>(null);
  const nextIconRef = useRef<HTMLSpanElement | null>(null);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  useIsomorphicLayoutEffect(() => {
    const { shell, geometry, title, playButton, nextButton, direction, id } = flight;
    const duration =
      direction === "enter" ? PLAYER_DOCK_ENTER_MS : PLAYER_DOCK_EXIT_MS;
    const easing = resolveDockEasing(direction);

    let finished = false;
    let fallbackTimer: number | null = null;
    const animations: Animation[] = [];

    const completeOnce = () => {
      if (finished) {
        return;
      }
      finished = true;
      if (fallbackTimer !== null) {
        window.clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }
      onCompleteRef.current(id);
    };

    const isEnter = direction === "enter";
    const startAnimation = (
      el: HTMLElement | null,
      keyframes: Keyframe[],
      overrideDuration = duration,
      overrideEasing = easing
    ) => {
      if (!el || typeof el.animate !== "function") {
        return null;
      }
      const animation = el.animate(keyframes, {
        duration: overrideDuration,
        easing: overrideEasing,
        fill: "forwards",
      });
      animations.push(animation);
      return animation;
    };

    const shellAnimation = shell
      ? startAnimation(shellRef.current, [
          {
            left: `${shell.startLeft}px`,
            top: `${shell.startTop}px`,
            width: `${shell.startWidth}px`,
            height: `${shell.startHeight}px`,
            borderRadius: `${shell.startRadiusPx}px`,
            boxShadow: isEnter
              ? "0 14px 36px rgba(0, 0, 0, 0.42)"
              : "0 0 0 rgba(0, 0, 0, 0)",
          },
          {
            left: `${shell.endLeft}px`,
            top: `${shell.endTop}px`,
            width: `${shell.endWidth}px`,
            height: `${shell.endHeight}px`,
            borderRadius: `${shell.endRadiusPx}px`,
            boxShadow: isEnter
              ? "0 0 0 rgba(0, 0, 0, 0)"
              : "0 14px 36px rgba(0, 0, 0, 0.42)",
          },
        ])
      : null;

    if (shell && !isEnter) {
      startAnimation(
        shellRef.current,
        [{ opacity: 1 }, { opacity: 1, offset: 0.76 }, { opacity: 0 }],
        duration,
        "ease-out"
      );
    }

    if (shell && shellGlassRef.current) {
      if (isEnter) {
        startAnimation(
          shellGlassRef.current,
          [{ opacity: 0.78 }, { opacity: 0 }],
          200
        );
      } else {
        startAnimation(
          shellGlassRef.current,
          [{ opacity: 0 }, { opacity: 0.25, offset: 0.45 }, { opacity: 0.85 }],
          duration
        );
      }
    }

    const artworkAnimation = geometry
      ? startAnimation(artworkRef.current, [
          {
            transform: geometry.startTransform,
            borderRadius: `${geometry.startRadiusPx}px`,
            boxShadow: geometry.startShadow,
          },
          {
            transform: geometry.endTransform,
            borderRadius: `${geometry.endRadiusPx}px`,
            boxShadow: geometry.endShadow,
          },
        ])
      : null;

    if (geometry && !isEnter) {
      startAnimation(
        artworkRef.current,
        [{ opacity: 1 }, { opacity: 1, offset: 0.88 }, { opacity: 0 }],
        duration,
        "ease-out"
      );
    }

    const primaryAnimation = shellAnimation ?? artworkAnimation;

    if (title) {
      startAnimation(titleRef.current, [
        { transform: title.startTransform, color: title.startColor },
        { transform: title.endTransform, color: title.endColor },
      ]);
    }

    if (playButton) {
      const miniPlayColor = flight.playButtonColor || "#ffffff";
      startAnimation(playRef.current, [
        {
          transform: playButton.startTransform,
          backgroundColor: playButton.startBg,
          color: isEnter ? miniPlayColor : "#ffffff",
          opacity: playButton.startOpacity,
        },
        {
          transform: playButton.endTransform,
          backgroundColor: playButton.endBg,
          color: isEnter ? "#ffffff" : miniPlayColor,
          opacity: playButton.endOpacity,
        },
      ]);
      // Match mobile mini Play icon (19px) vs hero Play icon (32px * 44/64 = 22px).
      startAnimation(playIconRef.current, [
        { transform: isEnter ? "scale(0.8636)" : "scale(1)" },
        { transform: isEnter ? "scale(1)" : "scale(0.8636)" },
      ]);
    }

    if (nextButton) {
      const miniNextColor = flight.nextButtonColor || "#ffffff";
      startAnimation(nextRef.current, [
        {
          transform: nextButton.startTransform,
          color: isEnter ? miniNextColor : "#ffffff",
          opacity: nextButton.startOpacity,
        },
        {
          transform: nextButton.endTransform,
          color: isEnter ? "#ffffff" : miniNextColor,
          opacity: nextButton.endOpacity,
        },
      ]);
      // Match mobile mini Next icon (18px) vs hero Next icon (32px * 40/48 = 26.67px).
      startAnimation(nextIconRef.current, [
        { transform: isEnter ? "scale(0.675)" : "scale(1)" },
        { transform: isEnter ? "scale(1)" : "scale(0.675)" },
      ]);
    }

    if (!primaryAnimation) {
      completeOnce();
      return;
    }

    primaryAnimation.onfinish = () => {
      completeOnce();
    };

    // Guarantee cleanup and target reveal even if a backgrounded tab drops onfinish.
    fallbackTimer = window.setTimeout(() => {
      fallbackTimer = null;
      completeOnce();
    }, duration + 100);

    return () => {
      finished = true;
      if (fallbackTimer !== null) {
        window.clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }
      for (const animation of animations) {
        animation.onfinish = null;
        animation.cancel();
      }
    };
  }, [flight.id]);

  const { shell, geometry, title, playButton, nextButton, titleText, direction } =
    flight;
  const isEnter = direction === "enter";
  const isDesktop = flight.target === "desktop";
  const glassBg = isDesktop ? "var(--glass-bg)" : "var(--dock-glass-bg)";
  const glassBorder = isDesktop ? "var(--glass-border)" : "var(--dock-glass-border)";

  return (
    <>
      {shell ? (
        <div
          ref={shellRef}
          aria-hidden="true"
          className="pointer-events-none fixed z-[39] overflow-hidden"
          style={{
            left: `${shell.startLeft}px`,
            top: `${shell.startTop}px`,
            width: `${shell.startWidth}px`,
            height: `${shell.startHeight}px`,
            borderRadius: `${shell.startRadiusPx}px`,
            boxShadow: isEnter
              ? "0 14px 36px rgba(0, 0, 0, 0.42)"
              : "0 0 0 rgba(0, 0, 0, 0)",
            opacity: 1,
            backgroundColor: "#141416",
            contain: "layout paint style",
            willChange: "left, top, width, height, border-radius, opacity",
          }}
        >
          <NowPlayingBackdrop
            track={track}
            active={false}
            subdued={flight.subdued}
          />
          <div
            ref={shellGlassRef}
            className="pointer-events-none absolute inset-0 rounded-[inherit]"
            style={{
              background: glassBg,
              border: `1px solid ${glassBorder}`,
              boxShadow: "inset 0 1px 0 rgba(255, 255, 255, 0.24)",
              opacity: isEnter ? 0.78 : 0,
              willChange: "opacity",
            }}
          />
        </div>
      ) : null}

      {geometry ? (
        <div
          ref={artworkRef}
          aria-hidden="true"
          className="pointer-events-none fixed left-0 top-0 z-50 overflow-hidden"
          style={{
            width: `${geometry.baseSize}px`,
            height: `${geometry.baseSize}px`,
            transformOrigin: "center center",
            transform: geometry.startTransform,
            borderRadius: `${geometry.startRadiusPx}px`,
            boxShadow: geometry.startShadow,
            willChange: "transform, border-radius",
          }}
        >
          <TrackArtwork
            track={track}
            isPlaying={isPlaying}
            sizeClass="h-full w-full"
            iconSizeClass="h-16 w-16"
            roundedClass="rounded-[inherit]"
            quality="high"
            priority
          />
        </div>
      ) : null}

      {title && titleText ? (
        <div
          ref={titleRef}
          aria-hidden="true"
          className="pointer-events-none fixed left-0 top-0 z-50 truncate font-semibold leading-tight"
          style={{
            width: `${title.width}px`,
            height: `${title.height}px`,
            fontSize: `${title.fontSizePx}px`,
            transformOrigin: "left center",
            transform: title.startTransform,
            color: title.startColor,
            willChange: "transform, color",
          }}
        >
          {titleText}
        </div>
      ) : null}

      {playButton ? (
        <div
          ref={playRef}
          aria-hidden="true"
          className="pointer-events-none fixed left-0 top-0 z-50 flex items-center justify-center rounded-full"
          style={{
            width: `${playButton.width}px`,
            height: `${playButton.height}px`,
            transformOrigin: "center center",
            transform: playButton.startTransform,
            backgroundColor: playButton.startBg,
            color: isEnter ? flight.playButtonColor || "#ffffff" : "#ffffff",
            opacity: playButton.startOpacity,
            willChange: "transform, background-color, color",
          }}
        >
          <span
            ref={playIconRef}
            className="inline-flex items-center justify-center"
            style={{
              transform: isEnter ? "scale(0.8636)" : "scale(1)",
              willChange: "transform",
            }}
          >
            {isPlaying ? (
              <Pause className="h-8 w-8 fill-current" aria-hidden="true" />
            ) : (
              <Play
                className="h-8 w-8 translate-x-[1px] fill-current"
                aria-hidden="true"
              />
            )}
          </span>
        </div>
      ) : null}

      {nextButton ? (
        <div
          ref={nextRef}
          aria-hidden="true"
          className="pointer-events-none fixed left-0 top-0 z-50 flex items-center justify-center"
          style={{
            width: `${nextButton.width}px`,
            height: `${nextButton.height}px`,
            transformOrigin: "center center",
            transform: nextButton.startTransform,
            color: isEnter ? flight.nextButtonColor || "#ffffff" : "#ffffff",
            opacity: nextButton.startOpacity,
            willChange: "transform, color",
          }}
        >
          <span
            ref={nextIconRef}
            className="inline-flex items-center justify-center"
            style={{
              transform: isEnter ? "scale(0.675)" : "scale(1)",
              willChange: "transform",
            }}
          >
            <SkipForward className="h-8 w-8 fill-current" aria-hidden="true" />
          </span>
        </div>
      ) : null}
    </>
  );
}

export function PlayerArtworkFlight({
  flight,
  track,
  isPlaying,
  onComplete,
}: PlayerArtworkFlightProps) {
  if (!flight || typeof document === "undefined") {
    return null;
  }

  return createPortal(
    <ArtworkFlightSurface
      key={flight.id}
      flight={flight}
      track={track}
      isPlaying={isPlaying}
      onComplete={onComplete}
    />,
    document.body
  );
}
