"use client";

import type { Playlist, Track } from "@musound/shared";
import {
  ChevronLeft,
  ChevronRight,
  Disc3,
  Heart,
  Loader2,
  MoreHorizontal,
  Pause,
  Play,
  Search,
  ThumbsDown,
} from "lucide-react";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLongPress } from "../hooks/useLongPress";
import { recordTrackFeedback } from "../lib/api";
import { getHomeGreeting } from "../lib/homeGreeting";
import {
  getCachedHomeRecommendations,
  loadHomeRecommendations,
  pickRecommendationSeedTracks,
} from "../lib/homeRecommendations";
import {
  clearRecommendationImpression,
  recordRecommendationImpressions,
} from "../lib/recommendationImpressions";
import { useLibraryStore } from "../store/libraryStore";
import { usePlayerStore } from "../store/playerStore";
import { usePlaylistsStore } from "../store/playlistsStore";
import { useToastStore } from "../store/toastStore";
import { PlayingEqualizer } from "./PlayingEqualizer";
import { PlaylistArtwork } from "./PlaylistArtwork";
import { TrackArtwork } from "./TrackArtwork";

export interface HomeViewProps {
  displayName: string;
  initial: string;
  onOpenAccount: () => void;
  onExploreSearch: () => void;
  onOpenLibrary: () => void;
  onOpenPlaylists: () => void;
  onOpenLikes: () => void;
  onOpenHistory: () => void;
  onSelectPlaylist: (playlistId: string) => void;
}

const MAX_QUICK_PICKS = 8;
const MAX_SHELF_ITEMS = 20;
const SKELETON_CARD_KEYS = ["sk-1", "sk-2", "sk-3", "sk-4", "sk-5", "sk-6"] as const;

type QuickPickItem =
  | {
      kind: "likes";
      id: "quick-likes";
      title: string;
      subtitle: string;
    }
  | {
      kind: "playlist";
      id: string;
      playlist: Playlist;
      subtitle: string;
    }
  | {
      kind: "track";
      id: string;
      track: Track;
      subtitle: string;
    };

function buildQuickPicks(
  likedTracks: Track[],
  playlists: Playlist[],
  historyTracks: Track[]
): QuickPickItem[] {
  const items: QuickPickItem[] = [];

  if (likedTracks.length > 0) {
    items.push({
      kind: "likes",
      id: "quick-likes",
      title: "Bài hát yêu thích",
      subtitle: `${likedTracks.length} bài hát`,
    });
  }

  const remainingAfterLikes = MAX_QUICK_PICKS - items.length;
  const maxInitialPlaylists =
    historyTracks.length > 0 ? Math.min(playlists.length, 3) : Math.min(playlists.length, remainingAfterLikes);

  for (let i = 0; i < maxInitialPlaylists && items.length < MAX_QUICK_PICKS; i += 1) {
    const playlist = playlists[i]!;
    items.push({
      kind: "playlist",
      id: `quick-pl-${playlist.id}`,
      playlist,
      subtitle: `${playlist.trackCount ?? 0} bài hát`,
    });
  }

  for (let i = 0; i < historyTracks.length && items.length < MAX_QUICK_PICKS; i += 1) {
    const track = historyTracks[i]!;
    items.push({
      kind: "track",
      id: `quick-tr-${track.id}`,
      track,
      subtitle: track.artist,
    });
  }

  for (let i = maxInitialPlaylists; i < playlists.length && items.length < MAX_QUICK_PICKS; i += 1) {
    const playlist = playlists[i]!;
    items.push({
      kind: "playlist",
      id: `quick-pl-${playlist.id}`,
      playlist,
      subtitle: `${playlist.trackCount ?? 0} bài hát`,
    });
  }

  return items;
}

interface HorizontalShelfProps {
  id: string;
  title: string;
  subtitle?: string;
  actionLabel?: string;
  onAction?: () => void;
  ariaBusy?: boolean;
  children: ReactNode;
}

function HorizontalShelf({
  id,
  title,
  subtitle,
  actionLabel,
  onAction,
  ariaBusy,
  children,
}: HorizontalShelfProps) {
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const updateScrollState = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) {
      setCanScrollLeft(false);
      setCanScrollRight(false);
      return;
    }
    const maxScroll = el.scrollWidth - el.clientWidth;
    setCanScrollLeft(el.scrollLeft > 2);
    setCanScrollRight(maxScroll - el.scrollLeft > 2);
  }, []);

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) {
      return;
    }
    updateScrollState();
    el.addEventListener("scroll", updateScrollState, { passive: true });
    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(updateScrollState);
      resizeObserver.observe(el);
    }
    return () => {
      el.removeEventListener("scroll", updateScrollState);
      resizeObserver?.disconnect();
    };
  }, [updateScrollState, children]);

  function scrollByDirection(direction: -1 | 1) {
    const el = scrollerRef.current;
    if (!el) {
      return;
    }
    const prefersReducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const step = Math.max(240, el.clientWidth);
    el.scrollBy({
      left: direction * step,
      behavior: prefersReducedMotion ? "auto" : "smooth",
    });
  }

  return (
    <section aria-labelledby={id} aria-busy={ariaBusy || undefined} className="min-w-0 space-y-3">
      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 id={id} className="text-[20px] font-bold tracking-tight text-[var(--label)]">
            {title}
          </h2>
          {subtitle ? (
            <p className="mt-0.5 truncate text-[13px] text-[var(--label-2)]">{subtitle}</p>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {actionLabel && onAction ? (
            <button
              type="button"
              onClick={onAction}
              className="apple-press inline-flex min-h-[44px] items-center gap-0.5 rounded-lg px-2 text-[13px] font-semibold text-[var(--accent-text)] hover:bg-[var(--fill-subtle)] min-[900px]:min-h-[28px]"
            >
              <span>{actionLabel}</span>
              <ChevronRight className="h-4 w-4 shrink-0" aria-hidden="true" />
            </button>
          ) : null}

          <div className="hidden items-center gap-1.5 min-[900px]:flex">
            <button
              type="button"
              onClick={() => scrollByDirection(-1)}
              disabled={!canScrollLeft}
              aria-label={`Cuộn sang trái — ${title}`}
              className="apple-press flex h-8 w-8 min-h-[28px] min-w-[28px] items-center justify-center rounded-full border border-[var(--separator)] bg-[var(--bg-cell)] text-[var(--label)] hover:bg-[var(--fill-subtle)] disabled:opacity-35"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => scrollByDirection(1)}
              disabled={!canScrollRight}
              aria-label={`Cuộn sang phải — ${title}`}
              className="apple-press flex h-8 w-8 min-h-[28px] min-w-[28px] items-center justify-center rounded-full border border-[var(--separator)] bg-[var(--bg-cell)] text-[var(--label)] hover:bg-[var(--fill-subtle)] disabled:opacity-35"
            >
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      <div
        ref={scrollerRef}
        className="flex min-w-0 snap-x snap-mandatory gap-4 overflow-x-auto overscroll-x-contain pb-2 pt-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {children}
      </div>
    </section>
  );
}

interface ShelfCardProps {
  artwork: ReactNode;
  title: string;
  subtitle: string;
  cardAriaLabel: string;
  playAriaLabel?: string;
  isCurrent?: boolean;
  isPlaying?: boolean;
  isLoadingPlay?: boolean;
  onCardClick: () => void;
  onPlayClick?: () => void;
  onNotInterested?: () => void;
}

function ShelfCard({
  artwork,
  title,
  subtitle,
  cardAriaLabel,
  playAriaLabel,
  isCurrent = false,
  isPlaying = false,
  isLoadingPlay = false,
  onCardClick,
  onPlayClick,
  onNotInterested,
}: ShelfCardProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const longPressHandlers = useLongPress({
    enabled: Boolean(onNotInterested),
    onLongPress: () => setMenuOpen(true),
  });

  useEffect(() => {
    if (!menuOpen) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMenuOpen(false);
      }
    };
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target?.closest("[data-shelf-card-menu]")) {
        setMenuOpen(false);
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("pointerdown", handlePointerDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("pointerdown", handlePointerDown);
    };
  }, [menuOpen]);
  const playBadgeClass = `apple-press absolute bottom-2 right-2 z-10 flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-white shadow-md min-[900px]:h-10 min-[900px]:w-10 min-[900px]:min-h-[28px] min-[900px]:min-w-[28px] ${
    isCurrent || isLoadingPlay
      ? "opacity-100 min-[900px]:translate-y-0"
      : "opacity-100 min-[900px]:translate-y-1 min-[900px]:opacity-0 min-[900px]:group-hover:translate-y-0 min-[900px]:group-hover:opacity-100 min-[900px]:group-focus-within:translate-y-0 min-[900px]:group-focus-within:opacity-100"
  }`;

  const playIcon = isLoadingPlay ? (
    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
  ) : isCurrent && isPlaying ? (
    <Pause className="h-4 w-4 fill-current" aria-hidden="true" />
  ) : (
    <Play className="h-4 w-4 translate-x-[1px] fill-current" aria-hidden="true" />
  );

  return (
    <article
      {...longPressHandlers}
      className="apple-card-interactive group relative flex w-[156px] shrink-0 snap-start flex-col rounded-2xl border border-[var(--separator)] bg-[var(--bg-cell)] p-3 sm:w-[172px] min-[900px]:w-[184px]"
    >
      {onNotInterested ? (
        <div className="absolute right-5 top-5 z-20" data-shelf-card-menu>
          <button
            type="button"
            aria-label={`Tùy chọn cho ${title}`}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={(event) => {
              event.stopPropagation();
              setMenuOpen((prev) => !prev);
            }}
            className="apple-press flex h-9 w-9 min-h-[36px] min-w-[36px] cursor-pointer items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-sm transition-opacity hover:bg-black/75 min-[900px]:opacity-0 min-[900px]:group-hover:opacity-100 min-[900px]:group-focus-within:opacity-100 max-[899px]:h-11 max-[899px]:w-11 max-[899px]:min-h-[44px] max-[899px]:min-w-[44px]"
            style={menuOpen ? { opacity: 1 } : undefined}
          >
            <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
          </button>
          {menuOpen ? (
            <div
              role="menu"
              className="apple-glass absolute right-0 top-full z-30 mt-1 min-w-[168px] overflow-hidden rounded-xl border border-[var(--separator)] p-1 shadow-lg"
            >
              <button
                type="button"
                role="menuitem"
                onClick={(event) => {
                  event.stopPropagation();
                  setMenuOpen(false);
                  onNotInterested();
                }}
                className="flex min-h-[44px] w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 text-left text-[13px] font-medium text-[var(--label)] hover:bg-[var(--fill-subtle)] min-[900px]:min-h-[34px]"
              >
                <ThumbsDown className="h-4 w-4 shrink-0 text-[var(--label-2)]" aria-hidden="true" />
                <span>Đề xuất ít hơn</span>
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="relative aspect-square w-full overflow-hidden rounded-xl bg-[var(--fill-subtle)]">
        {artwork}

        {onPlayClick && playAriaLabel ? (
          <button
            type="button"
            onClick={onPlayClick}
            disabled={isLoadingPlay}
            aria-label={playAriaLabel}
            className={playBadgeClass}
            style={{ backgroundColor: "var(--accent-fill)" }}
          >
            {playIcon}
          </button>
        ) : (
          <span
            aria-hidden="true"
            className={`pointer-events-none ${playBadgeClass}`}
            style={{ backgroundColor: "var(--accent-fill)" }}
          >
            {playIcon}
          </span>
        )}
      </div>

      <button
        type="button"
        onClick={onCardClick}
        aria-label={cardAriaLabel}
        className="mt-2.5 flex min-w-0 flex-1 flex-col text-left focus-visible:outline-none after:absolute after:inset-0 after:rounded-2xl after:content-[''] focus-visible:after:outline focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-[var(--accent)]"
      >
        <span className="flex w-full items-center gap-1.5">
          {isCurrent ? <PlayingEqualizer isPlaying={isPlaying} className="shrink-0" /> : null}
          <span
            className="min-w-0 flex-1 truncate text-[14px] font-semibold"
            style={{ color: isCurrent ? "var(--accent-text)" : "var(--label)" }}
          >
            {title}
          </span>
        </span>
        <span className="mt-0.5 w-full truncate text-[12px] text-[var(--label-2)]">{subtitle}</span>
      </button>
    </article>
  );
}

function LikedArtworkTile({ iconClassName = "h-10 w-10" }: { iconClassName?: string }) {
  return (
    <div
      className="flex h-full w-full items-center justify-center text-white"
      style={{
        backgroundImage: "linear-gradient(135deg, var(--accent), var(--accent-fill))",
      }}
    >
      <Heart className={`${iconClassName} fill-current`} aria-hidden="true" />
    </div>
  );
}

function HomeSkeleton() {
  return (
    <div className="space-y-8" aria-busy="true" aria-label="Đang tải trang chủ">
      <div className="grid grid-cols-2 gap-2.5 min-[1180px]:grid-cols-4">
        {SKELETON_CARD_KEYS.slice(0, 4).map((key) => (
          <div
            key={key}
            className="h-16 rounded-xl border border-[var(--separator)] bg-[var(--bg-cell)] animate-pulse motion-reduce:animate-none"
          />
        ))}
      </div>

      <div className="space-y-3">
        <div className="h-6 w-40 rounded-lg bg-[var(--fill-subtle)] animate-pulse motion-reduce:animate-none" />
        <div className="flex gap-4 overflow-hidden pb-2 pt-1">
          {SKELETON_CARD_KEYS.map((key) => (
            <div
              key={key}
              className="flex w-[156px] shrink-0 flex-col rounded-2xl border border-[var(--separator)] bg-[var(--bg-cell)] p-3 sm:w-[172px] min-[900px]:w-[184px]"
            >
              <div className="aspect-square w-full rounded-xl bg-[var(--fill-subtle)] animate-pulse motion-reduce:animate-none" />
              <div className="mt-2.5 h-4 w-3/4 rounded bg-[var(--fill-subtle)] animate-pulse motion-reduce:animate-none" />
              <div className="mt-1.5 h-3 w-1/2 rounded bg-[var(--fill-subtle)] animate-pulse motion-reduce:animate-none" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function HomeView({
  displayName,
  initial,
  onOpenAccount,
  onExploreSearch,
  onOpenLibrary,
  onOpenPlaylists,
  onOpenLikes,
  onOpenHistory,
  onSelectPlaylist,
}: HomeViewProps) {
  const [greeting] = useState(() => getHomeGreeting());
  const [loadingPlaylistId, setLoadingPlaylistId] = useState<string | null>(null);
  const [fetchedRecommendations, setFetchedRecommendations] = useState<{
    seedKey: string;
    tracks: Track[];
  } | null>(null);
  const [failedSeedKey, setFailedSeedKey] = useState<string | null>(null);
  const [dismissedRecIds, setDismissedRecIds] = useState<Set<string>>(() => new Set());
  const impressionsSentKeyRef = useRef<string | null>(null);

  const historyTracks = useLibraryStore((state) => state.historyTracks);
  const likedTracks = useLibraryStore((state) => state.likedTracks);
  const historyLoaded = useLibraryStore((state) => state.historyLoaded);
  const likesLoaded = useLibraryStore((state) => state.likesLoaded);

  const playlists = usePlaylistsStore((state) => state.playlists);
  const detailsById = usePlaylistsStore((state) => state.detailsById);
  const playlistsLoaded = usePlaylistsStore((state) => state.loaded);
  const loadPlaylistDetail = usePlaylistsStore((state) => state.loadPlaylistDetail);

  const currentTrack = usePlayerStore((state) => state.currentTrack);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const playNow = usePlayerStore((state) => state.playNow);
  const togglePlayPause = usePlayerStore((state) => state.togglePlayPause);
  const markNotInterested = usePlayerStore((state) => state.markNotInterested);

  const showToast = useToastStore((state) => state.showToast);

  const seedTracks = useMemo(
    () => pickRecommendationSeedTracks(historyTracks, likedTracks, 3),
    [historyTracks, likedTracks]
  );
  const seedTrack = seedTracks[0] ?? null;
  const seedIds = useMemo(() => seedTracks.map((track) => track.id), [seedTracks]);
  const seedKey = seedIds.join(",");

  const cachedRecommendations = seedKey ? getCachedHomeRecommendations(seedIds) : undefined;

  useEffect(() => {
    if (!seedKey || cachedRecommendations !== undefined) {
      return;
    }

    let cancelled = false;
    loadHomeRecommendations(seedIds)
      .then((tracks) => {
        if (!cancelled) {
          setFetchedRecommendations({ seedKey, tracks });
          setFailedSeedKey((prev) => (prev === seedKey ? null : prev));
        }
      })
      .catch(() => {
        if (!cancelled) {
          setFailedSeedKey(seedKey);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [seedKey, seedIds, cachedRecommendations]);

  const rawRelatedTracks = useMemo(() => {
    if (!seedKey) {
      return [];
    }
    if (cachedRecommendations !== undefined) {
      return cachedRecommendations;
    }
    if (fetchedRecommendations?.seedKey === seedKey) {
      return fetchedRecommendations.tracks;
    }
    return [];
  }, [seedKey, cachedRecommendations, fetchedRecommendations]);

  const relatedTracks = useMemo(
    () =>
      rawRelatedTracks
        .filter((track) => !dismissedRecIds.has(track.id))
        .slice(0, MAX_SHELF_ITEMS),
    [rawRelatedTracks, dismissedRecIds]
  );

  useEffect(() => {
    if (relatedTracks.length === 0) {
      return;
    }
    const batchKey = `${seedKey}:${relatedTracks.map((t) => t.id).join(",")}`;
    if (impressionsSentKeyRef.current === batchKey) {
      return;
    }
    impressionsSentKeyRef.current = batchKey;
    const ignoredIds = recordRecommendationImpressions(relatedTracks.map((t) => t.id));
    for (const id of ignoredIds) {
      void recordTrackFeedback(id, "suggestion_ignored").catch(() => {
        // Non-blocking feedback
      });
    }
  }, [seedKey, relatedTracks]);

  const relatedLoading =
    Boolean(seedKey) &&
    cachedRecommendations === undefined &&
    fetchedRecommendations?.seedKey !== seedKey &&
    failedSeedKey !== seedKey;

  const quickPicks = useMemo(
    () => buildQuickPicks(likedTracks, playlists, historyTracks),
    [likedTracks, playlists, historyTracks]
  );

  const hasAnyContent =
    historyTracks.length > 0 ||
    playlists.length > 0 ||
    likedTracks.length > 0;
  const allLoaded = historyLoaded && likesLoaded && playlistsLoaded;

  const likedTrackIds = useMemo(
    () => new Set(likedTracks.map((track) => track.id)),
    [likedTracks]
  );

  function handlePlayTrack(
    track: Track,
    contextQueue: Track[],
    options?: { origin?: "user" | "suggestion"; reasonTitle?: string }
  ) {
    if (currentTrack?.id === track.id) {
      togglePlayPause();
      return;
    }
    playNow(track, contextQueue, options);
  }

  function handleRecommendationNotInterested(track: Track) {
    setDismissedRecIds((prev) => {
      const next = new Set(prev);
      next.add(track.id);
      return next;
    });
    const result = markNotInterested(track.id);
    showToast("Đã ẩn khỏi gợi ý", {
      action: {
        label: "Hoàn tác",
        onAction: () => {
          setDismissedRecIds((prev) => {
            const next = new Set(prev);
            next.delete(track.id);
            return next;
          });
          result.undo();
        },
      },
    });
  }

  function handlePlayLikes() {
    if (likedTracks.length === 0) {
      onOpenLikes();
      return;
    }
    if (currentTrack && likedTrackIds.has(currentTrack.id)) {
      togglePlayPause();
      return;
    }
    playNow(likedTracks[0]!, likedTracks);
  }

  function isPlaylistActive(playlistId: string): boolean {
    const detail = detailsById[playlistId];
    if (!detail || !currentTrack) {
      return false;
    }
    return detail.tracks.some((track) => track.id === currentTrack.id);
  }

  async function handlePlayPlaylist(playlistId: string) {
    if (loadingPlaylistId === playlistId) {
      return;
    }

    const cached = detailsById[playlistId];
    if (cached) {
      if (cached.tracks.length === 0) {
        showToast("Playlist này chưa có bài hát nào");
        return;
      }
      if (currentTrack && cached.tracks.some((track) => track.id === currentTrack.id)) {
        togglePlayPause();
        return;
      }
      playNow(cached.tracks[0]!, cached.tracks);
      return;
    }

    setLoadingPlaylistId(playlistId);
    try {
      const detail = await loadPlaylistDetail(playlistId);
      if (!detail) {
        showToast("Không thể phát playlist này", { tone: "error" });
        return;
      }
      if (detail.tracks.length === 0) {
        showToast("Playlist này chưa có bài hát nào");
        return;
      }
      playNow(detail.tracks[0]!, detail.tracks);
    } finally {
      setLoadingPlaylistId((prev) => (prev === playlistId ? null : prev));
    }
  }

  const visibleHistory = historyTracks.slice(0, MAX_SHELF_ITEMS);
  const visibleLikes = likedTracks.slice(0, MAX_SHELF_ITEMS);
  const visiblePlaylists = playlists.slice(0, MAX_SHELF_ITEMS);
  const showRelatedShelf = relatedLoading || relatedTracks.length > 0;

  return (
    <div className="min-w-0 space-y-8">
      <header className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-[28px] font-bold tracking-tight text-[var(--label)] min-[900px]:text-[32px]">
            {greeting}
          </h1>
          <p className="mt-1 truncate text-[15px] text-[var(--label-2)]">
            Xin chào, <span className="font-semibold text-[var(--label)]">{displayName}</span>
          </p>
        </div>

        {/* Mobile quick account access (< 900px) */}
        <button
          type="button"
          onClick={onOpenAccount}
          aria-label={`Tài khoản ${displayName}`}
          className="apple-press flex min-h-[44px] shrink-0 items-center gap-2 rounded-full border border-[var(--separator)] bg-[var(--bg-cell)] px-3 text-[13px] font-medium text-[var(--label)] hover:bg-[var(--fill-subtle)] min-[900px]:hidden"
        >
          <span
            aria-hidden="true"
            className="flex h-6 w-6 items-center justify-center rounded-full bg-[var(--fill-subtle)] text-[12px] font-semibold"
          >
            {initial}
          </span>
          <span className="max-w-[110px] truncate">{displayName}</span>
        </button>
      </header>

      {!hasAnyContent && !allLoaded ? (
        <HomeSkeleton />
      ) : !hasAnyContent && allLoaded ? (
        <section
          aria-label="Bắt đầu nghe nhạc"
          className="mx-auto max-w-xl rounded-2xl border border-[var(--separator)] bg-[var(--bg-cell)] p-8 text-center"
        >
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--fill-subtle)] text-[var(--accent-text)]">
            <Disc3 className="h-7 w-7" aria-hidden="true" />
          </div>
          <h2 className="mt-4 text-[22px] font-bold tracking-tight text-[var(--label)]">
            Bắt đầu không gian nghe nhạc của bạn
          </h2>
          <p className="mt-2 text-[14px] leading-relaxed text-[var(--label-2)]">
            Tìm kiếm bài hát đầu tiên trên YouTube hoặc mở Thư viện để tạo playlist và tải nhạc cá
            nhân lên.
          </p>
          <div className="mt-6 flex flex-col justify-center gap-3 sm:flex-row">
            <button
              type="button"
              onClick={onExploreSearch}
              className="apple-press inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-5 text-[15px] font-semibold text-white hover:opacity-95 min-[900px]:min-h-[40px]"
              style={{ backgroundColor: "var(--accent-fill)" }}
            >
              <Search className="h-4 w-4" aria-hidden="true" />
              <span>Tìm nhạc trên YouTube</span>
            </button>
            <button
              type="button"
              onClick={onOpenLibrary}
              className="apple-press inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-[var(--separator)] bg-[var(--fill-subtle)] px-5 text-[15px] font-semibold text-[var(--label)] hover:opacity-90 min-[900px]:min-h-[40px]"
            >
              <span>Mở Thư viện</span>
            </button>
          </div>
        </section>
      ) : (
        <>
          {quickPicks.length > 0 ? (
            <section aria-label="Truy cập nhanh">
              <div className="grid grid-cols-2 gap-2.5 min-[1180px]:grid-cols-4">
                {quickPicks.map((item) => {
                  const isCurrent =
                    item.kind === "likes"
                      ? Boolean(currentTrack && likedTrackIds.has(currentTrack.id))
                      : item.kind === "playlist"
                        ? isPlaylistActive(item.playlist.id)
                        : currentTrack?.id === item.track.id;
                  const isItemPlaying = isCurrent && isPlaying;
                  const isItemLoading =
                    item.kind === "playlist" && loadingPlaylistId === item.playlist.id;

                  const title =
                    item.kind === "likes"
                      ? item.title
                      : item.kind === "playlist"
                        ? item.playlist.name
                        : item.track.title;

                  const handleCardClick = () => {
                    if (item.kind === "likes") {
                      onOpenLikes();
                    } else if (item.kind === "playlist") {
                      onSelectPlaylist(item.playlist.id);
                    } else {
                      handlePlayTrack(item.track, historyTracks);
                    }
                  };

                  const handlePlayClick = () => {
                    if (item.kind === "likes") {
                      handlePlayLikes();
                    } else if (item.kind === "playlist") {
                      void handlePlayPlaylist(item.playlist.id);
                    } else {
                      handlePlayTrack(item.track, historyTracks);
                    }
                  };

                  const playAriaLabel =
                    item.kind === "likes"
                      ? isItemPlaying
                        ? "Tạm dừng Bài hát yêu thích"
                        : "Phát Bài hát yêu thích"
                      : item.kind === "playlist"
                        ? isItemPlaying
                          ? `Tạm dừng playlist ${item.playlist.name}`
                          : `Phát playlist ${item.playlist.name}`
                        : isItemPlaying
                          ? `Tạm dừng ${item.track.title}`
                          : `Phát ${item.track.title}`;

                  const cardAriaLabel =
                    item.kind === "likes"
                      ? "Mở danh sách Bài hát yêu thích"
                      : item.kind === "playlist"
                        ? `Mở playlist ${item.playlist.name}`
                        : playAriaLabel;

                  return (
                    <article
                      key={item.id}
                      className="apple-card-interactive group relative flex min-h-[60px] items-center overflow-hidden rounded-xl border border-[var(--separator)] bg-[var(--bg-cell)] pr-2"
                    >
                      <button
                        type="button"
                        onClick={handleCardClick}
                        aria-label={cardAriaLabel}
                        className="flex min-w-0 flex-1 items-center gap-2.5 text-left focus-visible:outline-none after:absolute after:inset-0 after:rounded-xl after:content-[''] focus-visible:after:outline focus-visible:after:outline-2 focus-visible:after:outline-offset-[-2px] focus-visible:after:outline-[var(--accent)] min-[900px]:gap-3 min-[900px]:pr-11"
                      >
                        <div className="h-14 w-14 shrink-0 overflow-hidden bg-[var(--fill-subtle)] min-[900px]:h-16 min-[900px]:w-16">
                          {item.kind === "likes" ? (
                            <LikedArtworkTile iconClassName="h-6 w-6" />
                          ) : item.kind === "playlist" ? (
                            <PlaylistArtwork
                              coverUrl={item.playlist.coverUrl}
                              name={item.playlist.name}
                              sizeClass="h-full w-full"
                              iconSizeClass="h-6 w-6"
                              roundedClass="rounded-none"
                            />
                          ) : (
                            <TrackArtwork
                              track={item.track}
                              isPlaying={isItemPlaying}
                              sizeClass="h-full w-full"
                              iconSizeClass="h-6 w-6"
                              roundedClass="rounded-none"
                            />
                          )}
                        </div>

                        <div className="min-w-0 flex-1 py-1.5 pr-1">
                          <span className="flex items-center gap-1.5">
                            {isCurrent ? (
                              <PlayingEqualizer isPlaying={isItemPlaying} className="shrink-0" />
                            ) : null}
                            <span
                              className="line-clamp-2 text-[13px] font-semibold leading-tight min-[900px]:text-[14px]"
                              style={{ color: isCurrent ? "var(--accent-text)" : "var(--label)" }}
                            >
                              {title}
                            </span>
                          </span>
                          <span className="mt-0.5 hidden truncate text-[12px] text-[var(--label-2)] sm:block">
                            {item.subtitle}
                          </span>
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={handlePlayClick}
                        disabled={isItemLoading}
                        aria-label={playAriaLabel}
                        className={`apple-press absolute right-2.5 top-1/2 z-10 hidden h-9 w-9 min-h-[28px] min-w-[28px] -translate-y-1/2 items-center justify-center rounded-full text-white shadow-md min-[900px]:flex ${
                          isCurrent || isItemLoading
                            ? "opacity-100"
                            : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"
                        }`}
                        style={{ backgroundColor: "var(--accent-fill)" }}
                      >
                        {isItemLoading ? (
                          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                        ) : isItemPlaying ? (
                          <Pause className="h-4 w-4 fill-current" aria-hidden="true" />
                        ) : (
                          <Play className="h-4 w-4 translate-x-[1px] fill-current" aria-hidden="true" />
                        )}
                      </button>
                    </article>
                  );
                })}
              </div>
            </section>
          ) : null}

          {visibleHistory.length > 0 ? (
            <HorizontalShelf
              id="home-shelf-history"
              title="Nghe gần đây"
              actionLabel="Xem tất cả"
              onAction={onOpenHistory}
            >
              {visibleHistory.map((track) => {
                const isCurrent = currentTrack?.id === track.id;
                const isItemPlaying = isCurrent && isPlaying;
                return (
                  <ShelfCard
                    key={track.id}
                    artwork={
                      <TrackArtwork
                        track={track}
                        isPlaying={isItemPlaying}
                        sizeClass="h-full w-full"
                        iconSizeClass="h-10 w-10"
                        roundedClass="rounded-xl"
                      />
                    }
                    title={track.title}
                    subtitle={track.artist}
                    isCurrent={isCurrent}
                    isPlaying={isItemPlaying}
                    cardAriaLabel={isItemPlaying ? `Tạm dừng ${track.title}` : `Phát ${track.title}`}
                    onCardClick={() => handlePlayTrack(track, historyTracks)}
                  />
                );
              })}
            </HorizontalShelf>
          ) : null}

          {showRelatedShelf ? (
            <HorizontalShelf
              id="home-shelf-recommended"
              title="Gợi ý cho bạn"
              subtitle={seedTrack ? `Dựa trên "${seedTrack.title}"` : undefined}
              ariaBusy={relatedLoading}
            >
              {relatedLoading
                ? SKELETON_CARD_KEYS.map((key) => (
                    <div
                      key={key}
                      aria-hidden="true"
                      className="flex w-[156px] shrink-0 snap-start flex-col rounded-2xl border border-[var(--separator)] bg-[var(--bg-cell)] p-3 sm:w-[172px] min-[900px]:w-[184px]"
                    >
                      <div className="aspect-square w-full rounded-xl bg-[var(--fill-subtle)] animate-pulse motion-reduce:animate-none" />
                      <div className="mt-2.5 h-4 w-3/4 rounded bg-[var(--fill-subtle)] animate-pulse motion-reduce:animate-none" />
                      <div className="mt-1.5 h-3 w-1/2 rounded bg-[var(--fill-subtle)] animate-pulse motion-reduce:animate-none" />
                    </div>
                  ))
                : relatedTracks.map((track) => {
                    const isCurrent = currentTrack?.id === track.id;
                    const isItemPlaying = isCurrent && isPlaying;
                    return (
                      <ShelfCard
                        key={track.id}
                        artwork={
                          <TrackArtwork
                            track={track}
                            isPlaying={isItemPlaying}
                            sizeClass="h-full w-full"
                            iconSizeClass="h-10 w-10"
                            roundedClass="rounded-xl"
                          />
                        }
                        title={track.title}
                        subtitle={track.artist}
                        isCurrent={isCurrent}
                        isPlaying={isItemPlaying}
                        cardAriaLabel={
                          isItemPlaying ? `Tạm dừng ${track.title}` : `Phát ${track.title}`
                        }
                        onCardClick={() => {
                          clearRecommendationImpression(track.id);
                          handlePlayTrack(track, relatedTracks, {
                            origin: "suggestion",
                            reasonTitle: seedTrack?.title,
                          });
                        }}
                        onNotInterested={() => handleRecommendationNotInterested(track)}
                      />
                    );
                  })}
            </HorizontalShelf>
          ) : null}

          {visiblePlaylists.length > 0 ? (
            <HorizontalShelf
              id="home-shelf-playlists"
              title="Playlist của bạn"
              actionLabel="Xem tất cả"
              onAction={onOpenPlaylists}
            >
              {visiblePlaylists.map((playlist) => {
                const isCurrent = isPlaylistActive(playlist.id);
                const isItemPlaying = isCurrent && isPlaying;
                const isItemLoading = loadingPlaylistId === playlist.id;
                return (
                  <ShelfCard
                    key={playlist.id}
                    artwork={
                      <PlaylistArtwork
                        coverUrl={playlist.coverUrl}
                        name={playlist.name}
                        sizeClass="h-full w-full"
                        iconSizeClass="h-10 w-10"
                        roundedClass="rounded-xl"
                      />
                    }
                    title={playlist.name}
                    subtitle={`${playlist.trackCount ?? 0} bài hát`}
                    isCurrent={isCurrent}
                    isPlaying={isItemPlaying}
                    isLoadingPlay={isItemLoading}
                    cardAriaLabel={`Mở playlist ${playlist.name}`}
                    playAriaLabel={
                      isItemPlaying
                        ? `Tạm dừng playlist ${playlist.name}`
                        : `Phát playlist ${playlist.name}`
                    }
                    onCardClick={() => onSelectPlaylist(playlist.id)}
                    onPlayClick={() => void handlePlayPlaylist(playlist.id)}
                  />
                );
              })}
            </HorizontalShelf>
          ) : null}

          {visibleLikes.length > 0 ? (
            <HorizontalShelf
              id="home-shelf-likes"
              title="Bài hát yêu thích"
              actionLabel="Xem tất cả"
              onAction={onOpenLikes}
            >
              {visibleLikes.map((track) => {
                const isCurrent = currentTrack?.id === track.id;
                const isItemPlaying = isCurrent && isPlaying;
                return (
                  <ShelfCard
                    key={track.id}
                    artwork={
                      <TrackArtwork
                        track={track}
                        isPlaying={isItemPlaying}
                        sizeClass="h-full w-full"
                        iconSizeClass="h-10 w-10"
                        roundedClass="rounded-xl"
                      />
                    }
                    title={track.title}
                    subtitle={track.artist}
                    isCurrent={isCurrent}
                    isPlaying={isItemPlaying}
                    cardAriaLabel={isItemPlaying ? `Tạm dừng ${track.title}` : `Phát ${track.title}`}
                    onCardClick={() => handlePlayTrack(track, likedTracks)}
                  />
                );
              })}
            </HorizontalShelf>
          ) : null}
        </>
      )}
    </div>
  );
}
