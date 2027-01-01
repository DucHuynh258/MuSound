"use client";

import type { ExternalCollectionKind, SearchCandidate } from "@musound/shared";
import {
  AlertCircle,
  ArrowLeft,
  BookmarkPlus,
  Check,
  Disc3,
  Heart,
  ListEnd,
  ListPlus,
  Loader2,
  Pause,
  Play,
  Radio,
  Shuffle,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { usePagination } from "../hooks/usePagination";
import { ApiError, importExternalCollection } from "../lib/api";
import { primeAudioPlayback } from "../lib/audioGestureUnlock";
import { formatDuration } from "../lib/format";
import { paginate } from "../lib/pagination";
import { useExploreStore } from "../store/exploreStore";
import { useLibraryStore } from "../store/libraryStore";
import { usePlayerStore } from "../store/playerStore";
import { usePlaylistsStore } from "../store/playlistsStore";
import { findYouTubeTrackBySourceId, useSearchStore } from "../store/searchStore";
import { useToastStore } from "../store/toastStore";
import { useTracksStore } from "../store/tracksStore";
import { LikeButton } from "./LikeButton";
import { Pager } from "./Pager";
import { PlayingEqualizer } from "./PlayingEqualizer";
import { PlaylistPickerButton } from "./PlaylistPickerButton";

const COLLECTION_TRACKS_PAGE_SIZE = 20;

export interface ExternalCollectionDetailViewProps {
  kind: ExternalCollectionKind;
  id: string;
  initialTitle?: string;
  onBack: () => void;
  onOpenPlaylist: (playlistId: string) => void;
}

function shuffleArray<T>(items: readonly T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  }
  return copy;
}

export function ExternalCollectionDetailView({
  kind,
  id,
  initialTitle,
  onBack,
  onOpenPlaylist,
}: ExternalCollectionDetailViewProps) {
  const key = `${kind}:${id}`;
  const detail = useExploreStore((state) => state.collectionDetailsByKey[key]);
  const loadingKey = useExploreStore((state) => state.loadingCollectionKey);
  const collectionError = useExploreStore((state) => state.collectionError);
  const loadCollectionDetail = useExploreStore((state) => state.loadCollectionDetail);

  const resolveCandidate = useSearchStore((state) => state.resolveCandidate);
  const resolvedTracksBySourceId = useSearchStore((state) => state.resolvedTracksBySourceId);
  const tracks = useTracksStore((state) => state.tracks);
  const likedTracks = useLibraryStore((state) => state.likedTracks);
  const historyTracks = useLibraryStore((state) => state.historyTracks);
  const loadPlaylists = usePlaylistsStore((state) => state.loadPlaylists);

  const currentTrack = usePlayerStore((state) => state.currentTrack);
  const queue = usePlayerStore((state) => state.queue);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const playNow = usePlayerStore((state) => state.playNow);
  const togglePlayPause = usePlayerStore((state) => state.togglePlayPause);
  const playNext = usePlayerStore((state) => state.playNext);
  const enqueue = usePlayerStore((state) => state.enqueue);
  const startRadio = usePlayerStore((state) => state.startRadio);
  const showToast = useToastStore((state) => state.showToast);

  const [saving, setSaving] = useState(false);
  const [savedPlaylistId, setSavedPlaylistId] = useState<string | null>(null);
  const [startingPlayback, setStartingPlayback] = useState(false);
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const [coverFailed, setCoverFailed] = useState(false);
  const playRunRef = useRef(0);

  useEffect(() => {
    setCoverFailed(false);
    setSavedPlaylistId(null);
    void loadCollectionDetail(kind, id);
  }, [kind, id, loadCollectionDetail]);

  useEffect(() => {
    return () => {
      playRunRef.current += 1;
    };
  }, []);

  const isLoading = loadingKey === key && !detail;
  const detailTracks = useMemo(() => detail?.tracks ?? [], [detail]);
  const paging = usePagination(detailTracks.length, COLLECTION_TRACKS_PAGE_SIZE);
  const { pageItems: pagedTracks } = useMemo(
    () => paginate(detailTracks, paging.page, COLLECTION_TRACKS_PAGE_SIZE),
    [detailTracks, paging.page]
  );
  const prevKeyRef = useRef(key);
  const setPage = paging.setPage;

  useEffect(() => {
    if (prevKeyRef.current !== key) {
      prevKeyRef.current = key;
      setPage(1);
    }
  }, [key, setPage]);

  function findExistingTrack(sourceId: string) {
    return findYouTubeTrackBySourceId(sourceId, {
      resolvedTracksBySourceId,
      tracks,
      likedTracks,
      historyTracks,
      currentTrack,
      queue,
    });
  }

  async function handlePlayCollection(shuffle: boolean) {
    if (!detail || detail.tracks.length === 0 || startingPlayback) {
      return;
    }
    primeAudioPlayback({ forceWhenPaused: true });
    const runId = ++playRunRef.current;
    const ordered = shuffle ? shuffleArray(detail.tracks) : detail.tracks;
    setStartingPlayback(true);
    try {
      const firstTrack = await resolveCandidate(ordered[0]!);
      if (runId !== playRunRef.current) {
        return;
      }
      playNow(firstTrack);
      setStartingPlayback(false);

      // Resolve remaining tracks sequentially in background without blocking initial audio start
      const rest = ordered.slice(1);
      for (const candidate of rest) {
        if (runId !== playRunRef.current) {
          break;
        }
        try {
          const resolved = await resolveCandidate(candidate);
          if (runId !== playRunRef.current) {
            break;
          }
          enqueue(resolved);
        } catch {
          // Skip unavailable tracks during background queue fill
        }
      }
    } catch {
      if (runId === playRunRef.current) {
        showToast("Không thể phát bộ sưu tập này lúc này", { tone: "error" });
      }
    } finally {
      if (runId === playRunRef.current) {
        setStartingPlayback(false);
      }
    }
  }

  async function handlePlayTrack(candidate: SearchCandidate) {
    if (currentTrack?.sourceType === "youtube" && currentTrack.sourceId === candidate.sourceId) {
      togglePlayPause();
      return;
    }
    primeAudioPlayback({ forceWhenPaused: true });
    const actionKey = `play:${candidate.sourceId}`;
    setPendingKey(actionKey);
    try {
      const track = await resolveCandidate(candidate);
      playNow(track);
    } catch {
      showToast("Không thể mở bài hát YouTube này", { tone: "error" });
    } finally {
      setPendingKey((prev) => (prev === actionKey ? null : prev));
    }
  }

  async function handleQueueAction(candidate: SearchCandidate, mode: "next" | "end") {
    const actionKey = `${mode}:${candidate.sourceId}`;
    setPendingKey(actionKey);
    try {
      const track = await resolveCandidate(candidate);
      if (mode === "next") {
        playNext(track);
        showToast("Đã thêm vào phát tiếp theo");
      } else {
        enqueue(track);
        showToast("Đã thêm vào hàng đợi");
      }
    } catch {
      showToast("Không thể mở bài hát YouTube này", { tone: "error" });
    } finally {
      setPendingKey((prev) => (prev === actionKey ? null : prev));
    }
  }

  async function handleStartRadio(candidate: SearchCandidate) {
    const actionKey = `radio:${candidate.sourceId}`;
    setPendingKey(actionKey);
    try {
      const track = await resolveCandidate(candidate);
      startRadio(track);
      showToast(`Đã tạo Radio theo ${track.title}`, { tone: "success" });
    } catch {
      showToast("Không thể tạo Radio từ bài hát này", { tone: "error" });
    } finally {
      setPendingKey((prev) => (prev === actionKey ? null : prev));
    }
  }

  async function handleLikeUnresolved(candidate: SearchCandidate) {
    const actionKey = `like:${candidate.sourceId}`;
    setPendingKey(actionKey);
    try {
      const track = await resolveCandidate(candidate);
      const lib = useLibraryStore.getState();
      if (!lib.likedIds.has(track.id)) {
        await lib.toggleLike(track);
        showToast("Đã thêm vào Yêu thích", { tone: "success" });
      }
    } catch {
      showToast("Không thể thêm vào Yêu thích", { tone: "error" });
    } finally {
      setPendingKey((prev) => (prev === actionKey ? null : prev));
    }
  }

  async function handleSaveToLibrary() {
    if (saving || savedPlaylistId) {
      if (savedPlaylistId) {
        onOpenPlaylist(savedPlaylistId);
      }
      return;
    }
    setSaving(true);
    try {
      const res = await importExternalCollection({ kind, id });
      setSavedPlaylistId(res.playlist.id);
      void loadPlaylists();
      showToast(`Đã lưu "${res.playlist.name}" vào Thư viện`, {
        tone: "success",
        action: {
          label: "Mở playlist",
          onAction: () => onOpenPlaylist(res.playlist.id),
        },
      });
    } catch (error) {
      const msg =
        error instanceof ApiError ? error.message : "Không thể lưu bộ sưu tập vào Thư viện";
      showToast(msg, { tone: "error" });
    } finally {
      setSaving(false);
    }
  }

  const badgeLabel = kind === "album" ? "Album" : "Playlist";
  const displayTitle = detail?.title ?? initialTitle ?? badgeLabel;

  return (
    <section aria-label={`Chi tiết ${badgeLabel} ${displayTitle}`} className="space-y-6">
      <div>
        <button
          type="button"
          onClick={onBack}
          className="apple-press inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-2 text-[14px] font-semibold text-[var(--accent-text)] hover:bg-[var(--fill-subtle)] min-[900px]:min-h-[34px]"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>Quay lại</span>
        </button>
      </div>

      {isLoading ? (
        <div className="flex items-center gap-3 rounded-2xl border border-[var(--separator)] bg-[var(--bg-cell)] px-6 py-12 text-[14px] text-[var(--label-2)]">
          <Disc3 className="h-5 w-5 animate-spin" aria-hidden="true" />
          <span>Đang tải danh sách bài hát...</span>
        </div>
      ) : collectionError && !detail ? (
        <div
          role="alert"
          className="flex flex-col items-start justify-between gap-3 rounded-2xl border px-5 py-4 sm:flex-row sm:items-center"
          style={{
            backgroundColor: "var(--danger-bg)",
            borderColor: "var(--danger-border)",
            color: "var(--danger-text)",
          }}
        >
          <div className="flex items-center gap-2.5 text-[14px]">
            <AlertCircle className="h-5 w-5 shrink-0" aria-hidden="true" />
            <span>{collectionError}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadCollectionDetail(kind, id, { force: true })}
            className="apple-press min-h-[44px] shrink-0 rounded-xl bg-[var(--bg-cell)] px-4 text-[13px] font-semibold text-[var(--label)] min-[900px]:min-h-[36px]"
          >
            Thử lại
          </button>
        </div>
      ) : detail ? (
        <>
          <header className="flex flex-col gap-5 rounded-2xl border border-[var(--separator)] bg-[var(--bg-cell)] p-5 sm:flex-row sm:items-end">
            <div className="h-40 w-40 shrink-0 overflow-hidden rounded-2xl border border-[var(--separator)] bg-[var(--fill-subtle)] sm:h-44 sm:w-44">
              {detail.thumbnailUrl && !coverFailed ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={detail.thumbnailUrl}
                  alt={`Ảnh bìa ${detail.title}`}
                  onError={() => setCoverFailed(true)}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center text-[var(--label-2)]">
                  <Disc3 className="h-12 w-12" aria-hidden="true" />
                </div>
              )}
            </div>

            <div className="min-w-0 flex-1 space-y-2">
              <span className="inline-flex items-center rounded-md bg-[var(--fill-subtle)] px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-[var(--accent-text)]">
                {badgeLabel}
              </span>
              <h1 className="text-[26px] font-bold leading-tight tracking-tight text-[var(--label)] min-[900px]:text-[30px]">
                {detail.title}
              </h1>
              <p className="text-[14px] text-[var(--label-2)]">
                {[detail.subtitle, detail.year, `${detail.trackCount} bài hát`]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              {detail.description ? (
                <p className="line-clamp-2 max-w-2xl text-[13px] text-[var(--label-2)]">
                  {detail.description}
                </p>
              ) : null}

              <div className="flex flex-wrap items-center gap-2.5 pt-2">
                <button
                  type="button"
                  disabled={detail.tracks.length === 0 || startingPlayback}
                  onClick={() => void handlePlayCollection(false)}
                  className="apple-press inline-flex min-h-[44px] items-center gap-2 rounded-xl px-5 text-[14px] font-semibold text-white hover:opacity-95 disabled:opacity-50 min-[900px]:min-h-[38px]"
                  style={{ backgroundColor: "var(--accent-fill)" }}
                >
                  {startingPlayback ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Play className="h-4 w-4 fill-current" aria-hidden="true" />
                  )}
                  <span>Phát tất cả</span>
                </button>

                <button
                  type="button"
                  disabled={detail.tracks.length === 0 || startingPlayback}
                  onClick={() => void handlePlayCollection(true)}
                  className="apple-press inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[var(--separator)] bg-[var(--fill-subtle)] px-4 text-[14px] font-semibold text-[var(--label)] hover:opacity-90 disabled:opacity-50 min-[900px]:min-h-[38px]"
                >
                  <Shuffle className="h-4 w-4" aria-hidden="true" />
                  <span>Xáo trộn</span>
                </button>

                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSaveToLibrary()}
                  className="apple-press inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[var(--separator)] bg-[var(--bg-grouped)] px-4 text-[14px] font-semibold text-[var(--accent-text)] hover:bg-[var(--fill-subtle)] disabled:opacity-50 min-[900px]:min-h-[38px]"
                >
                  {saving ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : savedPlaylistId ? (
                    <Check className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <BookmarkPlus className="h-4 w-4" aria-hidden="true" />
                  )}
                  <span>{savedPlaylistId ? "Đã lưu · Mở playlist" : "Lưu vào Thư viện"}</span>
                </button>
              </div>
            </div>
          </header>

          <section
            ref={paging.containerRef}
            aria-label={`Danh sách bài hát trong ${detail.title}`}
            className="rounded-2xl border border-[var(--separator)] bg-[var(--bg-cell)]"
          >
            {detail.tracks.length === 0 ? (
              <p className="px-5 py-10 text-center text-[14px] text-[var(--label-2)]">
                Chưa có bài hát nào trong bộ sưu tập này.
              </p>
            ) : (
              <>
              <ul className="divide-y divide-[var(--separator)]">
                {pagedTracks.map((candidate, pageIdx) => {
                  const index = (paging.page - 1) * COLLECTION_TRACKS_PAGE_SIZE + pageIdx;
                  const existingTrack = findExistingTrack(candidate.sourceId);
                  const isCurrent =
                    currentTrack?.sourceType === "youtube" &&
                    currentTrack.sourceId === candidate.sourceId;
                  const isRowPlaying = isCurrent && isPlaying;
                  const isPlayPending = pendingKey === `play:${candidate.sourceId}`;

                  return (
                    <li
                      key={candidate.sourceId}
                      onClick={() => void handlePlayTrack(candidate)}
                      className="apple-row group flex cursor-pointer items-center justify-between gap-2 px-4 py-3 sm:px-5"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-3">
                        <span className="hidden w-6 shrink-0 text-right text-[13px] tabular-nums text-[var(--label-2)] sm:inline-block">
                          {index + 1}
                        </span>
                        <div className="relative flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-[var(--fill-subtle)] min-[900px]:h-10 min-[900px]:w-10">
                          {candidate.thumbnailUrl ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={candidate.thumbnailUrl}
                              alt={`Ảnh bìa ${candidate.title}`}
                              loading="lazy"
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <Disc3 className="h-4 w-4 text-[var(--label-2)]" aria-hidden="true" />
                          )}
                          <span
                            aria-hidden="true"
                            className={`apple-transition-fade absolute inset-0 flex items-center justify-center bg-black/50 text-white ${
                              isPlayPending || isCurrent
                                ? "opacity-100"
                                : "opacity-0 group-hover:opacity-100"
                            }`}
                          >
                            {isPlayPending ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : isRowPlaying ? (
                              <Pause className="h-4 w-4 fill-current" />
                            ) : (
                              <Play className="h-4 w-4 translate-x-[0.5px] fill-current" />
                            )}
                          </span>
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <p
                              className="truncate text-[15px] font-semibold"
                              style={{ color: isCurrent ? "var(--accent-text)" : "var(--label)" }}
                            >
                              {candidate.title}
                            </p>
                            {isCurrent ? (
                              <PlayingEqualizer isPlaying={isRowPlaying} className="shrink-0" />
                            ) : null}
                          </div>
                          <p className="truncate text-[13px] text-[var(--label-2)]">
                            {candidate.artist}
                          </p>
                        </div>
                      </div>

                      <div
                        className="flex shrink-0 items-center gap-1"
                        onClick={(event) => event.stopPropagation()}
                      >
                        {existingTrack ? (
                          <>
                            <LikeButton track={existingTrack} variant="row" />
                            <PlaylistPickerButton
                              trackId={existingTrack.id}
                              trackTitle={existingTrack.title}
                            />
                          </>
                        ) : (
                          <button
                            type="button"
                            disabled={pendingKey === `like:${candidate.sourceId}`}
                            onClick={() => void handleLikeUnresolved(candidate)}
                            aria-label={`Yêu thích ${candidate.title}`}
                            title="Yêu thích"
                            className="apple-press flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-[var(--label-2)] hover:bg-[var(--fill-subtle)] hover:text-[var(--label)] min-[900px]:h-8 min-[900px]:w-8 min-[900px]:min-h-[28px] min-[900px]:min-w-[28px]"
                          >
                            <Heart className="h-4 w-4" aria-hidden="true" />
                          </button>
                        )}

                        <button
                          type="button"
                          disabled={pendingKey === `radio:${candidate.sourceId}`}
                          onClick={() => void handleStartRadio(candidate)}
                          aria-label={`Tạo Radio từ bài ${candidate.title}`}
                          title="Tạo Radio từ bài này"
                          className="apple-press hidden items-center justify-center rounded-lg text-[var(--label-2)] hover:bg-[var(--fill-subtle)] hover:text-[var(--label)] min-[900px]:flex min-[900px]:h-8 min-[900px]:w-8 min-[900px]:min-h-[28px] min-[900px]:min-w-[28px]"
                        >
                          <Radio className="h-4 w-4" aria-hidden="true" />
                        </button>

                        <button
                          type="button"
                          disabled={pendingKey === `next:${candidate.sourceId}`}
                          onClick={() => void handleQueueAction(candidate, "next")}
                          aria-label={`Phát tiếp theo ${candidate.title}`}
                          title="Phát tiếp theo"
                          className="apple-press flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-[var(--label-2)] hover:bg-[var(--fill-subtle)] hover:text-[var(--label)] min-[900px]:h-8 min-[900px]:w-8 min-[900px]:min-h-[28px] min-[900px]:min-w-[28px]"
                        >
                          <ListPlus className="h-4 w-4" aria-hidden="true" />
                        </button>

                        <button
                          type="button"
                          disabled={pendingKey === `end:${candidate.sourceId}`}
                          onClick={() => void handleQueueAction(candidate, "end")}
                          aria-label={`Thêm ${candidate.title} vào hàng đợi`}
                          title="Thêm vào hàng đợi"
                          className="apple-press flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-[var(--label-2)] hover:bg-[var(--fill-subtle)] hover:text-[var(--label)] min-[900px]:h-8 min-[900px]:w-8 min-[900px]:min-h-[28px] min-[900px]:min-w-[28px]"
                        >
                          <ListEnd className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>

                      {candidate.durationSec > 0 ? (
                        <span className="ml-1 hidden w-11 shrink-0 text-right text-[13px] tabular-nums text-[var(--label-2)] sm:inline-block">
                          {formatDuration(candidate.durationSec)}
                        </span>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
              <div className="px-4 pb-4">
                <Pager
                  page={paging.page}
                  totalPages={paging.totalPages}
                  onPageChange={paging.setPage}
                  ariaLabel={`Phân trang bài hát trong ${detail.title}`}
                />
              </div>
              </>
            )}
          </section>
        </>
      ) : null}
    </section>
  );
}
