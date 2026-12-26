"use client";

import { Compass, Home, Library, Search } from "lucide-react";
import {
  type CSSProperties,
  type MouseEvent,
  type PointerEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import { useMobileDockScroll } from "../hooks/useMobileDockScroll";
import { computeScrubTabIndex } from "../lib/mobileDockScroll";
import { MobileMiniPlayer } from "./MobileMiniPlayer";

export type MobileDockTab = "home" | "explore" | "library" | "search";

interface MobileBottomDockProps {
  activeTab: MobileDockTab | "account";
  onSelectTab: (tab: MobileDockTab) => void;
}

const MOBILE_TABS: readonly {
  id: MobileDockTab;
  label: string;
  icon: typeof Home;
}[] = [
  { id: "home", label: "Trang chủ", icon: Home },
  { id: "explore", label: "Khám phá", icon: Compass },
  { id: "library", label: "Thư viện", icon: Library },
  { id: "search", label: "Tìm kiếm", icon: Search },
];

const SCRUB_THRESHOLD_PX = 10;

interface DragState {
  pointerId: number;
  startX: number;
  scrubbing: boolean;
  captured: boolean;
}

export function MobileBottomDock({ activeTab, onSelectTab }: MobileBottomDockProps) {
  const { isCollapsed, expandDock } = useMobileDockScroll({ activeTab });
  const [lastPrimaryTab, setLastPrimaryTab] =
    useState<Exclude<MobileDockTab, "search">>("home");
  const [pressingTab, setPressingTab] = useState(false);
  const [scrubIndex, setScrubIndex] = useState<number | null>(null);
  const tabsTrackRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const suppressClickRef = useRef(false);

  useEffect(() => {
    if (activeTab !== "search" && activeTab !== "account") {
      setLastPrimaryTab(activeTab);
    }
  }, [activeTab]);

  useEffect(() => {
    if (isCollapsed) {
      dragRef.current = null;
      setPressingTab(false);
      setScrubIndex(null);
    }
  }, [isCollapsed]);

  const isAccountView = activeTab === "account";
  const isPillHidden = isAccountView || (isCollapsed && activeTab === "search");
  const foundIndex = MOBILE_TABS.findIndex((tab) => tab.id === activeTab);
  const activeIndex = foundIndex >= 0 ? foundIndex : Math.max(0, MOBILE_TABS.findIndex((tab) => tab.id === lastPrimaryTab));
  const pillIndex = scrubIndex ?? activeIndex;
  const effectivePillIndex = isCollapsed ? Math.min(2, pillIndex) : pillIndex;
  const isScrubbing = scrubIndex !== null;

  const leftOrbTabId =
    activeTab === "search" || activeTab === "account" ? lastPrimaryTab : activeTab;
  const leftOrbEntry =
    MOBILE_TABS.find((tab) => tab.id === leftOrbTabId) ?? MOBILE_TABS[0];
  const LeftOrbIcon = leftOrbEntry.icon;

  function resolveTabIndex(clientX: number): number {
    const track = tabsTrackRef.current;
    if (!track) {
      return activeIndex;
    }
    const rect = track.getBoundingClientRect();
    return computeScrubTabIndex(clientX, rect.left, rect.width, MOBILE_TABS.length);
  }

  function handlePointerDown(event: PointerEvent<HTMLDivElement>) {
    if (isCollapsed) {
      return;
    }
    if (event.pointerType === "mouse" && event.button !== 0) {
      return;
    }
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      scrubbing: false,
      captured: false,
    };
    setPressingTab(true);
  }

  function handlePointerMove(event: PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId || isCollapsed) {
      return;
    }

    if (!drag.scrubbing) {
      if (Math.abs(event.clientX - drag.startX) < SCRUB_THRESHOLD_PX) {
        return;
      }
      drag.scrubbing = true;
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.captured = true;
      } catch {
        drag.captured = false;
      }
    }

    const nextIndex = resolveTabIndex(event.clientX);
    setScrubIndex((prev) => (prev === nextIndex ? prev : nextIndex));
  }

  function finishPointerGesture(event: PointerEvent<HTMLDivElement>, commit: boolean) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) {
      return;
    }

    if (drag.captured) {
      try {
        event.currentTarget.releasePointerCapture(event.pointerId);
      } catch {
        // Ignore if capture was already released by the browser.
      }
    }

    const shouldCommitScrub = commit && drag.scrubbing;
    const targetIndex = shouldCommitScrub ? resolveTabIndex(event.clientX) : null;

    dragRef.current = null;
    setPressingTab(false);
    setScrubIndex(null);

    if (shouldCommitScrub && targetIndex !== null) {
      suppressClickRef.current = true;
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 0);
      const targetTab = MOBILE_TABS[targetIndex];
      if (targetTab) {
        onSelectTab(targetTab.id);
      }
    }
  }

  function handleClickCapture(event: MouseEvent<HTMLDivElement>) {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      event.preventDefault();
      event.stopPropagation();
    }
  }

  return (
    <div
      className="pointer-events-none fixed inset-x-4 z-20 min-[900px]:hidden"
      style={{
        bottom: "calc(12px + env(safe-area-inset-bottom, 0px))",
        height: "calc(var(--dock-tab-h) + var(--dock-gap) + var(--dock-mini-h))",
      }}
    >
      <div className="relative h-full w-full">
        <MobileMiniPlayer isCollapsed={isCollapsed} />

        <nav
          aria-label="Thanh điều hướng di động"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-[var(--dock-tab-h)]"
        >
          <div
            data-collapsed={isCollapsed ? "true" : "false"}
            className="apple-dock-glass apple-dock-tabs-shell pointer-events-auto overflow-hidden rounded-full"
          >
            {/* Expanded 4-tab unified capsule row */}
            <div
              ref={tabsTrackRef}
              aria-hidden={isCollapsed || undefined}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={(event) => finishPointerGesture(event, true)}
              onPointerCancel={(event) => finishPointerGesture(event, false)}
              onClickCapture={handleClickCapture}
              className="apple-dock-tabs-row relative h-full w-full touch-none items-center p-1"
            >
              <span
                aria-hidden="true"
                data-hidden={isPillHidden ? "true" : "false"}
                data-pressing={pressingTab ? "true" : "false"}
                data-scrubbing={isScrubbing ? "true" : "false"}
                className="apple-dock-pill"
                style={{ "--dock-pill-index": effectivePillIndex } as CSSProperties}
              />

              {MOBILE_TABS.map((tab, index) => {
                const Icon = tab.icon;
                const isSearchTab = tab.id === "search";
                const isHighlighted = !isPillHidden && effectivePillIndex === index;
                const isCurrentPage = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    tabIndex={isCollapsed ? -1 : 0}
                    onClick={() => onSelectTab(tab.id)}
                    aria-current={isCurrentPage ? "page" : undefined}
                    className={`relative z-10 flex h-full min-h-[44px] flex-col items-center justify-center gap-0.5 rounded-full text-[10.5px] leading-none transition-colors duration-150 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--accent)] ${
                      isSearchTab ? "apple-dock-tab-search min-w-0 overflow-hidden px-0" : "min-w-[44px] px-1"
                    }`}
                    style={{
                      color: isHighlighted ? "var(--accent-text)" : "var(--label-2)",
                      fontWeight: isHighlighted ? 600 : 500,
                    }}
                  >
                    <Icon className="h-[19px] w-[19px] shrink-0" aria-hidden="true" />
                    <span className="whitespace-nowrap">{tab.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Collapsed Left Orb trigger */}
            <button
              type="button"
              tabIndex={isCollapsed ? 0 : -1}
              aria-hidden={!isCollapsed || undefined}
              aria-expanded={!isCollapsed}
              aria-label="Mở rộng thanh điều hướng"
              onClick={expandDock}
              className="apple-dock-orb-icon absolute left-0 top-0 flex h-full w-[var(--dock-orb)] items-center justify-center rounded-full focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--accent)]"
              style={{
                color:
                  activeTab !== "search" && activeTab !== "account"
                    ? "var(--accent-text)"
                    : "var(--label)",
              }}
            >
              <LeftOrbIcon className="h-[22px] w-[22px]" aria-hidden="true" />
            </button>
          </div>

          {/* Detached Right Search Orb */}
          <button
            type="button"
            data-collapsed={isCollapsed ? "true" : "false"}
            tabIndex={isCollapsed ? 0 : -1}
            aria-hidden={!isCollapsed || undefined}
            aria-current={isCollapsed && activeTab === "search" ? "page" : undefined}
            aria-label="Tìm kiếm"
            title="Tìm kiếm"
            onClick={() => {
              onSelectTab("search");
              expandDock();
            }}
            className="apple-dock-glass apple-dock-search-orb flex items-center justify-center focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
            style={{
              color: activeTab === "search" ? "var(--accent-text)" : "var(--label)",
            }}
          >
            <Search className="h-[21px] w-[21px]" aria-hidden="true" />
          </button>
        </nav>
      </div>
    </div>
  );
}
