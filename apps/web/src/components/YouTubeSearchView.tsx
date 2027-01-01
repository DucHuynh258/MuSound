"use client";

import {
  type ExternalCollectionKind,
  type SearchCandidate,
  type SearchCollectionCandidate,
  type SearchFilterType,
  type SearchSource,
  extractYouTubePlaylistId,
  extractYouTubeVideoId,
} from "@musound/shared";
import {
  AlertCircle,
  BookmarkPlus,
  Check,
  Clock,
  Disc3,
  Download,
  Heart,
  Link2,
  ListEnd,
  ListPlus,
  Loader2,
  Pause,
  Play,
  Radio,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { type FormEvent, type KeyboardEvent as ReactKeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import { usePagination } from "../hooks/usePagination";
import { ApiError, importExternalCollection } from "../lib/api";
import { primeAudioPlayback } from "../lib/audioGestureUnlock";
import { desktopBridge } from "../lib/desktopBridge";
import { formatDuration } from "../lib/format";
import { paginate } from "../lib/pagination";
import { useExploreStore } from "../store/exploreStore";
import { useLibraryStore } from "../store/libraryStore";
import { useOfflineStore } from "../store/offlineStore";
import { usePlayerStore } from "../store/playerStore";
import { usePlaylistsStore } from "../store/playlistsStore";
import { usePreferencesStore } from "../store/preferencesStore";
import { findYouTubeTrackBySourceId, useSearchStore } from "../store/searchStore";
import { useToastStore } from "../store/toastStore";
import { useTracksStore } from "../store/tracksStore";
import { ImportYouTubePlaylistDialog } from "./ImportYouTubePlaylistDialog";
import { LikeButton } from "./LikeButton";
import { MobileAccountButton } from "./MobileAccountButton";
import { OfflineDownloadButton } from "./OfflineDownloadButton";
import { Pager } from "./Pager";
import { PlayingEqualizer } from "./PlayingEqualizer";
import { PlaylistPickerButton } from "./PlaylistPickerButton";

const SEARCH_RESULTS_PAGE_SIZE = 20;

type CandidateActionKind = "play" | "like" | "offline" | "next" | "end" | "radio";

const SOURCE_OPTIONS: readonly { id: SearchSource; label: string }[] = [
  { id: "ytmusic", label: "YouTube Music" },
  { id: "youtube", label: "YouTube" },
];

const YTMUSIC_TYPE_OPTIONS: readonly { id: SearchFilterType; label: string }[] = [
  { id: "song", label: "Bài hát" },
  { id: "album", label: "Album" },
  { id: "playlist", label: "Playlist" },
  { id: "video", label: "Video nhạc" },
];

function CandidateThumbnail({
  url,
  title,
  isCurrent,
  isRowPlaying,
  isLoading,
}: {
  url: string | null;
  title: string;
  isCurrent: boolean;
  isRowPlaying: boolean;
  isLoading: boolean;
}) {
  const [failed, setFailed] = useState(false);

  return (
    <div className="relative flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-[var(--separator)] bg-[var(--bg-grouped)]">
      {!url || failed ? (
        <Disc3 className="h-5 w-5 text-[var(--label-2)]" aria-hidden="true" />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={url}
          alt={`Ảnh bìa ${title}`}
          onError={() => setFailed(true)}
          className="h-full w-full object-cover"
          loading="lazy"
        />
      )}

      <span
        aria-hidden="true"
        className={`apple-transition-fade absolute inset-0 flex items-center justify-center bg-black/50 text-white ${
          isLoading || isCurrent
            ? "opacity-100"
            : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"
        }`}
      >
        {isLoading ? (
          <Disc3 className="h-4 w-4 animate-spin" />
        ) : isRowPlaying ? (
          <>
            <PlayingEqualizer
              isPlaying
              theme="immersive"
              className="group-hover:hidden group-focus-within:hidden"
            />
            <Pause className="hidden h-4 w-4 fill-current group-hover:block group-focus-within:block" />
          </>
        ) : (
          <Play className="h-4 w-4 translate-x-[0.5px] fill-current" />
        )}
      </span>
    </div>
  );
}

interface YouTubeSearchViewProps {
  initial?: string;
  onOpenAccount?: () => void;
  onOpenPlaylist?: (playlistId: string) => void;
  onOpenCollection?: (collection: {
    kind: ExternalCollectionKind;
    id: string;
    title?: string;
  }) => void;
}

export function YouTubeSearchView({
  initial,
  onOpenAccount,
  onOpenPlaylist,
  onOpenCollection,
}: YouTubeSearchViewProps = {}) {
  const {
    query,
    source,
    filterType,
    candidates,
    collections,
    suggestions,
    loadingSuggestions,
    hasSearched,
    searching,
    resolvingUrl,
    resolvingSourceIds,
    resolvedTracksBySourceId,
    error,
    setQuery,
    setSource,
    setFilterType,
    loadSuggestions,
    clearSuggestions,
    search,
    resolveCandidate,
    resolveUrl,
    clearError,
  } = useSearchStore();

  const recentSearches = usePreferencesStore((state) => state.recentSearches);
  const addRecentSearch = usePreferencesStore((state) => state.addRecentSearch);
  const removeRecentSearch = usePreferencesStore((state) => state.removeRecentSearch);
  const clearRecentSearches = usePreferencesStore((state) => state.clearRecentSearches);

  const loadCollectionDetail = useExploreStore((state) => state.loadCollectionDetail);
  const loadPlaylists = usePlaylistsStore((state) => state.loadPlaylists);

  const tracks = useTracksStore((state) => state.tracks);
  const likedTracks = useLibraryStore((state) => state.likedTracks);
  const historyTracks = useLibraryStore((state) => state.historyTracks);
  const offlineStatusesById = useOfflineStore((state) => state.statusesById);

  const currentTrack = usePlayerStore((state) => state.currentTrack);
  const queue = usePlayerStore((state) => state.queue);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const playTrack = usePlayerStore((state) => state.playTrack);
  const playNow = usePlayerStore((state) => state.playNow);
  const togglePlayPause = usePlayerStore((state) => state.togglePlayPause);
  const playNext = usePlayerStore((state) => state.playNext);
  const enqueue = usePlayerStore((state) => state.enqueue);
  const startRadio = usePlayerStore((state) => state.startRadio);

  const [showImportDialog, setShowImportDialog] = useState(false);
  const [isDesktop, setIsDesktop] = useState(false);
  const [inputFocused, setInputFocused] = useState(false);
  const [activeDropdownIndex, setActiveDropdownIndex] = useState(-1);
  const [pendingActionByKey, setPendingActionByKey] = useState<Record<string, boolean>>({});
  const [pendingCollectionId, setPendingCollectionId] = useState<string | null>(null);
  const [savingCollectionId, setSavingCollectionId] = useState<string | null>(null);
  const [queuedFeedback, setQueuedFeedback] = useState<{
    sourceId: string;
    kind: "next" | "end";
  } | null>(null);

  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchBoxRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setIsDesktop(desktopBridge.isDesktop());
  }, []);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current) {
        clearTimeout(feedbackTimerRef.current);
      }
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!inputFocused) {
      return;
    }
    const handlePointerDown = (event: PointerEvent) => {
      if (!searchBoxRef.current?.contains(event.target as Node)) {
        setInputFocused(false);
        setActiveDropdownIndex(-1);
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [inputFocused]);

  const detectedVideoId = extractYouTubeVideoId(query);
  const detectedPlaylistId = extractYouTubePlaylistId(query);
  const isPlaylistOnlyUrl = Boolean(detectedPlaylistId && !detectedVideoId);
  const isUrlInput = Boolean(detectedVideoId || detectedPlaylistId);
  const isSubmitting = searching || resolvingUrl;
  const isCollectionMode = source === "ytmusic" && (filterType === "album" || filterType === "playlist");
  const paging = usePagination(candidates.length, SEARCH_RESULTS_PAGE_SIZE);
  const { pageItems: pagedCandidates } = useMemo(
    () => paginate(candidates, paging.page, SEARCH_RESULTS_PAGE_SIZE),
    [candidates, paging.page]
  );

  const trimmedQuery = query.trim();
  const showRecentDropdown =
    inputFocused && trimmedQuery.length === 0 && recentSearches.length > 0;
  const showSuggestionsDropdown =
    inputFocused &&
    !isUrlInput &&
    trimmedQuery.length >= 2 &&
    (suggestions.length > 0 || loadingSuggestions);
  const dropdownItems = showRecentDropdown ? recentSearches : showSuggestionsDropdown ? suggestions : [];

  useEffect(() => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    if (!inputFocused || isUrlInput || trimmedQuery.length < 2) {
      if (trimmedQuery.length < 2) {
        clearSuggestions();
      }
      return;
    }
    debounceTimerRef.current = setTimeout(() => {
      void loadSuggestions(trimmedQuery);
    }, 220);
    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, [trimmedQuery, source, inputFocused, isUrlInput, loadSuggestions, clearSuggestions]);

  function setActionPending(sourceId: string, kind: CandidateActionKind, active: boolean) {
    const key = `${sourceId}:${kind}`;
    setPendingActionByKey((prev) => {
      if (Boolean(prev[key]) === active) {
        return prev;
      }
      if (!active) {
        const next = { ...prev };
        delete next[key];
        return next;
      }
      return { ...prev, [key]: true };
    });
  }

  function isActionPending(sourceId: string, kind: CandidateActionKind): boolean {
    return Boolean(pendingActionByKey[`${sourceId}:${kind}`]);
  }

  function flashQueuedFeedback(sourceId: string, kind: "next" | "end") {
    setQueuedFeedback({ sourceId, kind });
    if (feedbackTimerRef.current) {
      clearTimeout(feedbackTimerRef.current);
    }
    feedbackTimerRef.current = setTimeout(() => {
      setQueuedFeedback(null);
    }, 1500);
  }

  async function executeSearch(rawText: string) {
    clearError();
    clearSuggestions();
    setInputFocused(false);
    setActiveDropdownIndex(-1);

    const trimmed = rawText.trim();
    if (!trimmed) {
      await search(rawText);
      return;
    }

    if (extractYouTubeVideoId(trimmed)) {
      primeAudioPlayback({ forceWhenPaused: true });
      try {
        const track = await resolveUrl(trimmed, null);
        playTrack(track);
      } catch {
        // Error state is managed by searchStore
      }
      return;
    }

    if (extractYouTubePlaylistId(trimmed)) {
      setShowImportDialog(true);
      return;
    }

    addRecentSearch(trimmed);
    paging.setPage(1);
    await search(trimmed);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (activeDropdownIndex >= 0 && activeDropdownIndex < dropdownItems.length) {
      const selected = dropdownItems[activeDropdownIndex]!;
      setQuery(selected);
      await executeSearch(selected);
      return;
    }
    await executeSearch(query);
  }

  function handleInputKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (dropdownItems.length === 0) {
      if (event.key === "Escape") {
        setInputFocused(false);
      }
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveDropdownIndex((prev) => (prev + 1) % dropdownItems.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveDropdownIndex((prev) => (prev <= 0 ? dropdownItems.length - 1 : prev - 1));
    } else if (event.key === "Escape") {
      setInputFocused(false);
      setActiveDropdownIndex(-1);
    }
  }

  async function handlePlayCandidate(candidate: SearchCandidate) {
    if (
      currentTrack?.sourceType === "youtube" &&
      currentTrack.sourceId === candidate.sourceId
    ) {
      togglePlayPause();
      return;
    }

    primeAudioPlayback({ forceWhenPaused: true });
    setActionPending(candidate.sourceId, "play", true);
    try {
      const track = await resolveCandidate(candidate);
      playTrack(track);
    } catch {
      useToastStore
        .getState()
        .showToast("Không thể mở bài hát YouTube này", { tone: "error" });
    } finally {
      setActionPending(candidate.sourceId, "play", false);
    }
  }

  async function handleStartRadioCandidate(candidate: SearchCandidate) {
    primeAudioPlayback({ forceWhenPaused: true });
    setActionPending(candidate.sourceId, "radio", true);
    try {
      const track = await resolveCandidate(candidate);
      startRadio(track);
      useToastStore
        .getState()
        .showToast(`Đã tạo Radio theo ${track.title}`, { tone: "success" });
    } catch {
      useToastStore
        .getState()
        .showToast("Không thể tạo Radio từ bài hát này", { tone: "error" });
    } finally {
      setActionPending(candidate.sourceId, "radio", false);
    }
  }

  async function handleLikeUnresolvedCandidate(candidate: SearchCandidate) {
    setActionPending(candidate.sourceId, "like", true);
    try {
      const track = await resolveCandidate(candidate);
      const libraryState = useLibraryStore.getState();
      if (!libraryState.likedIds.has(track.id)) {
        await libraryState.toggleLike(track);
        const afterState = useLibraryStore.getState();
        if (afterState.likesError && !afterState.likedIds.has(track.id)) {
          useToastStore
            .getState()
            .showToast("Không thể cập nhật Yêu thích", { tone: "error" });
        } else if (afterState.likedIds.has(track.id)) {
          useToastStore.getState().showToast("Đã thêm vào Yêu thích", { tone: "success" });
        }
      } else {
        useToastStore.getState().showToast("Bài hát đã có trong Yêu thích");
      }
    } catch {
      useToastStore
        .getState()
        .showToast("Không thể mở bài hát YouTube này", { tone: "error" });
    } finally {
      setActionPending(candidate.sourceId, "like", false);
    }
  }

  async function handleDownloadUnresolvedCandidate(candidate: SearchCandidate) {
    setActionPending(candidate.sourceId, "offline", true);
    try {
      const track = await resolveCandidate(candidate);
      const offlineState = useOfflineStore.getState();
      const existingStatus = offlineState.statusesById[track.id];
      if (existingStatus === "saved") {
        useToastStore.getState().showToast("Bài hát đã được lưu offline");
        return;
      }
      if (existingStatus === "downloading") {
        useToastStore.getState().showToast(`Đang tải offline "${track.title}"`);
        return;
      }
      useToastStore.getState().showToast(`Đang tải offline "${track.title}"`);
      const ok = await offlineState.saveTrackOffline(track);
      if (ok) {
        useToastStore.getState().showToast("Đã lưu nghe offline", { tone: "success" });
      } else if (useOfflineStore.getState().statusesById[track.id] === "error") {
        useToastStore.getState().showToast("Lưu offline thất bại", { tone: "error" });
      }
    } catch {
      useToastStore
        .getState()
        .showToast("Không thể mở bài hát YouTube này", { tone: "error" });
    } finally {
      setActionPending(candidate.sourceId, "offline", false);
    }
  }

  async function handleQueueCandidate(candidate: SearchCandidate, kind: "next" | "end") {
    setActionPending(candidate.sourceId, kind, true);
    try {
      const track = await resolveCandidate(candidate);
      if (kind === "next") {
        playNext(track);
        useToastStore.getState().showToast("Đã thêm vào phát tiếp theo");
      } else {
        enqueue(track);
        useToastStore.getState().showToast("Đã thêm vào hàng đợi");
      }
      flashQueuedFeedback(candidate.sourceId, kind);
    } catch {
      useToastStore
        .getState()
        .showToast("Không thể mở bài hát YouTube này", { tone: "error" });
    } finally {
      setActionPending(candidate.sourceId, kind, false);
    }
  }

  async function handleQuickPlayCollection(col: SearchCollectionCandidate) {
    if (pendingCollectionId === col.id) {
      return;
    }
    setPendingCollectionId(col.id);
    try {
      const detail = await loadCollectionDetail(col.kind, col.id);
      if (!detail || detail.tracks.length === 0) {
        useToastStore.getState().showToast("Bộ sưu tập này chưa có bài hát nào");
        return;
      }
      const firstTrack = await resolveCandidate(detail.tracks[0]!);
      playNow(firstTrack);
      for (const candidate of detail.tracks.slice(1, 10)) {
        try {
          const next = await resolveCandidate(candidate);
          enqueue(next);
        } catch {
          // Skip unavailable tracks
        }
      }
    } catch {
      useToastStore.getState().showToast("Không thể phát bộ sưu tập này", { tone: "error" });
    } finally {
      setPendingCollectionId((prev) => (prev === col.id ? null : prev));
    }
  }

  async function handleQuickSaveCollection(col: SearchCollectionCandidate) {
    if (savingCollectionId === col.id) {
      return;
    }
    setSavingCollectionId(col.id);
    try {
      const res = await importExternalCollection({ kind: col.kind, id: col.id });
      void loadPlaylists();
      useToastStore.getState().showToast(`Đã lưu "${res.playlist.name}" vào Thư viện`, {
        tone: "success",
        action: onOpenPlaylist
          ? {
              label: "Mở playlist",
              onAction: () => onOpenPlaylist(res.playlist.id),
            }
          : undefined,
      });
    } catch (err) {
      useToastStore
        .getState()
        .showToast(
          err instanceof ApiError ? err.message : "Không thể lưu vào Thư viện",
          { tone: "error" }
        );
    } finally {
      setSavingCollectionId((prev) => (prev === col.id ? null : prev));
    }
  }

  return (
    <section aria-label="Tìm kiếm và mở link YouTube" className="space-y-6">
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[28px] font-bold tracking-tight text-[var(--label)]">Tìm kiếm</h1>
          <p className="mt-1 text-[14px] text-[var(--label-2)]">
            Tìm nhạc chuẩn trên YouTube Music, chuyển sang YouTube cho remix/live/nonstop hoặc dán link trực tiếp.
          </p>
        </div>
        {initial && onOpenAccount ? (
          <MobileAccountButton initial={initial} onClick={onOpenAccount} />
        ) : null}
      </header>

      <div className="space-y-3 rounded-2xl border border-[var(--separator)] bg-[var(--bg-cell)] p-4 sm:p-5">
        <div ref={searchBoxRef} className="relative">
          <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-3 sm:flex-row">
            <div className="relative flex-1">
              <Search
                className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--label-2)]"
                aria-hidden="true"
              />
              <input
                id="musound-search-input"
                data-search-input="true"
                type="search"
                value={query}
                autoComplete="off"
                onFocus={() => {
                  setInputFocused(true);
                  setActiveDropdownIndex(-1);
                }}
                onKeyDown={handleInputKeyDown}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setActiveDropdownIndex(-1);
                  if (error) {
                    clearError();
                  }
                }}
                placeholder="Nhập tên bài hát, nghệ sĩ hoặc dán link YouTube..."
                aria-label="Tìm bài hát hoặc dán đường dẫn YouTube"
                aria-expanded={showRecentDropdown || showSuggestionsDropdown}
                disabled={isSubmitting}
                className="min-h-[44px] w-full rounded-xl border border-[var(--separator)] bg-[var(--bg-grouped)] pl-10 pr-12 text-[16px] text-[var(--label)] placeholder:text-[var(--label-2)] min-[900px]:min-h-[40px] min-[900px]:text-[15px]"
              />
              {query ? (
                <button
                  type="button"
                  onClick={() => {
                    setQuery("");
                    clearError();
                    clearSuggestions();
                    setActiveDropdownIndex(-1);
                  }}
                  aria-label="Xóa từ khóa tìm kiếm"
                  className="apple-press absolute right-0.5 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-lg text-[var(--label-2)] hover:bg-[var(--fill-subtle)] hover:text-[var(--label)] min-[900px]:right-1 min-[900px]:h-9 min-[900px]:w-9"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              ) : null}
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="apple-press flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-xl px-5 text-[15px] font-semibold text-white hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-60 min-[900px]:min-h-[40px]"
              style={{ backgroundColor: "var(--accent-fill)" }}
            >
              {isSubmitting ? (
                <>
                  <Disc3 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>{detectedVideoId ? "Đang mở link..." : "Đang tìm..."}</span>
                </>
              ) : detectedVideoId ? (
                <>
                  <Link2 className="h-4 w-4" aria-hidden="true" />
                  <span>Phát từ link</span>
                </>
              ) : isPlaylistOnlyUrl ? (
                <>
                  <ListPlus className="h-4 w-4" aria-hidden="true" />
                  <span>Nhập playlist</span>
                </>
              ) : (
                <>
                  <Search className="h-4 w-4" aria-hidden="true" />
                  <span>Tìm kiếm</span>
                </>
              )}
            </button>
          </form>

          {/* Recent searches dropdown */}
          {showRecentDropdown ? (
            <div
              role="listbox"
              aria-label="Tìm kiếm gần đây"
              className="apple-glass absolute left-0 right-0 top-full z-30 mt-2 overflow-hidden rounded-2xl border border-[var(--separator)] p-2 shadow-xl"
            >
              <div className="flex items-center justify-between px-2.5 pb-1.5 pt-0.5">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-[var(--label-2)]">
                  Tìm kiếm gần đây
                </span>
                <button
                  type="button"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={clearRecentSearches}
                  className="apple-press inline-flex min-h-[28px] cursor-pointer items-center gap-1 rounded-lg px-2 text-[12px] font-semibold text-[var(--accent-text)] hover:bg-[var(--fill-subtle)]"
                >
                  <Trash2 className="h-3 w-3" aria-hidden="true" />
                  <span>Xóa tất cả</span>
                </button>
              </div>
              <ul className="space-y-0.5">
                {recentSearches.map((item, idx) => {
                  const isHighlighted = idx === activeDropdownIndex;
                  return (
                    <li
                      key={item}
                      role="option"
                      aria-selected={isHighlighted}
                      className="flex items-center justify-between gap-2 rounded-xl px-2 py-1"
                      style={{
                        backgroundColor: isHighlighted ? "var(--fill-subtle)" : undefined,
                      }}
                    >
                      <button
                        type="button"
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => {
                          setQuery(item);
                          void executeSearch(item);
                        }}
                        className="flex min-h-[38px] min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left text-[14px] text-[var(--label)]"
                      >
                        <Clock className="h-4 w-4 shrink-0 text-[var(--label-2)]" aria-hidden="true" />
                        <span className="truncate">{item}</span>
                      </button>
                      <button
                        type="button"
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => removeRecentSearch(item)}
                        aria-label={`Xóa "${item}" khỏi lịch sử tìm kiếm`}
                        className="apple-press flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-[var(--label-2)] hover:bg-[var(--bg-cell)] hover:text-[var(--label)]"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}

          {/* Autocomplete suggestions dropdown */}
          {showSuggestionsDropdown ? (
            <div
              role="listbox"
              aria-label="Gợi ý tìm kiếm"
              className="apple-glass absolute left-0 right-0 top-full z-30 mt-2 overflow-hidden rounded-2xl border border-[var(--separator)] p-2 shadow-xl"
            >
              {loadingSuggestions && suggestions.length === 0 ? (
                <div className="flex items-center gap-2 px-3 py-2.5 text-[13px] text-[var(--label-2)]">
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>Đang gợi ý...</span>
                </div>
              ) : (
                <ul className="space-y-0.5">
                  {suggestions.map((item, idx) => {
                    const isHighlighted = idx === activeDropdownIndex;
                    return (
                      <li
                        key={item}
                        role="option"
                        aria-selected={isHighlighted}
                        className="rounded-xl"
                        style={{
                          backgroundColor: isHighlighted ? "var(--fill-subtle)" : undefined,
                        }}
                      >
                        <button
                          type="button"
                          onMouseDown={(event) => event.preventDefault()}
                          onClick={() => {
                            setQuery(item);
                            void executeSearch(item);
                          }}
                          className="flex min-h-[40px] w-full cursor-pointer items-center gap-2.5 rounded-xl px-2.5 text-left text-[14px] text-[var(--label)] hover:bg-[var(--fill-subtle)]"
                        >
                          <Search className="h-4 w-4 shrink-0 text-[var(--label-2)]" aria-hidden="true" />
                          <span className="truncate">{item}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          ) : null}
        </div>

        {/* Source Segmented Toggle + Type Filter Pills */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div
            role="tablist"
            aria-label="Nguồn tìm kiếm"
            className="inline-flex rounded-xl bg-[var(--fill-subtle)] p-1"
          >
            {SOURCE_OPTIONS.map((opt) => {
              const isSelected = source === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => setSource(opt.id)}
                  className="apple-press-subtle min-h-[38px] cursor-pointer rounded-lg px-3.5 text-[13px] transition-colors min-[900px]:min-h-[32px]"
                  style={{
                    backgroundColor: isSelected ? "var(--bg-cell)" : "transparent",
                    color: isSelected ? "var(--label)" : "var(--label-2)",
                    fontWeight: isSelected ? 600 : 500,
                  }}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {source === "ytmusic" ? (
            <div
              role="group"
              aria-label="Lọc loại nội dung"
              className="flex flex-wrap items-center gap-1.5"
            >
              {YTMUSIC_TYPE_OPTIONS.map((opt) => {
                const isActive = filterType === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setFilterType(opt.id)}
                    aria-pressed={isActive}
                    className="apple-press min-h-[36px] cursor-pointer rounded-full border px-3 text-[12px] font-semibold transition-colors min-[900px]:min-h-[30px]"
                    style={{
                      backgroundColor: isActive ? "var(--accent-fill)" : "var(--bg-grouped)",
                      borderColor: isActive ? "transparent" : "var(--separator)",
                      color: isActive ? "#ffffff" : "var(--label)",
                    }}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="text-[12px] text-[var(--label-2)]">
              Hiển thị đầy đủ kết quả video (remix, live, cover, nonstop…)
            </p>
          )}
        </div>

        {detectedVideoId ? (
          <p className="flex items-center gap-1.5 text-[13px] text-[var(--label-2)]">
            <Link2 className="h-3.5 w-3.5 shrink-0 text-[var(--accent-text)]" aria-hidden="true" />
            <span>Đã nhận diện đường dẫn YouTube — bấm &ldquo;Phát từ link&rdquo; để nghe ngay.</span>
          </p>
        ) : null}

        {detectedPlaylistId ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--separator)] bg-[var(--bg-grouped)] px-3.5 py-2.5">
            <div className="flex min-w-0 items-center gap-2 text-[13px] text-[var(--label)]">
              <ListPlus
                className="h-4 w-4 shrink-0 text-[var(--accent-text)]"
                aria-hidden="true"
              />
              <span>
                Phát hiện đường dẫn playlist YouTube — bạn có thể nhập cả danh sách vào thư viện.
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowImportDialog(true)}
              className="apple-press flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-lg bg-[var(--fill-subtle)] px-3 text-[13px] font-semibold text-[var(--accent-text)] hover:opacity-85 min-[900px]:min-h-[32px]"
            >
              <span>Nhập playlist</span>
            </button>
          </div>
        ) : null}

        {error ? (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 rounded-xl border px-3.5 py-3 text-[14px]"
            style={{
              backgroundColor: "var(--danger-bg)",
              borderColor: "var(--danger-border)",
              color: "var(--danger-text)",
            }}
          >
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
            <button
              type="button"
              onClick={() => void search(query)}
              className="apple-press min-h-[44px] shrink-0 rounded-lg px-3 text-[13px] font-semibold underline underline-offset-4 min-[900px]:min-h-[36px]"
            >
              Thử lại
            </button>
          </div>
        ) : null}
      </div>

      <section
        ref={paging.containerRef}
        aria-label="Kết quả tìm kiếm"
        className="rounded-2xl border border-[var(--separator)] bg-[var(--bg-cell)]"
      >
        <div className="flex items-center justify-between border-b border-[var(--separator)] px-5 py-4">
          <div>
            <h2 className="text-[17px] font-semibold text-[var(--label)]">
              {source === "youtube" ? "Kết quả YouTube" : "Kết quả YouTube Music"}
            </h2>
            <p className="mt-0.5 text-[13px] text-[var(--label-2)]">
              {searching
                ? "Đang tìm kiếm..."
                : hasSearched
                  ? isCollectionMode
                    ? `${collections.length} ${filterType === "album" ? "album" : "playlist"}`
                    : `${candidates.length} kết quả`
                  : "Kết quả tìm kiếm sẽ hiển thị tại đây"}
            </p>
          </div>
        </div>

        {searching && candidates.length === 0 && collections.length === 0 ? (
          <div className="flex items-center gap-3 px-5 py-8 text-[14px] text-[var(--label-2)]">
            <Disc3 className="h-4 w-4 animate-spin" aria-hidden="true" />
            <span>Đang tìm kết quả phù hợp...</span>
          </div>
        ) : !hasSearched ? (
          <div className="px-5 py-8 text-center">
            <p className="text-[15px] font-medium text-[var(--label)]">
              Khám phá và nghe nhạc không quảng cáo
            </p>
            <p className="mt-1 text-[14px] text-[var(--label-2)]">
              Nhập tên bài hát, album, playlist hoặc dán link YouTube / YouTube Music ở thanh tìm kiếm phía trên.
            </p>
          </div>
        ) : isCollectionMode ? (
          collections.length === 0 ? (
            <div className="px-5 py-8 text-center">
              <p className="text-[15px] font-medium text-[var(--label)]">
                Không tìm thấy {filterType === "album" ? "album" : "playlist"} phù hợp
              </p>
              <p className="mt-1 text-[14px] text-[var(--label-2)]">
                Hãy thử từ khóa khác hoặc chuyển sang Bài hát / YouTube.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-4 p-4 sm:grid-cols-3 min-[1180px]:grid-cols-4 sm:p-5">
              {collections.map((col) => (
                <article
                  key={`${col.kind}:${col.id}`}
                  className="apple-card-interactive group flex flex-col rounded-2xl border border-[var(--separator)] bg-[var(--bg-grouped)] p-3"
                >
                  <button
                    type="button"
                    onClick={() =>
                      onOpenCollection?.({ kind: col.kind, id: col.id, title: col.title })
                    }
                    className="flex flex-col text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
                  >
                    <div className="relative aspect-square w-full overflow-hidden rounded-xl bg-[var(--fill-subtle)]">
                      {col.thumbnailUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={col.thumbnailUrl}
                          alt={`Ảnh bìa ${col.title}`}
                          loading="lazy"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-[var(--label-2)]">
                          <Disc3 className="h-10 w-10" aria-hidden="true" />
                        </div>
                      )}
                    </div>
                    <p className="mt-2.5 truncate text-[14px] font-semibold text-[var(--label)]">
                      {col.title}
                    </p>
                    <p className="mt-0.5 truncate text-[12px] text-[var(--label-2)]">
                      {[col.subtitle, col.year].filter(Boolean).join(" · ")}
                    </p>
                  </button>

                  <div className="mt-2.5 flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={pendingCollectionId === col.id}
                      onClick={() => void handleQuickPlayCollection(col)}
                      className="apple-press inline-flex min-h-[36px] flex-1 cursor-pointer items-center justify-center gap-1 rounded-xl text-[12px] font-semibold text-white hover:opacity-95 disabled:opacity-50 min-[900px]:min-h-[32px]"
                      style={{ backgroundColor: "var(--accent-fill)" }}
                    >
                      {pendingCollectionId === col.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                      )}
                      <span>Phát</span>
                    </button>
                    <button
                      type="button"
                      disabled={savingCollectionId === col.id}
                      onClick={() => void handleQuickSaveCollection(col)}
                      aria-label={`Lưu ${col.title} vào Thư viện`}
                      title="Lưu vào Thư viện"
                      className="apple-press flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-[var(--separator)] bg-[var(--bg-cell)] text-[var(--label)] hover:bg-[var(--fill-subtle)] disabled:opacity-50 min-[900px]:h-8 min-[900px]:w-8"
                    >
                      {savingCollectionId === col.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <BookmarkPlus className="h-4 w-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )
        ) : candidates.length === 0 ? (
          <div className="px-5 py-8 text-center">
            <p className="text-[15px] font-medium text-[var(--label)]">
              Không tìm thấy bài hát phù hợp
            </p>
            <p className="mt-1 text-[14px] text-[var(--label-2)]">
              Hãy thử từ khóa khác hoặc dán trực tiếp đường dẫn YouTube của bài hát.
            </p>
          </div>
        ) : (
          <>
          <ul className="divide-y divide-[var(--separator)]">
            {pagedCandidates.map((candidate) => {
              const isCurrent =
                currentTrack?.sourceType === "youtube" &&
                currentTrack.sourceId === candidate.sourceId;
              const isRowPlaying = isCurrent && isPlaying;
              const resolvedTrack = findYouTubeTrackBySourceId(candidate.sourceId, {
                resolvedTracksBySourceId,
                tracks,
                likedTracks,
                historyTracks,
                currentTrack,
                queue,
              });
              const offlineStatus = resolvedTrack
                ? (offlineStatusesById[resolvedTrack.id] ?? "idle")
                : "idle";
              const isOfflineActive =
                offlineStatus === "saved" ||
                offlineStatus === "downloading" ||
                offlineStatus === "error";

              const playPending = isActionPending(candidate.sourceId, "play");
              const likePending = isActionPending(candidate.sourceId, "like");
              const offlinePending = isActionPending(candidate.sourceId, "offline");
              const nextPending = isActionPending(candidate.sourceId, "next");
              const endPending = isActionPending(candidate.sourceId, "end");
              const radioPending = isActionPending(candidate.sourceId, "radio");
              const isRowResolving = resolvingSourceIds.includes(candidate.sourceId);

              const nextAdded =
                queuedFeedback?.sourceId === candidate.sourceId && queuedFeedback.kind === "next";
              const endAdded =
                queuedFeedback?.sourceId === candidate.sourceId && queuedFeedback.kind === "end";
              const durationLabel =
                candidate.durationSec > 0 ? formatDuration(candidate.durationSec) : null;

              const rowActionHoverClass =
                "opacity-100 min-[900px]:group-hover:text-[var(--label)] min-[900px]:group-focus-within:text-[var(--label)]";
              const nestedActionHoverClass =
                "opacity-100 min-[900px]:group-hover:[&_button]:text-[var(--label)] min-[900px]:group-focus-within:[&_button]:text-[var(--label)]";

              return (
                <li
                  key={candidate.sourceId}
                  onClick={() => void handlePlayCandidate(candidate)}
                  aria-busy={isRowResolving || undefined}
                  className="apple-row group flex flex-col gap-1.5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-3 sm:px-5"
                >
                  <div
                    role="button"
                    tabIndex={0}
                    aria-label={
                      isRowPlaying ? `Tạm dừng ${candidate.title}` : `Phát ${candidate.title}`
                    }
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        void handlePlayCandidate(candidate);
                      }
                    }}
                    className="flex min-w-0 flex-1 items-center gap-3 rounded-xl text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
                  >
                    <CandidateThumbnail
                      url={candidate.thumbnailUrl}
                      title={candidate.title}
                      isCurrent={isCurrent}
                      isRowPlaying={isRowPlaying}
                      isLoading={playPending}
                    />

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <p
                          className="truncate text-[15px] font-semibold"
                          style={{ color: isCurrent ? "var(--accent-text)" : "var(--label)" }}
                        >
                          {candidate.title}
                        </p>
                        {isCurrent ? (
                          <>
                            <PlayingEqualizer isPlaying={isRowPlaying} className="shrink-0" />
                            <span className="sr-only">
                              {isRowPlaying ? "Đang phát" : "Tạm dừng"}
                            </span>
                          </>
                        ) : null}
                      </div>
                      <p className="truncate text-[13px] text-[var(--label-2)]">
                        {candidate.artist}
                        {durationLabel ? ` · ${durationLabel}` : ""}
                      </p>
                    </div>
                  </div>

                  <div
                    className="flex shrink-0 items-center justify-end gap-0.5 pl-[60px] sm:gap-1 sm:pl-0"
                    onClick={(event) => event.stopPropagation()}
                  >
                    <button
                      type="button"
                      disabled={radioPending}
                      onClick={(event) => {
                        event.stopPropagation();
                        void handleStartRadioCandidate(candidate);
                      }}
                      title="Tạo Radio từ bài này"
                      aria-label={`Tạo Radio từ bài ${candidate.title}`}
                      className={`apple-press flex h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg text-[var(--label-2)] hover:bg-[var(--fill-subtle)] hover:text-[var(--label)] disabled:cursor-not-allowed disabled:opacity-60 min-[900px]:h-8 min-[900px]:w-8 min-[900px]:min-h-[28px] min-[900px]:min-w-[28px] ${
                        radioPending ? "opacity-100" : rowActionHoverClass
                      }`}
                    >
                      {radioPending ? (
                        <Disc3 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      ) : (
                        <Radio className="h-4 w-4" aria-hidden="true" />
                      )}
                    </button>

                    {resolvedTrack ? (
                      <LikeButton
                        track={resolvedTrack}
                        variant="row"
                        className="opacity-100"
                      />
                    ) : (
                      <button
                        type="button"
                        disabled={likePending}
                        onClick={(event) => {
                          event.stopPropagation();
                          void handleLikeUnresolvedCandidate(candidate);
                        }}
                        aria-label={`Yêu thích ${candidate.title}`}
                        aria-pressed={false}
                        title="Yêu thích"
                        className={`apple-press flex h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg text-[var(--label-2)] hover:bg-[var(--fill-subtle)] hover:text-[var(--label)] disabled:cursor-not-allowed disabled:opacity-60 min-[900px]:h-8 min-[900px]:w-8 min-[900px]:min-h-[28px] min-[900px]:min-w-[28px] ${
                          likePending ? "opacity-100" : rowActionHoverClass
                        }`}
                      >
                        {likePending ? (
                          <Disc3 className="h-4 w-4 animate-spin" aria-hidden="true" />
                        ) : (
                          <Heart className="h-4 w-4" aria-hidden="true" />
                        )}
                      </button>
                    )}

                    <span className={`inline-flex ${nestedActionHoverClass}`}>
                      <PlaylistPickerButton
                        trackTitle={candidate.title}
                        trackId={resolvedTrack?.id}
                        resolveTrack={
                          resolvedTrack ? undefined : () => resolveCandidate(candidate)
                        }
                      />
                    </span>

                    {isDesktop ? (
                      resolvedTrack ? (
                        <span
                          className={`inline-flex ${
                            isOfflineActive ? "opacity-100" : nestedActionHoverClass
                          }`}
                        >
                          <OfflineDownloadButton track={resolvedTrack} />
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={offlinePending}
                          onClick={(event) => {
                            event.stopPropagation();
                            void handleDownloadUnresolvedCandidate(candidate);
                          }}
                          aria-label={`Lưu offline ${candidate.title}`}
                          title="Lưu nghe offline"
                          className={`apple-press flex h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg text-[var(--label-2)] hover:bg-[var(--fill-subtle)] hover:text-[var(--label)] disabled:cursor-not-allowed disabled:opacity-60 min-[900px]:h-8 min-[900px]:w-8 min-[900px]:min-h-[28px] min-[900px]:min-w-[28px] ${
                            offlinePending ? "opacity-100" : rowActionHoverClass
                          }`}
                        >
                          {offlinePending ? (
                            <Disc3 className="h-4 w-4 animate-spin" aria-hidden="true" />
                          ) : (
                            <Download className="h-4 w-4" aria-hidden="true" />
                          )}
                        </button>
                      )
                    ) : null}

                    <button
                      type="button"
                      disabled={nextPending}
                      onClick={(event) => {
                        event.stopPropagation();
                        void handleQueueCandidate(candidate, "next");
                      }}
                      title="Phát tiếp theo"
                      aria-label={`Phát tiếp theo ${candidate.title}`}
                      className={`apple-press flex h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg text-[var(--label-2)] hover:bg-[var(--fill-subtle)] hover:text-[var(--label)] disabled:cursor-not-allowed disabled:opacity-60 min-[900px]:h-8 min-[900px]:w-8 min-[900px]:min-h-[28px] min-[900px]:min-w-[28px] ${
                        nextPending || nextAdded ? "opacity-100" : rowActionHoverClass
                      }`}
                      style={{ color: nextAdded ? "var(--accent-text)" : undefined }}
                    >
                      {nextPending ? (
                        <Disc3 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      ) : nextAdded ? (
                        <Check className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <ListPlus className="h-4 w-4" aria-hidden="true" />
                      )}
                    </button>

                    <button
                      type="button"
                      disabled={endPending}
                      onClick={(event) => {
                        event.stopPropagation();
                        void handleQueueCandidate(candidate, "end");
                      }}
                      title="Thêm vào hàng đợi"
                      aria-label={`Thêm ${candidate.title} vào hàng đợi`}
                      className={`apple-press flex h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg text-[var(--label-2)] hover:bg-[var(--fill-subtle)] hover:text-[var(--label)] disabled:cursor-not-allowed disabled:opacity-60 min-[900px]:h-8 min-[900px]:w-8 min-[900px]:min-h-[28px] min-[900px]:min-w-[28px] ${
                        endPending || endAdded ? "opacity-100" : rowActionHoverClass
                      }`}
                      style={{ color: endAdded ? "var(--accent-text)" : undefined }}
                    >
                      {endPending ? (
                        <Disc3 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      ) : endAdded ? (
                        <Check className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <ListEnd className="h-4 w-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="px-4 pb-4">
            <Pager
              page={paging.page}
              totalPages={paging.totalPages}
              onPageChange={paging.setPage}
              ariaLabel="Phân trang kết quả tìm kiếm"
            />
          </div>
          </>
        )}
      </section>

      <ImportYouTubePlaylistDialog
        open={showImportDialog}
        onClose={() => setShowImportDialog(false)}
        initialUrl={query.trim()}
        onOpenPlaylist={onOpenPlaylist}
      />
    </section>
  );
}
