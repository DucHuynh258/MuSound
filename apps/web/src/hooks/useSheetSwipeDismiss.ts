"use client";

import { type RefObject, useEffect, useLayoutEffect, useRef } from "react";
import {
  SHEET_SNAP_BACK_MS,
  type SwipeSample,
  classifySwipeLock,
  computeSheetSwipeFrame,
  computeSwipeVelocityY,
  shouldDismissSheetSwipe,
} from "../lib/sheetSwipeDismiss";

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

interface UseSheetSwipeDismissOptions {
  sheetRef: RefObject<HTMLElement | null>;
  enabled: boolean;
  isVisible: boolean;
  onDismiss: () => void;
}

interface GestureState {
  source: "touch" | "mouse";
  pointerId: number | null;
  touchId: number | null;
  startX: number;
  startY: number;
  originY: number;
  initialOffsetY: number;
  locked: boolean;
  cancelled: boolean;
  latestOffsetY: number;
  samples: SwipeSample[];
}

const NON_DRAG_SELECTOR =
  '[role="slider"], input, textarea, select, [contenteditable="true"], [role="menu"], [role="menuitem"], [data-no-sheet-drag]';

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function canStartSheetDrag(
  target: EventTarget | null,
  source: "touch" | "mouse",
  sheet: HTMLElement
): target is Element {
  if (!(target instanceof Element) || !sheet.contains(target)) {
    return false;
  }
  // If an inline action popover is open, let interaction close the menu rather than dismissing the sheet.
  if (sheet.querySelector('[role="menu"]') !== null) {
    return false;
  }
  if (target.closest(NON_DRAG_SELECTOR) !== null) {
    return false;
  }
  if (source === "mouse" && target.closest('[draggable="true"]') !== null) {
    return false;
  }
  return true;
}

function findBlockingScrolledAncestor(
  target: Element,
  sheet: HTMLElement
): boolean {
  let current: Element | null = target;
  while (current && current !== sheet) {
    if (current instanceof HTMLElement) {
      const { overflowY } = window.getComputedStyle(current);
      const isScrollable =
        overflowY === "auto" || overflowY === "scroll" || overflowY === "overlay";
      if (isScrollable && current.scrollHeight > current.clientHeight + 1 && current.scrollTop > 1) {
        return true;
      }
    }
    current = current.parentElement;
  }
  return false;
}

function readCurrentTranslateY(sheet: HTMLElement): number {
  if (typeof DOMMatrix === "undefined") {
    return 0;
  }
  const { transform } = window.getComputedStyle(sheet);
  if (!transform || transform === "none") {
    return 0;
  }
  try {
    return Math.max(0, new DOMMatrix(transform).m42);
  } catch {
    return 0;
  }
}

function clearInlineSheetStyles(sheet: HTMLElement): void {
  sheet.style.transition = "";
  sheet.style.transform = "";
  sheet.style.clipPath = "";
}

/**
 * Adds Apple Music-style interactive downward swipe-to-dismiss to a full-screen
 * mobile player sheet while preserving slider drags, menus, and list scrolling.
 */
export function useSheetSwipeDismiss({
  sheetRef,
  enabled,
  isVisible,
  onDismiss,
}: UseSheetSwipeDismissOptions): void {
  const onDismissRef = useRef(onDismiss);
  const isVisibleRef = useRef(isVisible);
  const dismissingRef = useRef(false);
  const snapTimerRef = useRef<number | null>(null);
  const dismissFallbackTimerRef = useRef<number | null>(null);
  const clickCleanupRef = useRef<(() => void) | null>(null);
  const gestureRef = useRef<GestureState | null>(null);

  onDismissRef.current = onDismiss;
  isVisibleRef.current = isVisible;

  // Clear dragged inline styles synchronously once `data-state="closed"` commits so
  // `.apple-transition-dock` morphs directly from the finger's release position.
  useIsomorphicLayoutEffect(() => {
    const sheet = sheetRef.current;
    if (!sheet) {
      return;
    }
    if (!isVisible && dismissingRef.current) {
      dismissingRef.current = false;
      if (dismissFallbackTimerRef.current !== null) {
        window.clearTimeout(dismissFallbackTimerRef.current);
        dismissFallbackTimerRef.current = null;
      }
      clearInlineSheetStyles(sheet);
    }
  }, [isVisible, sheetRef]);

  useEffect(() => {
    const sheet = sheetRef.current;
    if (!sheet || !enabled || !isVisible) {
      gestureRef.current = null;
      if (snapTimerRef.current !== null) {
        window.clearTimeout(snapTimerRef.current);
        snapTimerRef.current = null;
      }
      if (sheet && !dismissingRef.current) {
        clearInlineSheetStyles(sheet);
      }
      return;
    }

    const cancelSnapTimer = () => {
      if (snapTimerRef.current !== null) {
        window.clearTimeout(snapTimerRef.current);
        snapTimerRef.current = null;
      }
    };

    const suppressNextClick = () => {
      clickCleanupRef.current?.();
      let timerId: number | null = null;
      const handleClickCapture = (event: MouseEvent) => {
        event.preventDefault();
        event.stopPropagation();
        cleanup();
      };
      const cleanup = () => {
        sheet.removeEventListener("click", handleClickCapture, true);
        if (timerId !== null) {
          window.clearTimeout(timerId);
          timerId = null;
        }
        if (clickCleanupRef.current === cleanup) {
          clickCleanupRef.current = null;
        }
      };
      clickCleanupRef.current = cleanup;
      sheet.addEventListener("click", handleClickCapture, true);
      timerId = window.setTimeout(cleanup, 120);
    };

    const applyFrame = (offsetY: number) => {
      const frame = computeSheetSwipeFrame(
        offsetY,
        window.innerHeight,
        prefersReducedMotion()
      );
      sheet.style.transition = "none";
      sheet.style.transform = frame.transform;
      sheet.style.clipPath = frame.clipPath;
    };

    const snapBack = () => {
      cancelSnapTimer();
      if (prefersReducedMotion()) {
        clearInlineSheetStyles(sheet);
        return;
      }
      sheet.style.transition =
        `transform ${SHEET_SNAP_BACK_MS}ms var(--ease-fluid-enter), ` +
        `clip-path ${SHEET_SNAP_BACK_MS}ms var(--ease-fluid-enter)`;
      sheet.style.transform = "translate3d(0px, 0px, 0) scale(1)";
      sheet.style.clipPath = "inset(0px 0px 0px 0px round 0px)";

      snapTimerRef.current = window.setTimeout(() => {
        snapTimerRef.current = null;
        if (!gestureRef.current && !dismissingRef.current) {
          clearInlineSheetStyles(sheet);
        }
      }, SHEET_SNAP_BACK_MS + 30);
    };

    const triggerDismiss = () => {
      cancelSnapTimer();
      if (dismissFallbackTimerRef.current !== null) {
        window.clearTimeout(dismissFallbackTimerRef.current);
      }

      dismissingRef.current = true;
      sheet.style.transition = "";
      if (!prefersReducedMotion()) {
        // Flush layout so the browser registers the restored dock transition at the current dragged transform.
        void sheet.offsetHeight;
      }

      onDismissRef.current();

      dismissFallbackTimerRef.current = window.setTimeout(() => {
        dismissFallbackTimerRef.current = null;
        if (dismissingRef.current && isVisibleRef.current) {
          dismissingRef.current = false;
          snapBack();
        }
      }, 120);
    };

    const startGesture = (
      source: "touch" | "mouse",
      target: EventTarget | null,
      clientX: number,
      clientY: number,
      ids: { pointerId: number | null; touchId: number | null }
    ) => {
      if (dismissingRef.current) {
        return;
      }
      if (!canStartSheetDrag(target, source, sheet)) {
        return;
      }
      if (findBlockingScrolledAncestor(target, sheet)) {
        return;
      }

      cancelSnapTimer();
      const currentTranslateY = readCurrentTranslateY(sheet);
      const now = performance.now();

      gestureRef.current = {
        source,
        pointerId: ids.pointerId,
        touchId: ids.touchId,
        startX: clientX,
        startY: clientY,
        originY: clientY,
        initialOffsetY: currentTranslateY,
        locked: currentTranslateY > 0,
        cancelled: false,
        latestOffsetY: currentTranslateY,
        samples: [{ y: clientY, t: now }],
      };

      if (currentTranslateY > 0) {
        applyFrame(currentTranslateY);
      }
    };

    const updateGesture = (
      clientX: number,
      clientY: number,
      preventDefaultIfLocked?: () => void
    ) => {
      const gesture = gestureRef.current;
      if (!gesture || gesture.cancelled) {
        return;
      }

      if (!gesture.locked) {
        const dx = clientX - gesture.startX;
        const dy = clientY - gesture.startY;
        const decision = classifySwipeLock(dx, dy);

        if (decision === "pending") {
          return;
        }
        if (decision === "cancel") {
          gesture.cancelled = true;
          return;
        }

        gesture.locked = true;
        gesture.originY = clientY;
        gesture.samples = [{ y: clientY, t: performance.now() }];
      }

      preventDefaultIfLocked?.();

      const now = performance.now();
      const offsetY = Math.max(0, gesture.initialOffsetY + (clientY - gesture.originY));
      gesture.latestOffsetY = offsetY;
      gesture.samples.push({ y: clientY, t: now });
      if (gesture.samples.length > 8) {
        gesture.samples.shift();
      }

      applyFrame(offsetY);
    };

    const finishGesture = (shouldEvaluateDismiss: boolean) => {
      const gesture = gestureRef.current;
      gestureRef.current = null;
      if (!gesture || !gesture.locked) {
        return;
      }

      suppressNextClick();

      if (!shouldEvaluateDismiss) {
        snapBack();
        return;
      }

      const velocityY = computeSwipeVelocityY(gesture.samples, performance.now());
      if (
        shouldDismissSheetSwipe(
          gesture.latestOffsetY,
          velocityY,
          window.innerHeight
        )
      ) {
        triggerDismiss();
      } else {
        snapBack();
      }
    };

    const findMatchingTouch = (
      list: TouchList,
      touchId: number | null
    ): Touch | null => {
      if (touchId === null) {
        return null;
      }
      for (let i = 0; i < list.length; i += 1) {
        const touch = list.item(i);
        if (touch && touch.identifier === touchId) {
          return touch;
        }
      }
      return null;
    };

    const handleTouchStart = (event: TouchEvent) => {
      if (event.touches.length !== 1) {
        if (gestureRef.current?.source === "touch") {
          finishGesture(false);
        }
        return;
      }
      const touch = event.touches.item(0);
      if (!touch) {
        return;
      }
      startGesture("touch", event.target, touch.clientX, touch.clientY, {
        pointerId: null,
        touchId: touch.identifier,
      });
    };

    const handleTouchMove = (event: TouchEvent) => {
      const gesture = gestureRef.current;
      if (!gesture || gesture.source !== "touch") {
        return;
      }
      const touch = findMatchingTouch(event.touches, gesture.touchId);
      if (!touch) {
        return;
      }
      updateGesture(touch.clientX, touch.clientY, () => {
        if (event.cancelable) {
          event.preventDefault();
        }
      });
    };

    const handleTouchEnd = (event: TouchEvent) => {
      const gesture = gestureRef.current;
      if (!gesture || gesture.source !== "touch") {
        return;
      }
      if (!findMatchingTouch(event.changedTouches, gesture.touchId)) {
        return;
      }
      finishGesture(true);
    };

    const handleTouchCancel = (event: TouchEvent) => {
      const gesture = gestureRef.current;
      if (!gesture || gesture.source !== "touch") {
        return;
      }
      if (!findMatchingTouch(event.changedTouches, gesture.touchId)) {
        return;
      }
      finishGesture(false);
    };

    const handlePointerDown = (event: PointerEvent) => {
      if (event.pointerType !== "mouse" || event.button !== 0) {
        return;
      }
      startGesture("mouse", event.target, event.clientX, event.clientY, {
        pointerId: event.pointerId,
        touchId: null,
      });
    };

    const handlePointerMove = (event: PointerEvent) => {
      const gesture = gestureRef.current;
      if (
        !gesture ||
        gesture.source !== "mouse" ||
        gesture.pointerId !== event.pointerId
      ) {
        return;
      }
      updateGesture(event.clientX, event.clientY);
    };

    const handlePointerEnd = (event: PointerEvent) => {
      const gesture = gestureRef.current;
      if (
        !gesture ||
        gesture.source !== "mouse" ||
        gesture.pointerId !== event.pointerId
      ) {
        return;
      }
      finishGesture(event.type === "pointerup");
    };

    sheet.addEventListener("touchstart", handleTouchStart, { passive: true });
    sheet.addEventListener("touchmove", handleTouchMove, { passive: false });
    sheet.addEventListener("touchend", handleTouchEnd, { passive: true });
    sheet.addEventListener("touchcancel", handleTouchCancel, { passive: true });

    sheet.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerEnd);
    window.addEventListener("pointercancel", handlePointerEnd);

    return () => {
      sheet.removeEventListener("touchstart", handleTouchStart);
      sheet.removeEventListener("touchmove", handleTouchMove);
      sheet.removeEventListener("touchend", handleTouchEnd);
      sheet.removeEventListener("touchcancel", handleTouchCancel);

      sheet.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerEnd);
      window.removeEventListener("pointercancel", handlePointerEnd);

      cancelSnapTimer();
      clickCleanupRef.current?.();
      gestureRef.current = null;
    };
  }, [sheetRef, enabled, isVisible]);

  useEffect(() => {
    return () => {
      if (dismissFallbackTimerRef.current !== null) {
        window.clearTimeout(dismissFallbackTimerRef.current);
        dismissFallbackTimerRef.current = null;
      }
    };
  }, []);
}
