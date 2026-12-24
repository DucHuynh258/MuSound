"use client";

import { Pause, Play, SkipForward } from "lucide-react";
import { useEffect, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import type { PlayableTrack } from "../lib/localLibrary";
import {
  type ArtworkFlightGeometry,
  type ControlsFlightGeometry,
  PLAYER_DOCK_ENTER_MS,
  PLAYER_DOCK_EXIT_MS,
  type TitleFlightGeometry,
  resolveDockEasing,
} from "../lib/playerDockAnimation";
import { TrackArtwork } from "./TrackArtwork";

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

export interface ActiveArtworkFlight {
  id: number;
  direction: "enter" | "exit";
  geometry: ArtworkFlightGeometry;
  title?: TitleFlightGeometry | null;
  controls?: ControlsFlightGeometry | null;
  titleText?: string;
  showSkipInMini?: boolean;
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
  const artworkRef = useRef<HTMLDivElement | null>(null);
  const titleRef = useRef<HTMLDivElement | null>(null);
  const controlsRef = useRef<HTMLDivElement | null>(null);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  useIsomorphicLayoutEffect(() => {
    const { geometry, title, controls, direction, id } = flight;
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

    const startAnimation = (el: HTMLElement | null, keyframes: Keyframe[]) => {
      if (!el || typeof el.animate !== "function") {
        return null;
      }
      const animation = el.animate(keyframes, {
        duration,
        easing,
        fill: "forwards",
      });
      animations.push(animation);
      return animation;
    };

    const primaryAnimation = startAnimation(artworkRef.current, [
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
    ]);

    if (title) {
      startAnimation(titleRef.current, [
        { transform: title.startTransform, color: title.startColor },
        { transform: title.endTransform, color: title.endColor },
      ]);
    }

    if (controls) {
      startAnimation(controlsRef.current, [
        { transform: controls.startTransform, opacity: controls.startOpacity },
        { transform: controls.endTransform, opacity: controls.endOpacity },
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

  const { geometry, title, controls, titleText, showSkipInMini } = flight;

  return (
    <>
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

      {controls ? (
        <div
          ref={controlsRef}
          aria-hidden="true"
          className="pointer-events-none fixed left-0 top-0 z-50 flex items-center justify-end text-[var(--label)]"
          style={{
            width: `${controls.width}px`,
            height: `${controls.height}px`,
            transformOrigin: "center center",
            transform: controls.startTransform,
            opacity: controls.startOpacity,
            willChange: "transform, opacity",
          }}
        >
          <span className="flex h-11 w-11 shrink-0 items-center justify-center">
            {isPlaying ? (
              <Pause className="h-[19px] w-[19px] fill-current" aria-hidden="true" />
            ) : (
              <Play
                className="h-[19px] w-[19px] translate-x-[0.5px] fill-current"
                aria-hidden="true"
              />
            )}
          </span>
          {showSkipInMini !== false ? (
            <span className="flex h-11 w-10 shrink-0 items-center justify-center">
              <SkipForward className="h-[18px] w-[18px] fill-current" aria-hidden="true" />
            </span>
          ) : null}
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
