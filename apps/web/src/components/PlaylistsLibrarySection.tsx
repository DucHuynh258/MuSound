"use client";

import { AlertCircle, ChevronRight, Disc3, Download, ListMusic, Plus, RefreshCw } from "lucide-react";
import { useMemo, useState } from "react";
import { useAnimatedPresence } from "../hooks/useAnimatedPresence";
import { usePagination } from "../hooks/usePagination";
import { paginate } from "../lib/pagination";
import { usePlaylistsStore } from "../store/playlistsStore";
import { CreatePlaylistForm } from "./CreatePlaylistForm";
import { ImportYouTubePlaylistDialog } from "./ImportYouTubePlaylistDialog";
import { Pager } from "./Pager";
import { PlaylistArtwork } from "./PlaylistArtwork";

const PLAYLISTS_PAGE_SIZE = 12;

interface PlaylistsLibrarySectionProps {
  onSelectPlaylist: (playlistId: string) => void;
}

export function PlaylistsLibrarySection({ onSelectPlaylist }: PlaylistsLibrarySectionProps) {
  const playlists = usePlaylistsStore((state) => state.playlists);
  const loadingList = usePlaylistsStore((state) => state.loadingList);
  const error = usePlaylistsStore((state) => state.error);
  const loadPlaylists = usePlaylistsStore((state) => state.loadPlaylists);
  const [showCreate, setShowCreate] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const createPresence = useAnimatedPresence(showCreate, { durationMs: 260 });
  const paging = usePagination(playlists.length, PLAYLISTS_PAGE_SIZE);
  const paged = useMemo(
    () => paginate(playlists, paging.page, PLAYLISTS_PAGE_SIZE),
    [playlists, paging.page]
  );

  return (
    <section
      ref={paging.containerRef}
      aria-label="Playlist của bạn"
      className="rounded-2xl border border-[var(--separator)] bg-[var(--bg-cell)]"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--separator)] px-5 py-4">
        <div>
          <h2 className="text-[17px] font-semibold text-[var(--label)]">Playlist của tôi</h2>
          <p className="mt-0.5 text-[13px] text-[var(--label-2)]">
            {playlists.length > 0
              ? `${playlists.length} playlist đã lưu`
              : "Sắp xếp bài hát theo tâm trạng hoặc hoạt động"}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadPlaylists()}
            disabled={loadingList}
            aria-label="Làm mới danh sách playlist"
            className="apple-press flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-[var(--label-2)] hover:bg-[var(--fill-subtle)] hover:text-[var(--label)] disabled:opacity-50 min-[900px]:h-8 min-[900px]:w-8 min-[900px]:min-h-[28px] min-[900px]:min-w-[28px]"
          >
            <RefreshCw
              className={`h-4 w-4 ${loadingList ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
          </button>

          <button
            type="button"
            onClick={() => setShowImport(true)}
            className="apple-press flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--fill-subtle)] px-3.5 text-[14px] font-semibold text-[var(--label)] hover:opacity-85 min-[900px]:min-h-[34px] min-[900px]:text-[13px]"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            <span>Nhập từ YouTube</span>
          </button>

          <button
            type="button"
            onClick={() => setShowCreate((prev) => !prev)}
            className="apple-press flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--fill-subtle)] px-3.5 text-[14px] font-semibold text-[var(--accent-text)] hover:opacity-85 min-[900px]:min-h-[34px] min-[900px]:text-[13px]"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Tạo playlist</span>
          </button>
        </div>
      </div>

      {createPresence.shouldRender ? (
        <div
          data-open={createPresence.isVisible ? "true" : "false"}
          aria-hidden={!createPresence.isVisible || undefined}
          className={`apple-collapse ${createPresence.isVisible ? "" : "pointer-events-none"}`}
        >
          <div className="min-h-0 overflow-hidden">
            <div className="border-b border-[var(--separator)] px-5 py-4">
              <CreatePlaylistForm
                onCreated={(created) => {
                  setShowCreate(false);
                  onSelectPlaylist(created.id);
                }}
                onCancel={() => setShowCreate(false)}
              />
            </div>
          </div>
        </div>
      ) : null}

      {error ? (
        <div className="p-5">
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
              onClick={() => void loadPlaylists()}
              className="apple-press min-h-[44px] shrink-0 rounded-lg px-3 text-[13px] font-semibold underline underline-offset-4 min-[900px]:min-h-[36px]"
            >
              Thử lại
            </button>
          </div>
        </div>
      ) : loadingList && playlists.length === 0 ? (
        <div className="flex items-center gap-3 px-5 py-8 text-[14px] text-[var(--label-2)]">
          <Disc3 className="h-4 w-4 animate-spin" aria-hidden="true" />
          <span>Đang tải danh sách playlist...</span>
        </div>
      ) : playlists.length === 0 ? (
        <div className="px-5 py-8 text-center">
          <ListMusic className="mx-auto h-8 w-8 text-[var(--label-2)]" aria-hidden="true" />
          <p className="mt-2.5 text-[15px] font-medium text-[var(--label)]">
            Chưa có playlist nào
          </p>
          <p className="mt-1 text-[14px] text-[var(--label-2)]">
            Tạo playlist đầu tiên để gom những bài hát yêu thích và phát liền mạch.
          </p>
          {!showCreate && !createPresence.shouldRender ? (
            <button
              type="button"
              onClick={() => setShowCreate(true)}
              className="apple-press mt-4 inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl px-4 text-[14px] font-semibold text-white hover:opacity-95 min-[900px]:min-h-[36px]"
              style={{ backgroundColor: "var(--accent-fill)" }}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Tạo playlist đầu tiên</span>
            </button>
          ) : null}
        </div>
      ) : (
        <ul className="divide-y divide-[var(--separator)]">
          {paged.pageItems.map((playlist) => (
            <li key={playlist.id}>
              <button
                type="button"
                onClick={() => onSelectPlaylist(playlist.id)}
                className="apple-row flex min-h-[60px] w-full items-center justify-between gap-3 px-4 py-3 text-left sm:px-5"
              >
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <PlaylistArtwork
                    coverUrl={playlist.coverUrl}
                    name={playlist.name}
                    sizeClass="h-12 w-12"
                    iconSizeClass="h-5 w-5"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[15px] font-semibold text-[var(--label)]">
                      {playlist.name}
                    </p>
                    <p className="truncate text-[13px] text-[var(--label-2)]">
                      {playlist.trackCount ?? 0} bài hát
                      {playlist.description ? ` · ${playlist.description}` : ""}
                    </p>
                  </div>
                </div>

                <ChevronRight
                  className="h-4 w-4 shrink-0 text-[var(--label-2)]"
                  aria-hidden="true"
                />
              </button>
            </li>
          ))}
        </ul>
      )}
      {!error && paged.pageItems.length > 0 && paged.totalPages > 1 ? (
        <div className="border-t border-[var(--separator)] px-5 pb-4 pt-2">
          <Pager
            page={paged.page}
            totalPages={paged.totalPages}
            onPageChange={paging.setPage}
            ariaLabel="Phân trang danh sách playlist"
          />
        </div>
      ) : null}

      <ImportYouTubePlaylistDialog
        open={showImport}
        onClose={() => setShowImport(false)}
        onOpenPlaylist={(playlistId) => onSelectPlaylist(playlistId)}
      />
    </section>
  );
}
