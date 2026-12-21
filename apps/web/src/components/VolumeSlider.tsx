"use client";

import {
  type KeyboardEvent,
  type PointerEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  type EdgeStretch,
  clamp01,
  computeEdgeStretch,
  getRawRatioFromClientX,
} from "../lib/slider";

export interface VolumeSliderProps {
  value: number;
  onChange: (value: number) => void;
  theme?: "adaptive" | "immersive";
  size?: "compact" | "comfortable";
  disabled?: boolean;
  className?: string;
}

const VOLUME_STEP = 0.05;
const REST_STRETCH: EdgeStretch = { scaleX: 1, origin: "center center" };

function roundStep(value: number): number {
  return Math.round(clamp01(value) * 100) / 100;
}

export function VolumeSlider({
  value,
  onChange,
  theme = "adaptive",
  size = "compact",
  disabled = false,
  className = "",
}: VolumeSliderProps) {
  const sliderRef = useRef<HTMLDivElement | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const valueRef = useRef(clamp01(value));
  const onChangeRef = useRef(onChange);
  const disabledRef = useRef(disabled);

  const [isHovered, setIsHovered] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  const [stretch, setStretch] = useState<EdgeStretch>(REST_STRETCH);

  const clampedValue = clamp01(value);
  const percent = Math.round(clampedValue * 100);
  const isActive = !disabled && (isHovered || isDragging || isFocused);

  valueRef.current = clampedValue;
  onChangeRef.current = onChange;
  disabledRef.current = disabled;

  // Use a native non-passive listener so preventDefault reliably blocks page scroll
  useEffect(() => {
    const element = sliderRef.current;
    if (!element) {
      return;
    }

    const handleWheel = (event: WheelEvent) => {
      if (disabledRef.current) {
        return;
      }
      if (event.deltaY === 0 && event.deltaX === 0) {
        return;
      }
      event.preventDefault();
      const delta = event.deltaY !== 0 ? event.deltaY : event.deltaX;
      const step = delta < 0 ? VOLUME_STEP : -VOLUME_STEP;
      onChangeRef.current(roundStep(valueRef.current + step));
    };

    element.addEventListener("wheel", handleWheel, { passive: false });
    return () => {
      element.removeEventListener("wheel", handleWheel);
    };
  }, []);

  const palette =
    theme === "immersive"
      ? {
          track: "rgba(255, 255, 255, 0.22)",
          trackActive: "rgba(255, 255, 255, 0.3)",
          fill: "rgba(255, 255, 255, 0.94)",
          focusOutlineClass: "focus-visible:outline-white/85",
        }
      : {
          track: "rgba(120, 120, 128, 0.22)",
          trackActive: "rgba(120, 120, 128, 0.32)",
          fill: "var(--accent-fill)",
          focusOutlineClass: "focus-visible:outline-[var(--accent)]",
        };

  const handlePointerEnter = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse") {
      setIsHovered(true);
    }
  };

  const handlePointerLeave = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse") {
      setIsHovered(false);
    }
  };

  const applyPointerPosition = (element: HTMLDivElement, clientX: number) => {
    const rawRatio = getRawRatioFromClientX(element, clientX);
    const nextStretch = computeEdgeStretch(rawRatio);
    setStretch((prev) => {
      if (nextStretch.scaleX === 1) {
        return prev.scaleX === 1 ? prev : { scaleX: 1, origin: prev.origin };
      }
      return nextStretch;
    });
    onChange(clamp01(rawRatio));
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (disabled) {
      return;
    }
    if (event.pointerType === "mouse" && event.button !== 0) {
      return;
    }
    activePointerIdRef.current = event.pointerId;
    setIsDragging(true);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Ignore environments where pointer capture is unavailable
    }
    applyPointerPosition(event.currentTarget, event.clientX);
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (disabled || !isDragging || activePointerIdRef.current !== event.pointerId) {
      return;
    }
    applyPointerPosition(event.currentTarget, event.clientX);
  };

  const finishPointerDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (activePointerIdRef.current !== event.pointerId) {
      return;
    }
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Ignore environments where pointer capture is unavailable
    }
    activePointerIdRef.current = null;
    setIsDragging(false);
    setStretch((prev) => (prev.scaleX === 1 ? prev : { scaleX: 1, origin: prev.origin }));
    if (event.pointerType !== "mouse") {
      setIsHovered(false);
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (disabled) {
      return;
    }
    switch (event.key) {
      case "ArrowRight":
      case "ArrowUp":
        event.preventDefault();
        onChange(roundStep(clampedValue + VOLUME_STEP));
        break;
      case "ArrowLeft":
      case "ArrowDown":
        event.preventDefault();
        onChange(roundStep(clampedValue - VOLUME_STEP));
        break;
      case "Home":
        event.preventDefault();
        onChange(0);
        break;
      case "End":
        event.preventDefault();
        onChange(1);
        break;
      default:
        break;
    }
  };

  const hitHeightClass = size === "comfortable" ? "h-11" : "h-7";
  const restingScaleY = 0.625;
  const activeScaleY = size === "comfortable" ? 1.375 : 1.125;
  const currentScaleY = isActive ? activeScaleY : restingScaleY;

  return (
    <div
      ref={sliderRef}
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label="Âm lượng"
      aria-disabled={disabled || undefined}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      aria-valuetext={`${percent}%`}
      onPointerEnter={handlePointerEnter}
      onPointerLeave={handlePointerLeave}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishPointerDrag}
      onPointerCancel={finishPointerDrag}
      onKeyDown={handleKeyDown}
      onFocus={(event) => {
        if (event.currentTarget.matches(":focus-visible")) {
          setIsFocused(true);
        }
      }}
      onBlur={() => setIsFocused(false)}
      className={`relative select-none touch-none rounded-md outline-none focus-visible:outline-2 focus-visible:outline-offset-2 ${hitHeightClass} ${palette.focusOutlineClass} ${
        disabled ? "cursor-not-allowed opacity-40" : "cursor-pointer"
      } ${className}`}
    >
      {/* Apple Music Expanding Pill (GPU-only scaleY/scaleX, zero layout thrash) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-1/2 h-2 -translate-y-1/2 overflow-hidden rounded-full will-change-transform motion-reduce:transition-none"
        style={{
          backgroundColor: isActive ? palette.trackActive : palette.track,
          transformOrigin: stretch.origin,
          transform: `scaleX(${stretch.scaleX}) scaleY(${currentScaleY})`,
          transition: isDragging
            ? "background-color 140ms ease-out"
            : "transform 220ms cubic-bezier(0.22, 1.08, 0.36, 1), background-color 140ms ease-out",
        }}
      >
        <div
          className="h-full w-full origin-left rounded-full will-change-transform motion-reduce:transition-none"
          style={{
            backgroundColor: palette.fill,
            transform: `scaleX(${clampedValue})`,
            transition: isDragging
              ? "none"
              : "transform 150ms cubic-bezier(0.25, 1, 0.5, 1)",
          }}
        />
      </div>
    </div>
  );
}
