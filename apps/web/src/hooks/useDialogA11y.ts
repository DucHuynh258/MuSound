"use client";

import { type RefObject, useEffect, useRef, useState } from "react";

export const DESKTOP_MEDIA_QUERY = "(min-width: 900px)";

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not(:disabled)",
  "input:not(:disabled)",
  "select:not(:disabled)",
  "textarea:not(:disabled)",
  '[tabindex]:not([tabindex="-1"])',
].join(",");

const dialogStack: symbol[] = [];

export function useIsDesktopViewport(): boolean | null {
  const [isDesktop, setIsDesktop] = useState<boolean | null>(null);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      setIsDesktop(true);
      return;
    }

    const mediaQuery = window.matchMedia(DESKTOP_MEDIA_QUERY);
    const update = () => setIsDesktop(mediaQuery.matches);
    update();
    mediaQuery.addEventListener("change", update);
    return () => {
      mediaQuery.removeEventListener("change", update);
    };
  }, []);

  return isDesktop;
}

function isElementFocusable(element: HTMLElement): boolean {
  if (element.hasAttribute("disabled") || element.getAttribute("aria-disabled") === "true") {
    return false;
  }
  if (element.closest('[hidden], [aria-hidden="true"]')) {
    return false;
  }
  return element.getClientRects().length > 0;
}

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    isElementFocusable
  );
}

export interface UseDialogA11yOptions {
  open: boolean;
  onClose: () => void;
  containerRef: RefObject<HTMLElement | null>;
  initialFocusRef?: RefObject<HTMLElement | null>;
  canEscape?: boolean;
  enabled?: boolean;
}

/**
 * Coordinates capture-phase Escape handling for the topmost active dialog,
 * Tab / Shift+Tab focus trapping, initial focus placement, and focus restoration.
 */
export function useDialogA11y({
  open,
  onClose,
  containerRef,
  initialFocusRef,
  canEscape = true,
  enabled = true,
}: UseDialogA11yOptions): void {
  const onCloseRef = useRef(onClose);
  const canEscapeRef = useRef(canEscape);
  onCloseRef.current = onClose;
  canEscapeRef.current = canEscape;

  const isActive = open && enabled;

  useEffect(() => {
    if (!isActive || typeof window === "undefined" || typeof document === "undefined") {
      return;
    }

    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const token = Symbol("dialog");
    dialogStack.push(token);

    const raf = window.requestAnimationFrame(() => {
      const preferred = initialFocusRef?.current;
      if (preferred && preferred.isConnected && isElementFocusable(preferred)) {
        preferred.focus({ preventScroll: true });
        return;
      }

      const container = containerRef.current;
      if (!container) {
        return;
      }

      const focusable = getFocusableElements(container);
      if (focusable.length > 0) {
        focusable[0]!.focus({ preventScroll: true });
      } else {
        container.focus({ preventScroll: true });
      }
    });

    const handleKeyDown = (event: KeyboardEvent) => {
      if (dialogStack[dialogStack.length - 1] !== token) {
        return;
      }

      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (canEscapeRef.current) {
          onCloseRef.current();
        }
        return;
      }

      if (event.key !== "Tab") {
        return;
      }

      const container = containerRef.current;
      if (!container) {
        return;
      }

      const focusable = getFocusableElements(container);
      if (focusable.length === 0) {
        event.preventDefault();
        container.focus({ preventScroll: true });
        return;
      }

      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      const active =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const isInside = active ? container.contains(active) : false;

      if (event.shiftKey) {
        if (!isInside || active === first || active === container) {
          event.preventDefault();
          last.focus({ preventScroll: true });
        }
      } else if (!isInside || active === last) {
        event.preventDefault();
        first.focus({ preventScroll: true });
      }
    };

    window.addEventListener("keydown", handleKeyDown, true);

    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener("keydown", handleKeyDown, true);

      const idx = dialogStack.lastIndexOf(token);
      if (idx !== -1) {
        dialogStack.splice(idx, 1);
      }

      if (previousFocus && previousFocus.isConnected && typeof previousFocus.focus === "function") {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, [isActive, containerRef, initialFocusRef]);
}
