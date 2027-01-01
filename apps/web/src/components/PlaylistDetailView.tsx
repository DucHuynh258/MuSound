"use client";

import type { Track } from "@musound/shared";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Disc3,
  Download,
  ListEnd,
  ListMusic,
  ListPlus,
  Pause,
  Pencil,
  Play,
  Plus,
  Radio,
  Search,
  Shuffle,
  Trash2,
} from "lucide-react";
import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { usePagination } from "../hooks/usePagination";
import { ApiError } from "../lib/api";
import { desktopBridge } from "../lib/desktopBridge";
import { formatDuration } from "../lib/format";
import { paginate } from "../lib/pagination";
import { useOfflineStore } from "../store/offlineStore";
import { usePlayerStore } from "../store/playerStore";
import { usePlaylistsStore } from "../store/playlistsStore";
import { useTracksStore } from "../store/tracksStore";
import { useToastStore } from "../store/toastStore";
import { OfflineDownloadButton } from "./OfflineDownloadButton";
import { Pager } from "./Pager";
import { PlayingEqualizer } from "./PlayingEqualizer";
import { PlaylistArtwork } from "./PlaylistArtwork";
import { TrackArtwork } from "./TrackArtwork";

const PLAYLIST_TRACKS_PAGE_SIZE = 20;

interface PlaylistDetailViewProps {
  playlistId: string;
  onBack: () => void;
  onDeleted: () => void;
  onGoToSearch: () => void;
}

function shuffleTracksCopy(items: Track[]): Track[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const temp = copy[i]!;
    copy[i] = copy[j]!;
    copy[j] = temp;
  }
  return copy;
}

export function PlaylistDetailView({
  playlistId,
  onBack,
  onDeleted,
  onGoToSearch,
}: PlaylistDetailViewProps) {
  const detail = usePlaylistsStore((state) => state.detailsById[playlistId]);
  const summary = usePlaylistsStore((state) =>
    state.playlists.find((item) => item.id === playlistId)
  );
  const loadingDetailId = usePlaylistsStore((state) => state.loadingDetailId);
  const saving = usePlaylistsStore((state) => state.saving);
  const detailError = usePlaylistsStore((state) => state.detailError);
  const loadPlaylistDetail = usePlaylistsStore((state) => state.loadPlaylistDetail);
  const updatePlaylist = usePlaylistsStore((state) => state.updatePlaylist);
  const deletePlaylist = usePlaylistsStore((state) => state.deletePlaylist);
  const addTrackToPlaylist = usePlaylistsStore((state) => state.addTrackToPlaylist);
  const removeTrackFromPlaylist = usePlaylistsStore((state) => state.removeTrackFromPlaylist);
  const reorderTracks = usePlaylistsStore((state) => state.reorderTracks);

  const libraryTracks = useTracksStore((state) => state.tracks);
  const currentTrack = usePlayerStore((state) => state.currentTrack);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const isShuffled = usePlayerStore((state) => state.isShuffled);
  const toggleShuffle = usePlayerStore((state) => state.toggleShuffle);
  const playNow = usePlayerStore((state) => state.playNow);
  const togglePlayPause = usePlayerStore((state) => state.togglePlayPause);
  const playNext = usePlayerStore((state) => state.playNext);
  const enqueue = usePlayerStore((state) => state.enqueue);
  const startRadio = usePlayerStore((state) => state.startRadio);

  const [isEditing, setIsEditing] = useState(false);
  const [editName, setEditName] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editError, setEditError] = useState<string | null>(null);

  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const [showAddTracks, setShowAddTracks] = useState(false);
  const [trackFilter, setTrackFilter] = useState("");
  const [actionError, setActionError] = useState<string | null>(null);
  const [isDesktop, setIsDesktop] = useState(false);
  const [downloadingPlaylist, setDownloadingPlaylist] = useState(false);
  const [offlineNotice, setOfflineNotice] = useState<string | null>(null);

  const statusesById = useOfflineStore((state) => state.statusesById);
  const savePlaylistOffline = useOfflineStore((state) => state.savePlaylistOffline);

  useEffect(() => {
    setIsDesktop(desktopBridge.isDesktop());
  }, []);

  useEffect(() => {
    setIsEditing(false);
    setConfirmingDelete(false);
    setShowAddTracks(false);
    setEditError(null);
    setActionError(null);
    setOfflineNotice(null);
    void loadPlaylistDetail(playlistId);
  }, [playlistId, loadPlaylistDetail]);

  const tracks = useMemo(() => detail?.tracks ?? [], [detail]);
  const paging = usePagination(tracks.length, PLAYLIST_TRACKS_PAGE_SIZE);
  const { pageItems: pagedTracks } = useMemo(
    () => paginate(tracks, paging.page, PLAYLIST_TRACKS_PAGE_SIZE),
    [tracks, paging.page]
  );
  const prevPlaylistIdRef = useRef(playlistId);
  const setPage = paging.setPage;

  useEffect(() => {
    if (prevPlaylistIdRef.current !== playlistId) {
      prevPlaylistIdRef.current = playlistId;
      setPage(1);
    }
  }, [playlistId, setPage]);
  const existingTrackIds = useMemo(() => new Set(tracks.map((item) => item.id)), [tracks]);
  const offlineSavedCount = useMemo(
    () => tracks.filter((item) => statusesById[item.id] === "saved").length,
    [tracks, statusesById]
  );
  const allTracksSavedOffline = tracks.length > 0 && offlineSavedCount === tracks.length;

  const candidateLibraryTracks = useMemo(() => {
    const q = trackFilter.trim().toLowerCase();
    return libraryTracks.filter((track) => {
      if (existingTrackIds.has(track.id)) {
        return false;
      }
      if (!q) {
        return true;
      }
      return (
        track.title.toLowerCase().includes(q) || track.artist.toLowerCase().includes(q)
      );
    });
  }, [libraryTracks, existingTrackIds, trackFilter]);

  const totalDurationSec = useMemo(
    () => tracks.reduce((sum, item) => sum + (item.durationSec || 0), 0),
    [tracks]
  );

  const displayName = detail?.name ?? summary?.name ?? "Playlist";
  const displayDescription = detail?.description ?? summary?.description ?? null;
  const displayCoverUrl = detail?.coverUrl ?? summary?.coverUrl ?? null;
  const isLoading = loadingDetailId === playlistId && !detail;

  function handlePlayAll() {
    if (tracks.length === 0) {
      return;
    }
    if (!isShuffled) {
      toggleShuffle();
    }
    playNow(tracks[0]!, tracks);
  }

  function handleShufflePlay() {
    if (tracks.length === 0) {
      return;
    }
    if (!isShuffled) {
      toggleShuffle();
    }
    const shuffled = shuffleTracksCopy(tracks);
    playNow(shuffled[0]!, shuffled);
  }

  function handleTrackRowPlay(track: Track) {
    if (currentTrack?.id === track.id) {
      togglePlayPause();
    } else {
      playNow(track, tracks);
    }
  }

  function openEditForm() {
    setEditName(displayName);
    setEditDescription(displayDescription ?? "");
    setEditError(null);
    setConfirmingDelete(false);
    setIsEditing(true);
  }

  async function handleSaveEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedName = editName.trim();
    if (!trimmedName) {
      setEditError("Tên playlist không được để trống");
      return;
    }

    setEditError(null);
    try {
      await updatePlaylist(playlistId, {
        name: trimmedName,
        description: editDescription.trim() ? editDescription.trim() : null,
      });
      setIsEditing(false);
    } catch (err) {
      if (err instanceof ApiError) {
        setEditError(err.message);
      } else if (err instanceof Error && err.message) {
        setEditError(err.message);
      } else {
        setEditError("Không thể cập nhật thông tin playlist");
      }
    }
  }

  async function handleConfirmDelete() {
    setDeleting(true);
    setActionError(null);
    try {
      await deletePlaylist(playlistId);
      onDeleted();
    } catch (err) {
      if (err instanceof ApiError) {
        setActionError(err.message);
      } else {
        setActionError("Không thể xóa playlist lúc này");
      }
    } finally {
      setDeleting(false);
    }
  }

  async function handleAddTrack(trackId: string) {
    setActionError(null);
    try {
      await addTrackToPlaylist(playlistId, trackId);
    } catch (err) {
      setActionError(
        err instanceof ApiError ? err.message : "Không thể thêm bài hát vào playlist"
      );
    }
  }

  async function handleRemoveTrack(trackId: string) {
    setActionError(null);
    try {
      await removeTrackFromPlaylist(playlistId, trackId);
    } catch (err) {
      setActionError(
        err instanceof ApiError ? err.message : "Không thể xóa bài hát khỏi playlist"
      );
    }
  }

  async function handleMoveTrack(fromIndex: number, toIndex: number) {
    setActionError(null);
    try {
      await reorderTracks(playlistId, fromIndex, toIndex);
    } catch (err) {
      setActionError(
        err instanceof ApiError ? err.message : "Không thể cập nhật thứ tự bài hát"
      );
    }
  }

  async function handleSavePlaylistOffline() {
    if (tracks.length === 0 || downloadingPlaylist) {
      return;
    }
    setActionError(null);
    setOfflineNotice(null);
    setDownloadingPlaylist(true);
    try {
      const summary = await savePlaylistOffline(tracks);
      if (summary.failedCount > 0) {
        setActionError(
          `Đã lưu ${summary.savedCount} bài hát, ${summary.failedCount} bài tải thất bại.`
        );
      } else if (summary.savedCount > 0) {
        setOfflineNotice(
          `Đã lưu ${summary.savedCount} bài hát để nghe offline${
            summary.skippedCount > 0 ? ` (bỏ qua ${summary.skippedCount} bài đã có)` : ""
          }.`
        );
      } else {
        setOfflineNotice("Tất cả bài hát trong playlist đã được lưu offline.");
      }
    } finally {
      setDownloadingPlaylist(false);
    }
  }

  return (
    <section aria-label={`Chi tiết playlist ${displayName}`} className="space-y-6">
      <div>
        <button
          type="button"
          onClick={onBack}
          className="apple-press inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-2 text-[14px] font-semibold text-[var(--accent-text)] hover:bg-[var(--fill-subtle)] min-[900px]:min-h-[34px]"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>Quay lại thư viện</span>
        </button>
      </div>

      {/* Header card — Content layer (opaque --bg-cell, NEVER .apple-glass) */}
      <div className="rounded-2xl border border-[var(--separator)] bg-[var(--bg-cell)] p-5 sm:p-6">
        <div className="flex flex-col gap-5 sm:flex-row sm:items-end">
          <PlaylistArtwork
            coverUrl={displayCoverUrl}
            name={displayName}
            sizeClass="h-32 w-32 sm:h-40 sm:w-40"
            iconSizeClass="h-12 w-12"
            roundedClass="rounded-2xl"
          />

          <div className="min-w-0 flex-1 space-y-3">
            {isEditing ? (
              <form onSubmit={handleSaveEdit} noValidate className="space-y-3">
                <div>
                  <label htmlFor="edit-playlist-name" className="sr-only">
                    Tên playlist
                  </label>
                  <input
                    id="edit-playlist-name"
                    type="text"
                    value={editName}
                    onChange={(event) => {
                      setEditName(event.target.value);
                      if (editError) {
                        setEditError(null);
                      }
                    }}
                    maxLength={120}
                    disabled={saving}
                    autoFocus
                    className="min-h-[44px] w-full rounded-xl border border-[var(--separator)] bg-[var(--bg-grouped)] px-3 text-[16px] font-semibold text-[var(--label)] min-[900px]:min-h-[38px]"
                  />
                </div>
                <div>
                  <label htmlFor="edit-playlist-description" className="sr-only">
                    Mô tả playlist
                  </label>
                  <input
                    id="edit-playlist-description"
                    type="text"
                    value={editDescription}
                    onChange={(event) => setEditDescription(event.target.value)}
                    placeholder="Thêm mô tả cho playlist (không bắt buộc)"
                    maxLength={500}
                    disabled={saving}
                    className="min-h-[44px] w-full rounded-xl border border-[var(--separator)] bg-[var(--bg-grouped)] px-3 text-[14px] text-[var(--label)] placeholder:text-[var(--label-2)] min-[900px]:min-h-[36px]"
                  />
                </div>

                {editError ? (
                  <p role="alert" className="text-[13px] font-medium text-[var(--danger-text)]">
                    {editError}
                  </p>
                ) : null}

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="submit"
                    disabled={saving}
                    className="apple-press min-h-[44px] rounded-xl px-4 text-[14px] font-semibold text-white hover:opacity-95 disabled:opacity-60 min-[900px]:min-h-[36px]"
                    style={{ backgroundColor: "var(--accent-fill)" }}
                  >
                    {saving ? "Đang lưu..." : "Lưu thay đổi"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsEditing(false)}
                    disabled={saving}
                    className="apple-press min-h-[44px] rounded-xl bg-[var(--fill-subtle)] px-4 text-[14px] font-medium text-[var(--label)] hover:opacity-80 min-[900px]:min-h-[36px]"
                  >
                    Hủy
                  </button>
                </div>
              </form>
            ) : (
              <>
                <div>
                  <p className="text-[12px] font-semibold uppercase tracking-wider text-[var(--label-2)]">
                    Playlist cá nhân
                  </p>
                  <h1 className="mt-1 break-words text-[26px] font-bold tracking-tight text-[var(--label)] sm:text-[32px]">
                    {displayName}
                  </h1>
                  {displayDescription ? (
                    <p className="mt-1.5 text-[14px] text-[var(--label-2)]">
                      {displayDescription}
                    </p>
                  ) : null}
                  <p className="mt-2 text-[13px] text-[var(--label-2)]">
                    {tracks.length} bài hát
                    {totalDurationSec > 0 ? ` · ${formatDuration(totalDurationSec)}` : ""}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  {/* Single prominent accent CTA in this view */}
                  <button
                    type="button"
                    onClick={handlePlayAll}
                    disabled={tracks.length === 0}
                    className="apple-press inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-5 text-[14px] font-semibold text-white hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-50 min-[900px]:min-h-[38px]"
                    style={{ backgroundColor: "var(--accent-fill)" }}
                  >
                    <Play className="h-4 w-4 fill-current" aria-hidden="true" />
                    <span>Phát tất cả</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleShufflePlay}
                    disabled={tracks.length === 0}
                    className="apple-press inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[var(--fill-subtle)] px-4 text-[14px] font-semibold text-[var(--label)] hover:opacity-85 disabled:cursor-not-allowed disabled:opacity-50 min-[900px]:min-h-[38px]"
                  >
                    <Shuffle className="h-4 w-4" aria-hidden="true" />
                    <span>Phát ngẫu nhiên</span>
                  </button>

                  {isDesktop ? (
                    <button
                      type="button"
                      onClick={() => void handleSavePlaylistOffline()}
                      disabled={tracks.length === 0 || downloadingPlaylist || allTracksSavedOffline}
                      className="apple-press inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--separator)] bg-[var(--bg-grouped)] px-3.5 text-[14px] font-medium text-[var(--label)] hover:bg-[var(--fill-subtle)] disabled:cursor-not-allowed disabled:opacity-60 min-[900px]:min-h-[38px]"
                    >
                      {downloadingPlaylist ? (
                        <Disc3 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      ) : allTracksSavedOffline ? (
                        <CheckCircle2
                          className="h-4 w-4 text-[var(--accent-text)]"
                          aria-hidden="true"
                        />
                      ) : (
                        <Download className="h-4 w-4" aria-hidden="true" />
                      )}
                      <span>
                        {downloadingPlaylist
                          ? `Đang tải (${offlineSavedCount}/${tracks.length})`
                          : allTracksSavedOffline
                            ? "Đã lưu offline"
                            : "Tải cả playlist"}
                      </span>
                    </button>
                  ) : null}

                  <button
                    type="button"
                    onClick={() => setShowAddTracks((prev) => !prev)}
                    className="apple-press inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--separator)] bg-[var(--bg-grouped)] px-3.5 text-[14px] font-medium text-[var(--label)] hover:bg-[var(--fill-subtle)] min-[900px]:min-h-[38px]"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    <span>Thêm bài hát</span>
                  </button>

                  <button
                    type="button"
                    onClick={openEditForm}
                    className="apple-press inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--separator)] bg-[var(--bg-grouped)] px-3.5 text-[14px] font-medium text-[var(--label)] hover:bg-[var(--fill-subtle)] min-[900px]:min-h-[38px]"
                  >
                    <Pencil className="h-4 w-4" aria-hidden="true" />
                    <span>Chỉnh sửa</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setConfirmingDelete(true)}
                    className="apple-press inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--separator)] bg-[var(--bg-grouped)] px-3.5 text-[14px] font-medium text-[var(--danger-text)] hover:bg-[var(--fill-subtle)] min-[900px]:min-h-[38px]"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                    <span>Xóa playlist</span>
                  </button>
                </div>
              </>
            )}
          </div>
        </div>

        {confirmingDelete ? (
          <div
            role="alertdialog"
            aria-label="Xác nhận xóa playlist"
            className="mt-5 flex flex-col justify-between gap-3 rounded-xl border p-4 sm:flex-row sm:items-center"
            style={{
              backgroundColor: "var(--danger-bg)",
              borderColor: "var(--danger-border)",
              color: "var(--danger-text)",
            }}
          >
            <div>
              <p className="text-[14px] font-semibold">
                Bạn có chắc muốn xóa playlist &ldquo;{displayName}&rdquo;?
              </p>
              <p className="mt-0.5 text-[13px]">
                Hành động này sẽ xóa danh sách phát vĩnh viễn và không thể hoàn tác.
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={() => setConfirmingDelete(false)}
                disabled={deleting}
                className="apple-press min-h-[44px] rounded-xl bg-[var(--bg-cell)] px-4 text-[14px] font-semibold text-[var(--label)] hover:opacity-85 min-[900px]:min-h-[36px]"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDelete()}
                disabled={deleting}
                className="apple-press min-h-[44px] rounded-xl px-4 text-[14px] font-semibold text-white hover:opacity-90 disabled:opacity-60 min-[900px]:min-h-[36px]"
                style={{ backgroundColor: "var(--accent-fill)" }}
              >
                {deleting ? "Đang xóa..." : "Xóa playlist"}
              </button>
            </div>
          </div>
        ) : null}
      </div>

      {offlineNotice ? (
        <div className="rounded-2xl border border-[var(--separator)] bg-[var(--bg-cell)] px-4 py-3 text-[14px] font-medium text-[var(--label)]">
          {offlineNotice}
        </div>
      ) : null}

      {detailError || actionError ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-[14px]"
          style={{
            backgroundColor: "var(--danger-bg)",
            borderColor: "var(--danger-border)",
            color: "var(--danger-text)",
          }}
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{actionError ?? detailError}</span>
          </div>
          {detailError ? (
            <button
              type="button"
              onClick={() => void loadPlaylistDetail(playlistId)}
              className="apple-press min-h-[44px] shrink-0 rounded-lg px-3 text-[13px] font-semibold underline underline-offset-4 min-[900px]:min-h-[36px]"
            >
              Thử lại
            </button>
          ) : null}
        </div>
      ) : null}

      {showAddTracks ? (
        <section
          aria-label="Thêm bài hát từ thư viện"
          className="rounded-2xl border border-[var(--separator)] bg-[var(--bg-cell)] p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-[16px] font-semibold text-[var(--label)]">
                Thêm bài hát vào playlist
              </h2>
              <p className="mt-0.5 text-[13px] text-[var(--label-2)]">
                Chọn từ thư viện của bạn hoặc tìm bài mới trên YouTube.
              </p>
            </div>

            <button
              type="button"
              onClick={onGoToSearch}
              className="apple-press inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--fill-subtle)] px-3.5 text-[13px] font-semibold text-[var(--accent-text)] hover:opacity-85 min-[900px]:min-h-[34px]"
            >
              <Search className="h-4 w-4" aria-hidden="true" />
              <span>Tìm trên YouTube</span>
            </button>
          </div>

          <div className="mt-3">
            <label htmlFor="playlist-add-filter" className="sr-only">
              Lọc bài hát trong thư viện
            </label>
            <input
              id="playlist-add-filter"
              type="search"
              value={trackFilter}
              onChange={(event) => setTrackFilter(event.target.value)}
              placeholder="Lọc theo tên bài hát hoặc nghệ sĩ..."
              className="min-h-[44px] w-full rounded-xl border border-[var(--separator)] bg-[var(--bg-grouped)] px-3.5 text-[14px] text-[var(--label)] placeholder:text-[var(--label-2)] min-[900px]:min-h-[38px]"
            />
          </div>

          {candidateLibraryTracks.length === 0 ? (
            <p className="mt-4 text-center text-[13px] text-[var(--label-2)]">
              {libraryTracks.length === 0
                ? "Bạn chưa có bài hát nào trong thư viện. Hãy tải lên hoặc tìm bài trên YouTube."
                : "Không còn bài hát phù hợp chưa có trong playlist này."}
            </p>
          ) : (
            <ul className="mt-3 max-h-64 divide-y divide-[var(--separator)] overflow-y-auto rounded-xl border border-[var(--separator)]">
              {candidateLibraryTracks.map((track) => (
                <li
                  key={track.id}
                  className="flex items-center justify-between gap-3 px-3.5 py-2.5"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <TrackArtwork
                      track={track}
                      sizeClass="h-9 w-9"
                      iconSizeClass="h-4 w-4"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[14px] font-semibold text-[var(--label)]">
                        {track.title}
                      </p>
                      <p className="truncate text-[12px] text-[var(--label-2)]">{track.artist}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleAddTrack(track.id)}
                    className="apple-press inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-xl bg-[var(--fill-subtle)] px-3 text-[13px] font-semibold text-[var(--accent-text)] hover:opacity-85 disabled:opacity-50 min-[900px]:min-h-[32px]"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Thêm</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}

      {/* Track List — Content layer (opaque --bg-cell, NEVER .apple-glass) */}
      <section
        ref={paging.containerRef}
        aria-label="Danh sách bài hát trong playlist"
        className="rounded-2xl border border-[var(--separator)] bg-[var(--bg-cell)]"
      >
        <div className="border-b border-[var(--separator)] px-5 py-4">
          <h2 className="text-[17px] font-semibold text-[var(--label)]">Bài hát trong playlist</h2>
        </div>

        {isLoading ? (
          <div className="flex items-center gap-3 px-5 py-8 text-[14px] text-[var(--label-2)]">
            <Disc3 className="h-4 w-4 animate-spin" aria-hidden="true" />
            <span>Đang tải danh sách bài hát...</span>
          </div>
        ) : tracks.length === 0 ? (
          <div className="px-5 py-10 text-center">
            <ListMusic className="mx-auto h-8 w-8 text-[var(--label-2)]" aria-hidden="true" />
            <p className="mt-2.5 text-[15px] font-medium text-[var(--label)]">
              Playlist này chưa có bài hát nào
            </p>
            <p className="mt-1 text-[14px] text-[var(--label-2)]">
              Thêm nhạc từ thư viện cá nhân hoặc tìm bài hát mới trên YouTube để lưu vào playlist.
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => setShowAddTracks(true)}
                className="apple-press inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--fill-subtle)] px-4 text-[14px] font-semibold text-[var(--accent-text)] hover:opacity-85 min-[900px]:min-h-[36px]"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>Chọn từ thư viện</span>
              </button>
              <button
                type="button"
                onClick={onGoToSearch}
                className="apple-press inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--separator)] bg-[var(--bg-grouped)] px-4 text-[14px] font-medium text-[var(--label)] hover:bg-[var(--fill-subtle)] min-[900px]:min-h-[36px]"
              >
                <Search className="h-4 w-4" aria-hidden="true" />
                <span>Tìm trên YouTube</span>
              </button>
            </div>
          </div>
        ) : (
          <>
          <ul className="divide-y divide-[var(--separator)]">
            {pagedTracks.map((track, pageIdx) => {
              const index = (paging.page - 1) * PLAYLIST_TRACKS_PAGE_SIZE + pageIdx;
              const isCurrent = currentTrack?.id === track.id;
              const isRowPlaying = isCurrent && isPlaying;
              const durationLabel = track.durationSec > 0 ? formatDuration(track.durationSec) : null;
              const canMoveUp = index > 0;
              const canMoveDown = index < tracks.length - 1;

              return (
                <li
                  key={track.id}
                  onClick={() => handleTrackRowPlay(track)}
                  className="apple-row group flex items-center justify-between gap-2 px-4 py-3 sm:px-5"
                >
                  <div
                    role="button"
                    tabIndex={0}
                    aria-label={isRowPlaying ? `Tạm dừng ${track.title}` : `Phát ${track.title}`}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        handleTrackRowPlay(track);
                      }
                    }}
                    className="flex min-w-0 flex-1 items-center gap-3 rounded-xl text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
                  >
                    <span className="hidden w-5 shrink-0 items-center justify-center text-[13px] tabular-nums text-[var(--label-2)] sm:inline-flex">
                      {isCurrent ? (
                        <PlayingEqualizer isPlaying={isRowPlaying} />
                      ) : (
                        index + 1
                      )}
                    </span>

                    <div className="relative h-10 w-10 shrink-0 overflow-hidden rounded-lg border border-[var(--separator)]">
                      <TrackArtwork
                        track={track}
                        isPlaying={isRowPlaying}
                        sizeClass="h-10 w-10"
                        iconSizeClass="h-4 w-4"
                      />
                      <span
                        aria-hidden="true"
                        className={`apple-transition-fade absolute inset-0 flex items-center justify-center bg-black/50 text-white ${
                          isCurrent
                            ? "opacity-100"
                            : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"
                        }`}
                      >
                        {isRowPlaying ? (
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

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <p
                          className="truncate text-[15px] font-semibold"
                          style={{ color: isCurrent ? "var(--accent-text)" : "var(--label)" }}
                        >
                          {track.title}
                        </p>
                        {isCurrent ? (
                          <>
                            <PlayingEqualizer
                              isPlaying={isRowPlaying}
                              className="shrink-0 sm:hidden"
                            />
                            <span className="sr-only">
                              {isRowPlaying ? "Đang phát" : "Tạm dừng"}
                            </span>
                          </>
                        ) : null}
                      </div>
                      <p className="truncate text-[13px] text-[var(--label-2)]">
                        {track.artist}
                        {durationLabel ? ` · ${durationLabel}` : ""}
                        {track.sourceType === "upload" ? " · Tải lên" : " · YouTube"}
                      </p>
                    </div>
                  </div>

                  <div
                    className="flex shrink-0 items-center gap-0.5"
                    onClick={(event) => event.stopPropagation()}
                  >
                    <OfflineDownloadButton track={track} />

                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        startRadio(track);
                        useToastStore
                          .getState()
                          .showToast(`Đã tạo Radio theo ${track.title}`, { tone: "success" });
                      }}
                      aria-label={`Tạo Radio từ bài ${track.title}`}
                      title="Tạo Radio từ bài này"
                      className="apple-press hidden items-center justify-center rounded-lg text-[var(--label-2)] hover:bg-[var(--fill-subtle)] hover:text-[var(--label)] min-[900px]:flex min-[900px]:h-8 min-[900px]:w-8 min-[900px]:min-h-[28px] min-[900px]:min-w-[28px]"
                    >
                      <Radio className="h-4 w-4" aria-hidden="true" />
                    </button>

                    <button
                      type="button"
                      disabled={!canMoveUp || saving}
                      onClick={(event) => {
                        event.stopPropagation();
                        void handleMoveTrack(index, index - 1);
                      }}
                      aria-label={`Đưa ${track.title} lên`}
                      title="Đưa lên"
                      className="apple-press flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-[var(--label-2)] hover:bg-[var(--fill-subtle)] hover:text-[var(--label)] disabled:cursor-not-allowed disabled:opacity-30 min-[900px]:h-8 min-[900px]:w-8 min-[900px]:min-h-[28px] min-[900px]:min-w-[28px]"
                    >
                      <ChevronUp className="h-4 w-4" aria-hidden="true" />
                    </button>

                    <button
                      type="button"
                      disabled={!canMoveDown || saving}
                      onClick={(event) => {
                        event.stopPropagation();
                        void handleMoveTrack(index, index + 1);
                      }}
                      aria-label={`Đưa ${track.title} xuống`}
                      title="Đưa xuống"
                      className="apple-press flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-[var(--label-2)] hover:bg-[var(--fill-subtle)] hover:text-[var(--label)] disabled:cursor-not-allowed disabled:opacity-30 min-[900px]:h-8 min-[900px]:w-8 min-[900px]:min-h-[28px] min-[900px]:min-w-[28px]"
                    >
                      <ChevronDown className="h-4 w-4" aria-hidden="true" />
                    </button>

                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        playNext(track);
                        useToastStore.getState().showToast("Đã thêm vào phát tiếp theo");
                      }}
                      aria-label={`Phát tiếp theo ${track.title}`}
                      title="Phát tiếp theo"
                      className="apple-press hidden items-center justify-center rounded-lg text-[var(--label-2)] hover:bg-[var(--fill-subtle)] hover:text-[var(--label)] min-[900px]:flex min-[900px]:h-8 min-[900px]:w-8 min-[900px]:min-h-[28px] min-[900px]:min-w-[28px]"
                    >
                      <ListPlus className="h-4 w-4" aria-hidden="true" />
                    </button>

                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        enqueue(track);
                        useToastStore.getState().showToast("Đã thêm vào hàng đợi");
                      }}
                      aria-label={`Thêm ${track.title} vào hàng đợi`}
                      title="Thêm vào hàng đợi"
                      className="apple-press hidden items-center justify-center rounded-lg text-[var(--label-2)] hover:bg-[var(--fill-subtle)] hover:text-[var(--label)] min-[900px]:flex min-[900px]:h-8 min-[900px]:w-8 min-[900px]:min-h-[28px] min-[900px]:min-w-[28px]"
                    >
                      <ListEnd className="h-4 w-4" aria-hidden="true" />
                    </button>

                    <button
                      type="button"
                      disabled={saving}
                      onClick={(event) => {
                        event.stopPropagation();
                        void handleRemoveTrack(track.id);
                      }}
                      aria-label={`Xóa ${track.title} khỏi playlist`}
                      title="Xóa khỏi playlist"
                      className="apple-press flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-[var(--label-2)] hover:bg-[var(--fill-subtle)] hover:text-[var(--danger-text)] disabled:opacity-40 min-[900px]:h-8 min-[900px]:w-8 min-[900px]:min-h-[28px] min-[900px]:min-w-[28px]"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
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
              ariaLabel="Phân trang bài hát trong playlist"
            />
          </div>
          </>
        )}
      </section>
    </section>
  );
}
