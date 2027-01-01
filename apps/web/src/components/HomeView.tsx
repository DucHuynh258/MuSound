"use client";

import type {
  ExploreShelf,
  ExternalCollectionKind,
  HomeFeedResponse,
  Playlist,
  SearchCandidate,
  Track,
} from "@musound/shared";
import {
  Compass,
  Disc3,
  Heart,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { recordTrackFeedback } from "../lib/api";
import { primeAudioPlayback } from "../lib/audioGestureUnlock";
import { getHomeGreeting } from "../lib/homeGreeting";
import {
  HOME_RECOMMENDATIONS_LIMIT,
  buildHomeFeedCacheKey,
  clearHomeRecommendationsCache,
  getCachedHomeFeed,
  getCachedHomeRecommendations,
  loadHomeFeed,
  loadHomeRecommendations,
  pickRecommendationSeedTracks,
  removeTrackFromHomeCaches,
} from "../lib/homeRecommendations";
import { capHomeContextQueue } from "../lib/homeQueue";
import {
  handleSkippedBannerAction,
  shouldShowColdStartErrorFallback,
  shouldShowSkippedBanner,
} from "../lib/onboarding";
import {
  clearRecommendationImpression,
  recordRecommendationImpressions,
} from "../lib/recommendationImpressions";
import { useExploreStore } from "../store/exploreStore";
import { useLibraryStore } from "../store/libraryStore";
import { AUTOPLAY_MAX_UPCOMING, usePlayerStore } from "../store/playerStore";
import { usePlaylistsStore } from "../store/playlistsStore";
import { usePreferencesStore } from "../store/preferencesStore";
import { useSearchStore } from "../store/searchStore";
import { useToastStore } from "../store/toastStore";
import { HorizontalShelf, ShelfCard, ShelfSkeletonRow } from "./HorizontalShelf";
import { MobileAccountButton } from "./MobileAccountButton";
import { PlayingEqualizer } from "./PlayingEqualizer";
import { PlaylistArtwork } from "./PlaylistArtwork";
import { TrackArtwork } from "./TrackArtwork";

export interface HomeViewProps {
  displayName: string;
  initial: string;
  skippedBannerDismissed?: boolean;
  onDismissSkippedBanner?: () => void;
  onOpenOnboarding?: () => void;
  onOpenAccount: () => void;
  onOpenExplore: () => void;
  onExploreSearch: () => void;
  onOpenLibrary: () => void;
  onOpenPlaylists: () => void;
  onOpenLikes: () => void;
  onOpenHistory: () => void;
  onSelectPlaylist: (playlistId: string) => void;
  onOpenCollection: (collection: { kind: ExternalCollectionKind; id: string; title?: string }) => void;
}

const MAX_QUICK_PICKS = 8;
const MAX_SHELF_ITEMS = 20;
const SKELETON_CARD_KEYS = ["sk-1", "sk-2", "sk-3", "sk-4", "sk-5", "sk-6"] as const;

function sanitizeShelfSubtitle(subtitle?: string | null): string | undefined {
  const trimmed = subtitle?.trim();
  if (!trimmed) {
    return undefined;
  }
  const lower = trimmed.toLowerCase();
  if (lower.includes("cùng gu với") || lower.includes("hợp gu với")) {
    return undefined;
  }
  return trimmed;
}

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
        <ShelfSkeletonRow count={6} />
      </div>
    </div>
  );
}

export function HomeView({
  displayName,
  initial,
  skippedBannerDismissed = false,
  onDismissSkippedBanner,
  onOpenOnboarding,
  onOpenAccount,
  onOpenExplore,
  onExploreSearch,
  onOpenLibrary,
  onOpenPlaylists,
  onOpenLikes,
  onOpenHistory,
  onSelectPlaylist,
  onOpenCollection,
}: HomeViewProps) {
  const [greeting] = useState(() => getHomeGreeting());
  const [loadingPlaylistId, setLoadingPlaylistId] = useState<string | null>(null);
  const [refreshingRecs, setRefreshingRecs] = useState(false);
  const [refreshingHomeFeed, setRefreshingHomeFeed] = useState(false);
  const [loadingAlbumId, setLoadingAlbumId] = useState<string | null>(null);
  const [loadingGenreTrackId, setLoadingGenreTrackId] = useState<string | null>(null);
  const [fetchedRecommendations, setFetchedRecommendations] = useState<{
    seedKey: string;
    tracks: Track[];
  } | null>(null);
  const [failedSeedKey, setFailedSeedKey] = useState<string | null>(null);
  const [fetchedHomeFeed, setFetchedHomeFeed] = useState<{
    key: string;
    feed: HomeFeedResponse;
  } | null>(null);
  const [failedHomeFeedKey, setFailedHomeFeedKey] = useState<string | null>(null);
  const [dismissedRecIds, setDismissedRecIds] = useState<Set<string>>(() => new Set());
  const impressionsSentKeyRef = useRef<string | null>(null);

  const onboardingStatus = usePreferencesStore((state) => state.onboardingStatus);
  const exploreRegion = usePreferencesStore((state) => state.exploreRegion);
  const tasteArtists = usePreferencesStore((state) => state.tasteArtists);
  const tasteGenres = usePreferencesStore((state) => state.tasteGenres);

  const historyTracks = useLibraryStore((state) => state.historyTracks);
  const likedTracks = useLibraryStore((state) => state.likedTracks);
  const historyLoaded = useLibraryStore((state) => state.historyLoaded);
  const likesLoaded = useLibraryStore((state) => state.likesLoaded);

  const playlists = usePlaylistsStore((state) => state.playlists);
  const detailsById = usePlaylistsStore((state) => state.detailsById);
  const playlistsLoaded = usePlaylistsStore((state) => state.loaded);
  const loadPlaylistDetail = usePlaylistsStore((state) => state.loadPlaylistDetail);

  const homeAlbums = useExploreStore((state) => state.homeAlbums);
  const loadHomeAlbums = useExploreStore((state) => state.loadHomeAlbums);
  const loadCollectionDetail = useExploreStore((state) => state.loadCollectionDetail);
  const resolveCandidate = useSearchStore((state) => state.resolveCandidate);

  const currentTrack = usePlayerStore((state) => state.currentTrack);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const playNow = usePlayerStore((state) => state.playNow);
  const enqueue = usePlayerStore((state) => state.enqueue);
  const togglePlayPause = usePlayerStore((state) => state.togglePlayPause);
  const startRadio = usePlayerStore((state) => state.startRadio);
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
  const homeFeedCacheKey = useMemo(
    () =>
      buildHomeFeedCacheKey({
        onboardingStatus,
        exploreRegion,
        tasteArtistIds: tasteArtists.map((artist) => artist.id),
        tasteGenreParams: tasteGenres.map((genre) => genre.params),
        seedIds,
      }),
    [onboardingStatus, exploreRegion, tasteArtists, tasteGenres, seedIds]
  );
  const cachedHomeFeed = getCachedHomeFeed(homeFeedCacheKey);

  useEffect(() => {
    if (cachedHomeFeed !== undefined) {
      return;
    }

    let cancelled = false;
    loadHomeFeed(undefined, { cacheKey: homeFeedCacheKey })
      .then((feed) => {
        if (!cancelled) {
          setFetchedHomeFeed({ key: homeFeedCacheKey, feed });
          setFailedHomeFeedKey((prev) => (prev === homeFeedCacheKey ? null : prev));
        }
      })
      .catch(() => {
        if (!cancelled) {
          setFailedHomeFeedKey(homeFeedCacheKey);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [homeFeedCacheKey, cachedHomeFeed]);

  const homeFeed =
    cachedHomeFeed ?? (fetchedHomeFeed?.key === homeFeedCacheKey ? fetchedHomeFeed.feed : null);
  const homeFeedLoading =
    cachedHomeFeed === undefined &&
    fetchedHomeFeed?.key !== homeFeedCacheKey &&
    failedHomeFeedKey !== homeFeedCacheKey;
  const communityShelf =
    homeFeed?.communityShelf && homeFeed.communityShelf.tracks.length > 0
      ? homeFeed.communityShelf
      : null;
  const visiblePrimaryFeedTracks = useMemo(
    () =>
      (homeFeed?.primaryShelf.tracks ?? [])
        .filter((track) => !dismissedRecIds.has(track.id))
        .slice(0, MAX_SHELF_ITEMS),
    [homeFeed, dismissedRecIds]
  );
  const showPrimaryFeedShelf = Boolean(homeFeed && homeFeed.primaryShelf.tracks.length > 0);
  const visibleGenreShelves = useMemo(
    () =>
      homeFeed && homeFeed.stage !== "warm" ? homeFeed.genreShelves.slice(0, 2) : [],
    [homeFeed]
  );
  const hasTasteProfile = tasteArtists.length > 0 || tasteGenres.length > 0;
  const albumsShelfTitle =
    homeFeed?.stage === "cold" && tasteArtists.length > 0
      ? "Album từ nghệ sĩ bạn chọn"
      : "Album từ nghệ sĩ bạn thích";

  useEffect(() => {
    if (!seedKey || cachedRecommendations !== undefined || showPrimaryFeedShelf || homeFeedLoading) {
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
  }, [seedKey, seedIds, cachedRecommendations, showPrimaryFeedShelf, homeFeedLoading]);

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
    setDismissedRecIds(new Set());
  }, [homeFeedCacheKey]);

  useEffect(() => {
    const activeBatch =
      visiblePrimaryFeedTracks.length > 0 ? visiblePrimaryFeedTracks : relatedTracks;
    if (activeBatch.length === 0) {
      return;
    }
    const batchKey = `${homeFeedCacheKey}:${seedKey}:${activeBatch.map((t) => t.id).join(",")}`;
    if (impressionsSentKeyRef.current === batchKey) {
      return;
    }
    impressionsSentKeyRef.current = batchKey;
    const ignoredIds = recordRecommendationImpressions(activeBatch.map((t) => t.id));
    for (const id of ignoredIds) {
      void recordTrackFeedback(id, "suggestion_ignored").catch(() => {
        // Non-blocking feedback
      });
    }
  }, [homeFeedCacheKey, seedKey, visiblePrimaryFeedTracks, relatedTracks]);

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

  useEffect(() => {
    if (!hasAnyContent && tasteArtists.length === 0) {
      return;
    }
    void loadHomeAlbums();
  }, [hasAnyContent, tasteArtists.length, loadHomeAlbums]);

  async function handleRefreshHomeFeed() {
    if (refreshingHomeFeed) {
      return;
    }
    setRefreshingHomeFeed(true);
    setDismissedRecIds(new Set());
    try {
      const feed = await loadHomeFeed(undefined, {
        cacheKey: homeFeedCacheKey,
        forceRefresh: true,
        limit: HOME_RECOMMENDATIONS_LIMIT,
        refresh: true,
      });
      setFetchedHomeFeed({ key: homeFeedCacheKey, feed });
      setFailedHomeFeedKey(null);
    } catch {
      setFailedHomeFeedKey(homeFeedCacheKey);
      showToast("Không thể làm mới gợi ý lúc này", { tone: "error" });
    } finally {
      setRefreshingHomeFeed(false);
    }
  }

  async function handleRetryHomeFeed() {
    await handleRefreshHomeFeed();
    if (hasAnyContent || tasteArtists.length > 0) {
      void loadHomeAlbums({ force: true });
    }
  }

  async function handleRefreshRecommendations() {
    if (!seedKey || refreshingRecs) {
      return;
    }
    setRefreshingRecs(true);
    setDismissedRecIds(new Set());
    try {
      const tracks = await loadHomeRecommendations(seedIds, undefined, { forceRefresh: true });
      setFetchedRecommendations({ seedKey, tracks });
      setFailedSeedKey(null);
    } catch {
      showToast("Không thể làm mới gợi ý lúc này", { tone: "error" });
    } finally {
      setRefreshingRecs(false);
    }
  }

  async function handlePlayCollection(kind: ExternalCollectionKind, collectionId: string) {
    if (loadingAlbumId === collectionId) {
      return;
    }
    primeAudioPlayback({ forceWhenPaused: true });
    setLoadingAlbumId(collectionId);
    try {
      const detail = await loadCollectionDetail(kind, collectionId);
      if (!detail || detail.tracks.length === 0) {
        showToast(
          kind === "album"
            ? "Album này chưa có bài hát nào để phát"
            : "Playlist này chưa có bài hát nào để phát"
        );
        return;
      }
      const firstTrack = await resolveCandidate(detail.tracks[0]!);
      playNow(firstTrack);
      for (const candidate of detail.tracks.slice(1, 1 + AUTOPLAY_MAX_UPCOMING)) {
        try {
          const next = await resolveCandidate(candidate);
          enqueue(next);
        } catch {
          // Skip unavailable tracks
        }
      }
    } catch {
      showToast(
        kind === "album"
          ? "Không thể phát album này lúc này"
          : "Không thể phát playlist này lúc này",
        { tone: "error" }
      );
    } finally {
      setLoadingAlbumId((prev) => (prev === collectionId ? null : prev));
    }
  }

  async function handlePlayGenreCandidate(candidate: SearchCandidate) {
    if (currentTrack?.sourceType === "youtube" && currentTrack.sourceId === candidate.sourceId) {
      togglePlayPause();
      return;
    }
    if (loadingGenreTrackId === candidate.sourceId) {
      return;
    }
    primeAudioPlayback({ forceWhenPaused: true });
    setLoadingGenreTrackId(candidate.sourceId);
    try {
      const track = await resolveCandidate(candidate);
      playNow(track);
    } catch {
      showToast("Không thể phát bài hát này lúc này", { tone: "error" });
    } finally {
      setLoadingGenreTrackId((prev) => (prev === candidate.sourceId ? null : prev));
    }
  }

  async function handleStartRadioFromCandidate(candidate: SearchCandidate) {
    if (loadingGenreTrackId === candidate.sourceId) {
      return;
    }
    primeAudioPlayback({ forceWhenPaused: true });
    setLoadingGenreTrackId(candidate.sourceId);
    try {
      const track = await resolveCandidate(candidate);
      startRadio(track);
      showToast(`Đã tạo Radio theo ${track.title}`, { tone: "success" });
    } catch {
      showToast("Không thể tạo Radio từ bài hát này", { tone: "error" });
    } finally {
      setLoadingGenreTrackId((prev) => (prev === candidate.sourceId ? null : prev));
    }
  }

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
    playNow(track, capHomeContextQueue(track, contextQueue, AUTOPLAY_MAX_UPCOMING), options);
  }

  function handleRecommendationNotInterested(track: Track) {
    setDismissedRecIds((prev) => {
      const next = new Set(prev);
      next.add(track.id);
      return next;
    });
    removeTrackFromHomeCaches(track.id);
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
          clearHomeRecommendationsCache();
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
    playNow(likedTracks[0]!, capHomeContextQueue(likedTracks[0]!, likedTracks, AUTOPLAY_MAX_UPCOMING));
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
      playNow(
        cached.tracks[0]!,
        capHomeContextQueue(cached.tracks[0]!, cached.tracks, AUTOPLAY_MAX_UPCOMING)
      );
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
      playNow(
        detail.tracks[0]!,
        capHomeContextQueue(detail.tracks[0]!, detail.tracks, AUTOPLAY_MAX_UPCOMING)
      );
    } finally {
      setLoadingPlaylistId((prev) => (prev === playlistId ? null : prev));
    }
  }

  const visibleHistory = historyTracks.slice(0, MAX_SHELF_ITEMS);
  const visibleLikes = likedTracks.slice(0, MAX_SHELF_ITEMS);
  const visiblePlaylists = playlists.slice(0, MAX_SHELF_ITEMS);
  const showRelatedShelf = relatedLoading || relatedTracks.length > 0;
  const communityShelfElement = communityShelf ? (
    <HorizontalShelf
      id="home-shelf-community-trending"
      title={communityShelf.title}
      subtitle={sanitizeShelfSubtitle(communityShelf.subtitle)}
    >
      {communityShelf.tracks.slice(0, MAX_SHELF_ITEMS).map((track) => {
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
            onCardClick={() => handlePlayTrack(track, communityShelf.tracks)}
            onStartRadio={() => {
              startRadio(track);
              showToast(`Đã tạo Radio theo ${track.title}`, { tone: "success" });
            }}
          />
        );
      })}
    </HorizontalShelf>
  ) : null;

  const primaryFeedShelfElement =
    showPrimaryFeedShelf && homeFeed ? (
      <HorizontalShelf
        id="home-shelf-primary"
        title={homeFeed.primaryShelf.title || "Dành cho gu nhạc của bạn"}
        subtitle={sanitizeShelfSubtitle(homeFeed.primaryShelf.subtitle)}
        ariaBusy={homeFeedLoading || refreshingHomeFeed}
        headerExtra={
          <button
            type="button"
            disabled={refreshingHomeFeed || homeFeedLoading}
            onClick={() => void handleRefreshHomeFeed()}
            aria-label={`Làm mới ${homeFeed.primaryShelf.title || "Dành cho gu nhạc của bạn"}`}
            className="apple-press inline-flex min-h-[44px] cursor-pointer items-center gap-1 rounded-lg px-2 text-[13px] font-semibold text-[var(--accent-text)] hover:bg-[var(--fill-subtle)] disabled:opacity-50 min-[900px]:min-h-[28px]"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${refreshingHomeFeed ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            <span>Làm mới</span>
          </button>
        }
      >
        {visiblePrimaryFeedTracks.map((track) => {
          const isCurrent = currentTrack?.id === track.id;
          const isItemPlaying = isCurrent && isPlaying;
          const reasonLabel = homeFeed.primaryShelf.reasonByTrackId?.[track.id]?.label;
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
              onCardClick={() => {
                clearRecommendationImpression(track.id);
                handlePlayTrack(track, visiblePrimaryFeedTracks, {
                  origin: "suggestion",
                  reasonTitle: reasonLabel,
                });
              }}
              onStartRadio={() => {
                startRadio(track);
                showToast(`Đã tạo Radio theo ${track.title}`, { tone: "success" });
              }}
              onNotInterested={() => handleRecommendationNotInterested(track)}
            />
          );
        })}
      </HorizontalShelf>
    ) : null;

  const albumsShelfElement =
    homeAlbums.length > 0 ? (
      <HorizontalShelf
        id="home-shelf-artist-albums"
        title={albumsShelfTitle}
        actionLabel="Khám phá"
        onAction={onOpenExplore}
      >
        {homeAlbums.map((album) => (
          <ShelfCard
            key={`home-alb-${album.id}`}
            artwork={
              album.thumbnailUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={album.thumbnailUrl}
                  alt={`Ảnh bìa ${album.title}`}
                  loading="lazy"
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center text-[var(--label-2)]">
                  <Disc3 className="h-10 w-10" aria-hidden="true" />
                </div>
              )
            }
            title={album.title}
            subtitle={album.subtitle}
            isLoadingPlay={loadingAlbumId === album.id}
            cardAriaLabel={`Mở album ${album.title}`}
            playAriaLabel={`Phát album ${album.title}`}
            onCardClick={() =>
              onOpenCollection({ kind: "album", id: album.id, title: album.title })
            }
            onPlayClick={() => void handlePlayCollection("album", album.id)}
          />
        ))}
      </HorizontalShelf>
    ) : null;

  const renderExploreShelfItems = (shelf: ExploreShelf, keyPrefix: string) =>
    shelf.items.slice(0, MAX_SHELF_ITEMS).map((item) => {
      if (item.kind === "track") {
        const track = item.track;
        const isCurrent =
          currentTrack?.sourceType === "youtube" && currentTrack.sourceId === track.sourceId;
        const isItemPlaying = isCurrent && isPlaying;
        return (
          <ShelfCard
            key={`${keyPrefix}-tr-${shelf.id}-${track.sourceId}`}
            artwork={
              track.thumbnailUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={track.thumbnailUrl}
                  alt={`Ảnh bìa ${track.title}`}
                  loading="lazy"
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center text-[var(--label-2)]">
                  <Disc3 className="h-10 w-10" aria-hidden="true" />
                </div>
              )
            }
            title={track.title}
            subtitle={track.artist}
            isCurrent={isCurrent}
            isPlaying={isItemPlaying}
            isLoadingPlay={loadingGenreTrackId === track.sourceId}
            cardAriaLabel={isItemPlaying ? `Tạm dừng ${track.title}` : `Phát ${track.title}`}
            onCardClick={() => void handlePlayGenreCandidate(track)}
            onStartRadio={() => void handleStartRadioFromCandidate(track)}
          />
        );
      }
      const collection = item.collection;
      return (
        <ShelfCard
          key={`${keyPrefix}-col-${shelf.id}-${collection.kind}-${collection.id}`}
          artwork={
            collection.thumbnailUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={collection.thumbnailUrl}
                alt={`Ảnh bìa ${collection.title}`}
                loading="lazy"
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-[var(--label-2)]">
                <Disc3 className="h-10 w-10" aria-hidden="true" />
              </div>
            )
          }
          title={collection.title}
          subtitle={collection.subtitle}
          isLoadingPlay={loadingAlbumId === collection.id}
          cardAriaLabel={`Mở ${collection.kind === "album" ? "album" : "playlist"} ${collection.title}`}
          playAriaLabel={`Phát ${collection.kind === "album" ? "album" : "playlist"} ${collection.title}`}
          onCardClick={() =>
            onOpenCollection({
              kind: collection.kind,
              id: collection.id,
              title: collection.title,
            })
          }
          onPlayClick={() => void handlePlayCollection(collection.kind, collection.id)}
        />
      );
    });

  const genreShelvesElements = visibleGenreShelves.map((shelf) => (
    <HorizontalShelf
      key={shelf.id}
      id={`home-shelf-genre-${shelf.id}`}
      title={shelf.title}
      subtitle={sanitizeShelfSubtitle(shelf.subtitle)}
    >
      {renderExploreShelfItems(shelf, "genre")}
    </HorizontalShelf>
  ));

  const regionalShelfElement =
    homeFeed?.regionalShelf && homeFeed.regionalShelf.items.length > 0 ? (
      <HorizontalShelf
        id="home-shelf-regional"
        title={homeFeed.regionalShelf.title}
        subtitle={sanitizeShelfSubtitle(homeFeed.regionalShelf.subtitle)}
        actionLabel="Khám phá"
        onAction={onOpenExplore}
      >
        {renderExploreShelfItems(homeFeed.regionalShelf, "regional")}
      </HorizontalShelf>
    ) : null;

  const visibleMoods = (homeFeed?.moods ?? []).slice(0, 10);
  const moodChipsElement =
    visibleMoods.length > 0 ? (
      <section aria-label="Tâm trạng và thể loại" className="min-w-0 space-y-2.5">
        <h2 className="text-[15px] font-semibold tracking-tight text-[var(--label)]">
          Tâm trạng &amp; thể loại
        </h2>
        <div className="flex flex-wrap gap-2">
          {visibleMoods.map((mood) => (
            <button
              key={`${mood.id}-${mood.params}`}
              type="button"
              onClick={() => {
                useExploreStore.getState().setSelectedMoodParams(mood.params);
                onOpenExplore();
              }}
              className="apple-press inline-flex min-h-[44px] items-center rounded-full border border-[var(--separator)] bg-[var(--bg-cell)] px-4 text-[13px] font-semibold text-[var(--label)] hover:bg-[var(--fill-subtle)] min-[900px]:min-h-[36px]"
            >
              {mood.title}
            </button>
          ))}
        </div>
      </section>
    ) : null;

  const showSkippedBanner = shouldShowSkippedBanner({
    onboardingStatus,
    activityScore: homeFeed ? homeFeed.activityScore : hasAnyContent ? 1 : 0,
    dismissed: skippedBannerDismissed,
  });

  const skippedBannerElement = showSkippedBanner ? (
    <section
      aria-label="Nhắc chọn gu âm nhạc"
      className="flex flex-col justify-between gap-3 rounded-2xl border border-[var(--separator)] bg-[var(--bg-cell)] p-4 sm:flex-row sm:items-center sm:p-5"
    >
      <div className="flex min-w-0 items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--fill-subtle)] text-[var(--accent-text)]">
          <Sparkles className="h-5 w-5" aria-hidden="true" />
        </div>
        <div className="min-w-0">
          <p className="text-[15px] font-semibold text-[var(--label)]">
            Cá nhân hóa Trang chủ theo gu của bạn
          </p>
          <p className="mt-0.5 text-[13px] leading-relaxed text-[var(--label-2)]">
            Chọn vài nghệ sĩ hoặc thể loại yêu thích để MuSound gợi ý nhạc sát gu hơn ngay từ hôm nay.
          </p>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          onClick={() =>
            handleSkippedBannerAction("open_wizard", {
              onDismiss: onDismissSkippedBanner,
              onOpenWizard: onOpenOnboarding,
            })
          }
          className="apple-press inline-flex min-h-[44px] items-center justify-center rounded-xl px-4 text-[14px] font-semibold text-white hover:opacity-95 min-[900px]:min-h-[36px]"
          style={{ backgroundColor: "var(--accent-fill)" }}
        >
          Chọn gu ngay
        </button>
        <button
          type="button"
          aria-label="Đóng nhắc chọn gu"
          onClick={() =>
            handleSkippedBannerAction("dismiss", {
              onDismiss: onDismissSkippedBanner,
              onOpenWizard: onOpenOnboarding,
            })
          }
          className="apple-press flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-[var(--separator)] bg-[var(--bg-grouped)] text-[var(--label-2)] hover:bg-[var(--fill-subtle)] hover:text-[var(--label)] min-[900px]:h-9 min-[900px]:w-9 min-[900px]:min-h-[36px] min-[900px]:min-w-[36px]"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </section>
  ) : null;

  const hasColdStartShelves = Boolean(
    primaryFeedShelfElement ||
      albumsShelfElement ||
      genreShelvesElements.length > 0 ||
      communityShelfElement ||
      regionalShelfElement
  );
  const showErrorFallback = shouldShowColdStartErrorFallback({
    hasAnyContent,
    allLoaded,
    homeFeedLoading,
    hasColdStartShelves,
    failedHomeFeed: failedHomeFeedKey === homeFeedCacheKey,
  });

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

        <MobileAccountButton initial={initial} onClick={onOpenAccount} />
      </header>

      {!hasAnyContent && !allLoaded ? (
        <HomeSkeleton />
      ) : !hasAnyContent && allLoaded && homeFeedLoading && !hasColdStartShelves ? (
        <HomeSkeleton />
      ) : !hasAnyContent && allLoaded && (hasColdStartShelves || visibleMoods.length > 0) ? (
        <>
          {skippedBannerElement}
          {primaryFeedShelfElement}
          {!hasTasteProfile ? communityShelfElement : null}
          {!hasTasteProfile ? regionalShelfElement : null}
          {albumsShelfElement}
          {genreShelvesElements}
          {hasTasteProfile ? communityShelfElement : null}
          {hasTasteProfile ? regionalShelfElement : null}
          {moodChipsElement}
        </>
      ) : showErrorFallback ? (
        <>
          {skippedBannerElement}
          <section
            aria-label="Không thể tải gợi ý"
            className="mx-auto max-w-xl rounded-2xl border border-[var(--separator)] bg-[var(--bg-cell)] p-8 text-center"
          >
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--fill-subtle)] text-[var(--accent-text)]">
              <Disc3 className="h-7 w-7" aria-hidden="true" />
            </div>
            <h2 className="mt-4 text-[20px] font-bold tracking-tight text-[var(--label)]">
              Chưa tải được gợi ý cho bạn
            </h2>
            <p className="mt-2 text-[14px] leading-relaxed text-[var(--label-2)]">
              Kết nối tới nguồn nhạc tạm thời gián đoạn. Bạn có thể thử lại hoặc duyệt mục Khám phá và Tìm kiếm.
            </p>
            <div className="mt-6 flex flex-col justify-center gap-3 sm:flex-row">
              <button
                type="button"
                onClick={() => void handleRetryHomeFeed()}
                className="apple-press inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-5 text-[15px] font-semibold text-white hover:opacity-95 min-[900px]:min-h-[40px]"
                style={{ backgroundColor: "var(--accent-fill)" }}
              >
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                <span>Thử lại</span>
              </button>
              <button
                type="button"
                onClick={onOpenExplore}
                className="apple-press inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-[var(--separator)] bg-[var(--fill-subtle)] px-5 text-[15px] font-semibold text-[var(--label)] hover:opacity-90 min-[900px]:min-h-[40px]"
              >
                <Compass className="h-4 w-4" aria-hidden="true" />
                <span>Khám phá</span>
              </button>
              <button
                type="button"
                onClick={onExploreSearch}
                className="apple-press inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-[var(--separator)] bg-[var(--bg-grouped)] px-5 text-[15px] font-semibold text-[var(--label)] hover:bg-[var(--fill-subtle)] min-[900px]:min-h-[40px]"
              >
                <Search className="h-4 w-4" aria-hidden="true" />
                <span>Tìm kiếm</span>
              </button>
            </div>
          </section>
        </>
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
              onClick={onOpenExplore}
              className="apple-press inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-5 text-[15px] font-semibold text-white hover:opacity-95 min-[900px]:min-h-[40px]"
              style={{ backgroundColor: "var(--accent-fill)" }}
            >
              <Compass className="h-4 w-4" aria-hidden="true" />
              <span>Khám phá ngay</span>
            </button>
            <button
              type="button"
              onClick={onExploreSearch}
              className="apple-press inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-[var(--separator)] bg-[var(--fill-subtle)] px-5 text-[15px] font-semibold text-[var(--label)] hover:opacity-90 min-[900px]:min-h-[40px]"
            >
              <Search className="h-4 w-4" aria-hidden="true" />
              <span>Tìm kiếm</span>
            </button>
            <button
              type="button"
              onClick={onOpenLibrary}
              className="apple-press inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-[var(--separator)] bg-[var(--bg-grouped)] px-5 text-[15px] font-semibold text-[var(--label)] hover:bg-[var(--fill-subtle)] min-[900px]:min-h-[40px]"
            >
              <span>Mở Thư viện</span>
            </button>
          </div>
        </section>
      ) : (
        <>
          {skippedBannerElement}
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

          {primaryFeedShelfElement ? (
            primaryFeedShelfElement
          ) : showRelatedShelf ? (
            <HorizontalShelf
              id="home-shelf-recommended"
              title="Khám phá mới cho bạn"
              ariaBusy={relatedLoading || refreshingRecs}
              headerExtra={
                seedKey ? (
                  <button
                    type="button"
                    disabled={refreshingRecs || relatedLoading}
                    onClick={() => void handleRefreshRecommendations()}
                    aria-label="Làm mới Khám phá mới cho bạn"
                    className="apple-press inline-flex min-h-[44px] cursor-pointer items-center gap-1 rounded-lg px-2 text-[13px] font-semibold text-[var(--accent-text)] hover:bg-[var(--fill-subtle)] disabled:opacity-50 min-[900px]:min-h-[28px]"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${refreshingRecs ? "animate-spin" : ""}`}
                      aria-hidden="true"
                    />
                    <span>Làm mới</span>
                  </button>
                ) : null
              }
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
                        onStartRadio={() => {
                          startRadio(track);
                          showToast(`Đã tạo Radio theo ${track.title}`, { tone: "success" });
                        }}
                        onNotInterested={() => handleRecommendationNotInterested(track)}
                      />
                    );
                  })}
            </HorizontalShelf>
          ) : null}

          {communityShelfElement}

          {albumsShelfElement}

          {genreShelvesElements}

          {regionalShelfElement}

          {moodChipsElement}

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
