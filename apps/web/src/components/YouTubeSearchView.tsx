"use client";

import {
  type SearchCandidate,
  extractYouTubePlaylistId,
  extractYouTubeVideoId,
} from "@musound/shared";
import {
  AlertCircle,
  Check,
  Disc3,
  Download,
  Heart,
  Link2,
  ListEnd,
  ListPlus,
  Pause,
  Play,
  Search,
  X,
} from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { desktopBridge } from "../lib/desktopBridge";
import { formatDuration } from "../lib/format";
import { useLibraryStore } from "../store/libraryStore";
import { useOfflineStore } from "../store/offlineStore";
import { usePlayerStore } from "../store/playerStore";
import { findYouTubeTrackBySourceId, useSearchStore } from "../store/searchStore";
import { useToastStore } from "../store/toastStore";
import { useTracksStore } from "../store/tracksStore";
import { ImportYouTubePlaylistDialog } from "./ImportYouTubePlaylistDialog";
import { LikeButton } from "./LikeButton";
import { OfflineDownloadButton } from "./OfflineDownloadButton";
import { PlayingEqualizer } from "./PlayingEqualizer";
import { PlaylistPickerButton } from "./PlaylistPickerButton";

type CandidateActionKind = "play" | "like" | "offline" | "next" | "end";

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
  onOpenPlaylist?: (playlistId: string) => void;
}

export function YouTubeSearchView({ onOpenPlaylist }: YouTubeSearchViewProps = {}) {
  const {
    query,
    candidates,
    cached,
    hasSearched,
    searching,
    resolvingUrl,
    resolvingSourceIds,
    resolvedTracksBySourceId,
    error,
    setQuery,
    search,
    resolveCandidate,
    resolveUrl,
    clearError,
  } = useSearchStore();

  const tracks = useTracksStore((state) => state.tracks);
  const likedTracks = useLibraryStore((state) => state.likedTracks);
  const historyTracks = useLibraryStore((state) => state.historyTracks);
  const offlineStatusesById = useOfflineStore((state) => state.statusesById);

  const currentTrack = usePlayerStore((state) => state.currentTrack);
  const queue = usePlayerStore((state) => state.queue);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const playTrack = usePlayerStore((state) => state.playTrack);
  const togglePlayPause = usePlayerStore((state) => state.togglePlayPause);
  const playNext = usePlayerStore((state) => state.playNext);
  const enqueue = usePlayerStore((state) => state.enqueue);

  const [showImportDialog, setShowImportDialog] = useState(false);
  const [isDesktop, setIsDesktop] = useState(false);
  const [pendingActionByKey, setPendingActionByKey] = useState<Record<string, boolean>>({});
  const [queuedFeedback, setQueuedFeedback] = useState<{
    sourceId: string;
    kind: "next" | "end";
  } | null>(null);
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setIsDesktop(desktopBridge.isDesktop());
  }, []);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current) {
        clearTimeout(feedbackTimerRef.current);
      }
    };
  }, []);

  const detectedVideoId = extractYouTubeVideoId(query);
  const detectedPlaylistId = extractYouTubePlaylistId(query);
  const isPlaylistOnlyUrl = Boolean(detectedPlaylistId && !detectedVideoId);
  const isSubmitting = searching || resolvingUrl;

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

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    clearError();

    const trimmed = query.trim();
    if (!trimmed) {
      await search(query);
      return;
    }

    if (extractYouTubeVideoId(trimmed)) {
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

    await search(trimmed);
  }

  async function handlePlayCandidate(candidate: SearchCandidate) {
    if (
      currentTrack?.sourceType === "youtube" &&
      currentTrack.sourceId === candidate.sourceId
    ) {
      togglePlayPause();
      return;
    }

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

  return (
    <section aria-label="Tìm kiếm và mở link YouTube" className="space-y-6">
      <header>
        <h1 className="text-[28px] font-bold tracking-tight text-[var(--label)]">Tìm kiếm</h1>
        <p className="mt-1 text-[14px] text-[var(--label-2)]">
          Tìm bài hát trên YouTube hoặc dán đường dẫn YouTube trực tiếp để phát ngay.
        </p>
      </header>

      <div className="rounded-2xl border border-[var(--separator)] bg-[var(--bg-cell)] p-4 sm:p-5">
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
              onChange={(event) => {
                setQuery(event.target.value);
                if (error) {
                  clearError();
                }
              }}
              placeholder="Nhập tên bài hát, nghệ sĩ hoặc dán link YouTube..."
              aria-label="Tìm bài hát hoặc dán đường dẫn YouTube"
              disabled={isSubmitting}
              className="min-h-[44px] w-full rounded-xl border border-[var(--separator)] bg-[var(--bg-grouped)] pl-10 pr-12 text-[16px] text-[var(--label)] placeholder:text-[var(--label-2)] min-[900px]:min-h-[40px] min-[900px]:text-[15px]"
            />
            {query ? (
              <button
                type="button"
                onClick={() => {
                  setQuery("");
                  clearError();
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
                <span>Tìm bài hát</span>
              </>
            )}
          </button>
        </form>

        {detectedVideoId ? (
          <p className="mt-2.5 flex items-center gap-1.5 text-[13px] text-[var(--label-2)]">
            <Link2 className="h-3.5 w-3.5 shrink-0 text-[var(--accent-text)]" aria-hidden="true" />
            <span>Đã nhận diện đường dẫn YouTube — bấm &ldquo;Phát từ link&rdquo; để nghe ngay.</span>
          </p>
        ) : null}

        {detectedPlaylistId ? (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--separator)] bg-[var(--bg-grouped)] px-3.5 py-2.5">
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
            className="mt-3 flex items-center justify-between gap-3 rounded-xl border px-3.5 py-3 text-[14px]"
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
        aria-label="Kết quả tìm kiếm"
        className="rounded-2xl border border-[var(--separator)] bg-[var(--bg-cell)]"
      >
        <div className="flex items-center justify-between border-b border-[var(--separator)] px-5 py-4">
          <div>
            <h2 className="text-[17px] font-semibold text-[var(--label)]">Kết quả YouTube</h2>
            <p className="mt-0.5 text-[13px] text-[var(--label-2)]">
              {searching
                ? "Đang tìm kiếm trên YouTube..."
                : hasSearched
                  ? `${candidates.length} bài hát${cached ? " · Lấy từ bộ nhớ đệm" : ""}`
                  : "Kết quả tìm kiếm sẽ hiển thị tại đây"}
            </p>
          </div>
        </div>

        {searching && candidates.length === 0 ? (
          <div className="flex items-center gap-3 px-5 py-8 text-[14px] text-[var(--label-2)]">
            <Disc3 className="h-4 w-4 animate-spin" aria-hidden="true" />
            <span>Đang tìm bài hát phù hợp...</span>
          </div>
        ) : !hasSearched ? (
          <div className="px-5 py-8 text-center">
            <p className="text-[15px] font-medium text-[var(--label)]">
              Khám phá và nghe nhạc không quảng cáo
            </p>
            <p className="mt-1 text-[14px] text-[var(--label-2)]">
              Nhập tên bài hát, nghệ sĩ hoặc dán link YouTube / YouTube Music ở thanh tìm kiếm phía trên.
            </p>
          </div>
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
          <ul className="divide-y divide-[var(--separator)]">
            {candidates.map((candidate) => {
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
