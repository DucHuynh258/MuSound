"use client";

import {
  type KeyboardEvent,
  type PointerEvent,
  useEffect,
  useRef,
  useState,
} from "react";

export interface VolumeSliderProps {
  value: number;
  onChange: (value: number) => void;
  theme?: "adaptive" | "immersive";
  size?: "compact" | "comfortable";
  disabled?: boolean;
  className?: string;
}

const VOLUME_STEP = 0.05;

function clampVolume(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.round(Math.min(1, Math.max(0, value)) * 100) / 100;
}

function getRatioFromClientX(element: HTMLElement, clientX: number): number {
  const rect = element.getBoundingClientRect();
  if (rect.width <= 0) {
    return 0;
  }
  return clampVolume((clientX - rect.left) / rect.width);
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
  const valueRef = useRef(clampVolume(value));
  const onChangeRef = useRef(onChange);
  const disabledRef = useRef(disabled);

  const [isHovered, setIsHovered] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [isFocused, setIsFocused] = useState(false);

  const clampedValue = clampVolume(value);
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
      onChangeRef.current(clampVolume(valueRef.current + step));
    };

    element.addEventListener("wheel", handleWheel, { passive: false });
    return () => {
      element.removeEventListener("wheel", handleWheel);
    };
  }, []);

  const palette =
    theme === "immersive"
      ? {
          track: "rgba(255, 255, 255, 0.24)",
          fill: "rgba(255, 255, 255, 0.94)",
          thumb: "#ffffff",
          thumbShadow: "0 1px 4px rgba(0, 0, 0, 0.36)",
          focusOutlineClass: "focus-visible:outline-white/85",
        }
      : {
          track: "rgba(120, 120, 128, 0.24)",
          fill: "var(--accent-fill)",
          thumb: "#ffffff",
          thumbShadow: "0 1px 4px rgba(0, 0, 0, 0.28), 0 0 0 1px rgba(0, 0, 0, 0.08)",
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
    onChange(getRatioFromClientX(event.currentTarget, event.clientX));
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (disabled || !isDragging || activePointerIdRef.current !== event.pointerId) {
      return;
    }
    onChange(getRatioFromClientX(event.currentTarget, event.clientX));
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
        onChange(clampVolume(clampedValue + VOLUME_STEP));
        break;
      case "ArrowLeft":
      case "ArrowDown":
        event.preventDefault();
        onChange(clampVolume(clampedValue - VOLUME_STEP));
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
      {/* Frameless pill track (4px resting -> 6px active, zero CLS) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 overflow-hidden rounded-full"
        style={{
          height: isActive ? "6px" : "4px",
          backgroundColor: palette.track,
          transition: "height var(--duration-fast) var(--ease-apple)",
        }}
      >
        <div
          className="h-full rounded-full"
          style={{
            width: `${clampedValue * 100}%`,
            backgroundColor: palette.fill,
          }}
        />
      </div>

      {/* Subtle circular thumb visible on hover / drag / focus-visible */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 h-3 w-3 rounded-full"
        style={{
          left: `${clampedValue * 100}%`,
          backgroundColor: palette.thumb,
          boxShadow: palette.thumbShadow,
          opacity: isActive ? 1 : 0,
          transform: `translate(-50%, -50%) scale(${isActive ? 1 : 0.4})`,
          transition:
            "opacity var(--duration-fast) var(--ease-apple), transform var(--duration-fast) var(--ease-apple)",
        }}
      />
    </div>
  );
}
