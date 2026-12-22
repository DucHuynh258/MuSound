"use client";

import type { Playlist, Track } from "@musound/shared";
import { AlertCircle, Check, Disc3, FolderPlus, ListMusic, Plus, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAnimatedPresence } from "../hooks/useAnimatedPresence";
import { useDialogA11y } from "../hooks/useDialogA11y";
import { ApiError } from "../lib/api";
import { usePlaylistsStore } from "../store/playlistsStore";
import { CreatePlaylistForm } from "./CreatePlaylistForm";
import { PlaylistArtwork } from "./PlaylistArtwork";
import { Portal } from "./Portal";

interface PlaylistPickerButtonProps {
  trackTitle: string;
  trackId?: string;
  resolveTrack?: () => Promise<Track>;
  disabled?: boolean;
  theme?: "adaptive" | "immersive";
  controlledOpen?: boolean;
  onControlledOpenChange?: (open: boolean) => void;
  hideTrigger?: boolean;
}

export function PlaylistPickerButton({
  trackTitle,
  trackId,
  resolveTrack,
  disabled = false,
  theme = "adaptive",
  controlledOpen,
  onControlledOpenChange,
  hideTrigger = false,
}: PlaylistPickerButtonProps) {
  const playlists = usePlaylistsStore((state) => state.playlists);
  const loaded = usePlaylistsStore((state) => state.loaded);
  const loadPlaylists = usePlaylistsStore((state) => state.loadPlaylists);
  const addTrackToPlaylist = usePlaylistsStore((state) => state.addTrackToPlaylist);

  const [internalOpen, setInternalOpen] = useState(false);
  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? controlledOpen : internalOpen;
  const setOpen = useCallback(
    (next: boolean) => {
      if (isControlled) {
        onControlledOpenChange?.(next);
      } else {
        setInternalOpen(next);
      }
    },
    [isControlled, onControlledOpenChange]
  );

  const [showCreateForm, setShowCreateForm] = useState(false);
  const [addingPlaylistId, setAddingPlaylistId] = useState<string | null>(null);
  const [addedPlaylistId, setAddedPlaylistId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const dialogPresence = useAnimatedPresence(open, { durationMs: 240 });
  const dialogRef = useRef<HTMLDivElement | null>(null);

  const handleClose = useCallback(() => {
    setOpen(false);
  }, [setOpen]);

  useEffect(() => {
    if (open) {
      setError(null);
      setAddedPlaylistId(null);
      setShowCreateForm(false);
    }
  }, [open]);

  useEffect(() => {
    if (open && !loaded) {
      void loadPlaylists();
    }
  }, [open, loaded, loadPlaylists]);

  useDialogA11y({
    open,
    onClose: handleClose,
    containerRef: dialogRef,
  });

  async function handleSelectPlaylist(playlist: Playlist) {
    setError(null);
    setAddingPlaylistId(playlist.id);
    try {
      let resolvedId = trackId;
      if (!resolvedId && resolveTrack) {
        const track = await resolveTrack();
        resolvedId = track.id;
      }
      if (!resolvedId) {
        setError("Không xác định được mã bài hát");
        return;
      }
      await addTrackToPlaylist(playlist.id, resolvedId);
      setAddedPlaylistId(playlist.id);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else if (err instanceof Error && err.message) {
        setError(err.message);
      } else {
        setError("Không thể thêm bài hát vào playlist");
      }
    } finally {
      setAddingPlaylistId(null);
    }
  }

  return (
    <>
      {!hideTrigger ? (
        <button
          type="button"
          disabled={disabled}
          onClick={(event) => {
            event.stopPropagation();
            setError(null);
            setAddedPlaylistId(null);
            setShowCreateForm(false);
            setOpen(true);
          }}
          title="Thêm vào playlist"
          aria-label={`Thêm ${trackTitle} vào playlist`}
          className={`apple-press flex h-11 w-11 min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-lg disabled:cursor-not-allowed disabled:opacity-50 min-[900px]:h-8 min-[900px]:w-8 min-[900px]:min-h-[28px] min-[900px]:min-w-[28px] ${
            theme === "immersive"
              ? "text-white/85 hover:bg-white/15 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/85"
              : "text-[var(--label-2)] hover:bg-[var(--fill-subtle)] hover:text-[var(--label)]"
          }`}
        >
          <FolderPlus className="h-4 w-4" aria-hidden="true" />
        </button>
      ) : null}

      {dialogPresence.shouldRender ? (
        <Portal>
          <div
            aria-hidden={!dialogPresence.isVisible || undefined}
            data-state={dialogPresence.isVisible ? "open" : "closed"}
            className={`apple-transition-fade fixed inset-0 z-50 flex items-end justify-center bg-black/45 p-0 min-[900px]:items-center min-[900px]:p-4 ${
              dialogPresence.isVisible ? "opacity-100" : "pointer-events-none opacity-0"
            }`}
            onClick={(event) => {
              event.stopPropagation();
              setOpen(false);
            }}
          >
            <div
              ref={dialogRef}
              role="dialog"
              tabIndex={-1}
              aria-modal="true"
              aria-label={`Thêm ${trackTitle} vào playlist`}
              data-state={dialogPresence.isVisible ? "open" : "closed"}
              onClick={(event) => event.stopPropagation()}
              className={`apple-glass-floating apple-transition-sheet flex max-h-[80dvh] w-full flex-col rounded-t-3xl border border-[var(--separator)] p-5 pt-3 min-[900px]:max-w-md min-[900px]:rounded-2xl min-[900px]:pt-5 ${
                dialogPresence.isVisible
                  ? "translate-y-0 opacity-100 min-[900px]:translate-y-0 min-[900px]:scale-100"
                  : "translate-y-full opacity-0 min-[900px]:translate-y-3 min-[900px]:scale-[0.96]"
              }`}
            >
            <div
              aria-hidden="true"
              className="mx-auto mb-3 h-1 w-9 shrink-0 rounded-full bg-[var(--separator)] min-[900px]:hidden"
            />
            <div className="flex items-start justify-between gap-3 border-b border-[var(--separator)] pb-3">
              <div className="min-w-0">
                <h3 className="text-[17px] font-semibold text-[var(--label)]">
                  Thêm vào playlist
                </h3>
                <p className="mt-0.5 truncate text-[13px] text-[var(--label-2)]">{trackTitle}</p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Đóng hộp thoại thêm vào playlist"
                className="apple-press flex h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-full bg-[var(--fill-subtle)] text-[var(--label)] hover:opacity-80 min-[900px]:h-8 min-[900px]:w-8 min-[900px]:min-h-[28px] min-[900px]:min-w-[28px]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {error ? (
              <div
                role="alert"
                className="mt-3 flex items-center gap-2 rounded-xl border px-3 py-2.5 text-[13px]"
                style={{
                  backgroundColor: "var(--danger-bg)",
                  borderColor: "var(--danger-border)",
                  color: "var(--danger-text)",
                }}
              >
                <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{error}</span>
              </div>
            ) : null}

            <div className="mt-3 min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
              {showCreateForm ? (
                <div className="rounded-xl border border-[var(--separator)] bg-[var(--bg-cell)] p-3">
                  <CreatePlaylistForm
                    compact
                    onCreated={(created) => {
                      setShowCreateForm(false);
                      void handleSelectPlaylist(created);
                    }}
                    onCancel={() => setShowCreateForm(false)}
                  />
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowCreateForm(true)}
                  className="apple-press flex min-h-[44px] w-full items-center gap-3 rounded-xl border border-dashed border-[var(--separator)] px-3 py-2 text-left text-[14px] font-semibold text-[var(--accent-text)] hover:bg-[var(--fill-subtle)]"
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--fill-subtle)]">
                    <Plus className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <span>Tạo playlist mới và thêm bài này</span>
                </button>
              )}

              {playlists.length === 0 && !showCreateForm ? (
                <div className="px-4 py-6 text-center">
                  <ListMusic
                    className="mx-auto h-7 w-7 text-[var(--label-2)]"
                    aria-hidden="true"
                  />
                  <p className="mt-2 text-[14px] font-medium text-[var(--label)]">
                    Bạn chưa có playlist nào
                  </p>
                  <p className="mt-1 text-[13px] text-[var(--label-2)]">
                    Nhấn &ldquo;Tạo playlist mới và thêm bài này&rdquo; ở trên để bắt đầu.
                  </p>
                </div>
              ) : (
                <ul className="space-y-1.5">
                  {playlists.map((playlist) => {
                    const isAdding = addingPlaylistId === playlist.id;
                    const isAdded = addedPlaylistId === playlist.id;
                    return (
                      <li key={playlist.id}>
                        <button
                          type="button"
                          disabled={Boolean(addingPlaylistId)}
                          onClick={() => void handleSelectPlaylist(playlist)}
                          className="apple-row flex min-h-[52px] w-full items-center justify-between gap-3 rounded-xl border border-[var(--separator)] bg-[var(--bg-cell)] px-3 py-2 text-left disabled:opacity-60"
                        >
                          <div className="flex min-w-0 flex-1 items-center gap-3">
                            <PlaylistArtwork
                              coverUrl={playlist.coverUrl}
                              name={playlist.name}
                              sizeClass="h-10 w-10"
                              iconSizeClass="h-4 w-4"
                              roundedClass="rounded-lg"
                            />
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-[14px] font-semibold text-[var(--label)]">
                                {playlist.name}
                              </p>
                              <p className="text-[12px] text-[var(--label-2)]">
                                {playlist.trackCount ?? 0} bài hát
                              </p>
                            </div>
                          </div>

                          <span className="shrink-0 text-[13px] font-semibold">
                            {isAdding ? (
                              <Disc3
                                className="h-4 w-4 animate-spin text-[var(--label-2)]"
                                aria-hidden="true"
                              />
                            ) : isAdded ? (
                              <span className="inline-flex items-center gap-1 text-[var(--accent-text)]">
                                <Check className="h-4 w-4" aria-hidden="true" />
                                <span>Đã thêm</span>
                              </span>
                            ) : (
                              <Plus className="h-4 w-4 text-[var(--label-2)]" aria-hidden="true" />
                            )}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
          </div>
        </Portal>
      ) : null}
    </>
  );
}
