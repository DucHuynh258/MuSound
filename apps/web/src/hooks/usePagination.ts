"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export function usePagination(totalItems: number, pageSize: number) {
  const containerRef = useRef<HTMLElement | null>(null);
  const totalPages = Math.max(1, Math.ceil(totalItems / Math.max(1, pageSize)));
  const [requestedPage, setRequestedPage] = useState(1);

  const page = Math.min(totalPages, Math.max(1, requestedPage));

  useEffect(() => {
    if (requestedPage > totalPages) {
      setRequestedPage(totalPages);
    }
  }, [requestedPage, totalPages]);

  const setPage = useCallback(
    (nextPage: number) => {
      const clamped = Math.min(totalPages, Math.max(1, Math.floor(nextPage)));
      setRequestedPage((prev) => {
        if (prev === clamped) {
          return prev;
        }
        return clamped;
      });

      const el = containerRef.current;
      if (el && typeof el.scrollIntoView === "function") {
        const prefersReducedMotion =
          typeof window !== "undefined" &&
          typeof window.matchMedia === "function" &&
          window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        el.scrollIntoView({
          block: "nearest",
          behavior: prefersReducedMotion ? "auto" : "smooth",
        });
      }
    },
    [totalPages]
  );

  return { page, totalPages, setPage, containerRef };
}
