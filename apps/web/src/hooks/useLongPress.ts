"use client";

import { useCallback, useEffect, useRef } from "react";
import type { MouseEvent, PointerEvent } from "react";

export const DEFAULT_LONG_PRESS_DELAY_MS = 450;
export const DEFAULT_LONG_PRESS_MOVE_THRESHOLD_PX = 10;

interface UseLongPressOptions {
  enabled?: boolean;
  delayMs?: number;
  moveThresholdPx?: number;
  onLongPress: () => void;
}

interface LongPressHandlers {
  onPointerDown?: (event: PointerEvent) => void;
  onPointerMove?: (event: PointerEvent) => void;
  onPointerUp?: () => void;
  onPointerCancel?: () => void;
  onPointerLeave?: () => void;
  onClickCapture?: (event: MouseEvent) => void;
  onContextMenu?: (event: MouseEvent) => void;
}

export function useLongPress({
  enabled = true,
  delayMs = DEFAULT_LONG_PRESS_DELAY_MS,
  moveThresholdPx = DEFAULT_LONG_PRESS_MOVE_THRESHOLD_PX,
  onLongPress,
}: UseLongPressOptions): LongPressHandlers {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startRef = useRef<{ x: number; y: number } | null>(null);
  const touchActiveRef = useRef(false);
  const longPressedRef = useRef(false);
  const onLongPressRef = useRef(onLongPress);

  useEffect(() => {
    onLongPressRef.current = onLongPress;
  }, [onLongPress]);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    startRef.current = null;
  }, []);

  useEffect(() => {
    return () => {
      clearTimer();
    };
  }, [clearTimer]);

  const handlePointerDown = useCallback(
    (event: PointerEvent) => {
      if (!enabled || event.pointerType !== "touch") {
        return;
      }
      clearTimer();
      touchActiveRef.current = true;
      longPressedRef.current = false;
      startRef.current = { x: event.clientX, y: event.clientY };

      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        startRef.current = null;
        longPressedRef.current = true;
        try {
          navigator.vibrate?.(10);
        } catch {
          // Ignore unsupported vibrate errors
        }
        onLongPressRef.current();
      }, delayMs);
    },
    [enabled, delayMs, clearTimer]
  );

  const handlePointerMove = useCallback(
    (event: PointerEvent) => {
      const start = startRef.current;
      if (timerRef.current === null || !start) {
        return;
      }
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > moveThresholdPx) {
        clearTimer();
      }
    },
    [moveThresholdPx, clearTimer]
  );

  const handlePointerEnd = useCallback(() => {
    touchActiveRef.current = false;
    clearTimer();
  }, [clearTimer]);

  const handleClickCapture = useCallback((event: MouseEvent) => {
    if (!longPressedRef.current) {
      return;
    }
    longPressedRef.current = false;
    event.preventDefault();
    event.stopPropagation();
  }, []);

  const handleContextMenu = useCallback(
    (event: MouseEvent) => {
      if (!enabled) {
        return;
      }
      if (longPressedRef.current || touchActiveRef.current) {
        event.preventDefault();
      }
    },
    [enabled]
  );

  if (!enabled) {
    return {};
  }

  return {
    onPointerDown: handlePointerDown,
    onPointerMove: handlePointerMove,
    onPointerUp: handlePointerEnd,
    onPointerCancel: handlePointerEnd,
    onPointerLeave: handlePointerEnd,
    onClickCapture: handleClickCapture,
    onContextMenu: handleContextMenu,
  };
}
