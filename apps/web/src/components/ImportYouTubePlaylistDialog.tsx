"use client";

import {
  type ImportYouTubePlaylistResponse,
  MAX_IMPORT_PLAYLIST_TRACKS,
  extractYouTubePlaylistId,
} from "@musound/shared";
import { AlertCircle, CheckCircle2, Disc3, Link2, X } from "lucide-react";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { useAnimatedPresence } from "../hooks/useAnimatedPresence";
import { useDialogA11y } from "../hooks/useDialogA11y";
import { ApiError } from "../lib/api";
import { usePlaylistsStore } from "../store/playlistsStore";
import { Portal } from "./Portal";

type ImportTargetMode = "new" | "existing";

interface ImportYouTubePlaylistDialogProps {
  open: boolean;
  onClose: () => void;
  initialUrl?: string;
  onImported?: (result: ImportYouTubePlaylistResponse) => void;
  onOpenPlaylist?: (playlistId: string) => void;
}

export function ImportYouTubePlaylistDialog({
  open,
  onClose,
  initialUrl = "",
  onImported,
  onOpenPlaylist,
}: ImportYouTubePlaylistDialogProps) {
  const playlists = usePlaylistsStore((state) => state.playlists);
  const loaded = usePlaylistsStore((state) => state.loaded);
  const loadPlaylists = usePlaylistsStore((state) => state.loadPlaylists);
  const importYouTubePlaylist = usePlaylistsStore((state) => state.importYouTubePlaylist);
  const clearError = usePlaylistsStore((state) => state.clearError);

  const [url, setUrl] = useState(initialUrl);
  const [mode, setMode] = useState<ImportTargetMode>("new");
  const [customName, setCustomName] = useState("");
  const [targetPlaylistId, setTargetPlaylistId] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ImportYouTubePlaylistResponse | null>(null);
  const dialogPresence = useAnimatedPresence(open, { durationMs: 240 });
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const urlInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    setUrl(initialUrl);
    setMode("new");
    setCustomName("");
    setTargetPlaylistId(usePlaylistsStore.getState().playlists[0]?.id ?? "");
    setError(null);
    setResult(null);
  }, [open, initialUrl]);

  useEffect(() => {
    if (open && !loaded) {
      void loadPlaylists();
    }
  }, [open, loaded, loadPlaylists]);

  useEffect(() => {
    if (open && mode === "existing" && !targetPlaylistId && playlists[0]?.id) {
      setTargetPlaylistId(playlists[0].id);
    }
  }, [open, mode, targetPlaylistId, playlists]);

  const handleClose = useCallback(() => {
    if (submitting) {
      return;
    }
    clearError();
    onClose();
  }, [submitting, clearError, onClose]);

  useDialogA11y({
    open,
    onClose: handleClose,
    containerRef: dialogRef,
    initialFocusRef: urlInputRef,
    canEscape: !submitting,
  });

  if (!dialogPresence.shouldRender) {
    return null;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedUrl = url.trim();
    if (!trimmedUrl) {
      setError("Vui lòng dán đường dẫn playlist YouTube");
      return;
    }
    if (!extractYouTubePlaylistId(trimmedUrl)) {
      setError(
        "Đường dẫn playlist YouTube không hợp lệ. Hãy dán link playlist từ YouTube hoặc YouTube Music."
      );
      return;
    }
    if (mode === "existing" && !targetPlaylistId) {
      setError("Vui lòng chọn playlist đích");
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const imported = await importYouTubePlaylist({
        url: trimmedUrl,
        ...(mode === "new" && customName.trim() ? { name: customName.trim() } : {}),
        ...(mode === "existing" ? { targetPlaylistId } : {}),
      });
      setResult(imported);
      onImported?.(imported);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else if (err instanceof Error && err.message) {
        setError(err.message);
      } else {
        setError("Không thể nhập playlist từ YouTube. Vui lòng thử lại.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Portal>
      <div
        aria-hidden={!dialogPresence.isVisible || undefined}
        data-state={dialogPresence.isVisible ? "open" : "closed"}
        className={`apple-transition-fade fixed inset-0 z-50 flex items-end justify-center bg-black/45 p-0 min-[900px]:items-center min-[900px]:p-4 ${
          dialogPresence.isVisible ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
        onClick={(event) => {
          event.stopPropagation();
          handleClose();
        }}
      >
        <div
          ref={dialogRef}
          role="dialog"
          tabIndex={-1}
          aria-modal="true"
          aria-label="Nhập playlist từ YouTube"
          data-state={dialogPresence.isVisible ? "open" : "closed"}
          onClick={(event) => event.stopPropagation()}
          className={`apple-glass-floating apple-transition-sheet flex max-h-[85dvh] w-full flex-col rounded-t-3xl border border-[var(--separator)] p-5 pt-3 min-[900px]:max-w-md min-[900px]:rounded-2xl min-[900px]:pt-5 ${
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
              Nhập playlist từ YouTube
            </h3>
            <p className="mt-0.5 text-[13px] text-[var(--label-2)]">
              Tối đa {MAX_IMPORT_PLAYLIST_TRACKS} bài mỗi lần, tự bỏ qua bài trùng lặp.
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={submitting}
            aria-label="Đóng hộp thoại nhập playlist"
            className="apple-press flex h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-full bg-[var(--fill-subtle)] text-[var(--label)] hover:opacity-80 disabled:opacity-50 min-[900px]:h-8 min-[900px]:w-8 min-[900px]:min-h-[28px] min-[900px]:min-w-[28px]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {result ? (
          <div className="mt-4 space-y-4">
            <div className="rounded-xl border border-[var(--separator)] bg-[var(--bg-cell)] p-4">
              <div className="flex items-start gap-3">
                <CheckCircle2
                  className="mt-0.5 h-5 w-5 shrink-0 text-[var(--accent-text)]"
                  aria-hidden="true"
                />
                <div className="min-w-0 flex-1 space-y-1.5">
                  <p className="text-[15px] font-semibold text-[var(--label)]">
                    Đã nhập vào &ldquo;{result.playlist.name}&rdquo;
                  </p>
                  <p className="text-[14px] text-[var(--label-2)]">
                    Đã thêm{" "}
                    <span className="font-semibold text-[var(--label)]">
                      {result.importedCount}
                    </span>{" "}
                    bài hát · Bỏ qua{" "}
                    <span className="font-semibold text-[var(--label)]">
                      {result.skippedCount}
                    </span>{" "}
                    bài trùng lặp.
                  </p>
                  {result.truncated ? (
                    <p className="rounded-lg bg-[var(--fill-subtle)] px-3 py-2 text-[13px] text-[var(--label)]">
                      Playlist gốc vượt giới hạn nên hệ thống chỉ nhập{" "}
                      {MAX_IMPORT_PLAYLIST_TRACKS} bài đầu tiên.
                    </p>
                  ) : null}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {onOpenPlaylist ? (
                <button
                  type="button"
                  onClick={() => {
                    const id = result.playlist.id;
                    onClose();
                    onOpenPlaylist(id);
                  }}
                  className="apple-press flex min-h-[44px] flex-1 items-center justify-center rounded-xl px-4 text-[14px] font-semibold text-white hover:opacity-95 min-[900px]:min-h-[38px]"
                  style={{ backgroundColor: "var(--accent-fill)" }}
                >
                  Mở playlist
                </button>
              ) : null}
              <button
                type="button"
                onClick={handleClose}
                className="apple-press flex min-h-[44px] items-center justify-center rounded-xl bg-[var(--fill-subtle)] px-4 text-[14px] font-medium text-[var(--label)] hover:opacity-85 min-[900px]:min-h-[38px]"
              >
                Đóng
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} noValidate className="mt-4 space-y-4 overflow-y-auto">
            <div className="space-y-1.5">
              <label
                htmlFor="import-youtube-playlist-url"
                className="block text-[13px] font-medium text-[var(--label)]"
              >
                Đường dẫn playlist YouTube / YouTube Music
              </label>
              <div className="relative">
                <Link2
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--label-2)]"
                  aria-hidden="true"
                />
                <input
                  ref={urlInputRef}
                  id="import-youtube-playlist-url"
                  type="url"
                  value={url}
                  onChange={(event) => {
                    setUrl(event.target.value);
                    if (error) {
                      setError(null);
                    }
                  }}
                  placeholder="https://www.youtube.com/playlist?list=..."
                  disabled={submitting}
                  autoFocus
                  className="min-h-[44px] w-full rounded-xl border border-[var(--separator)] bg-[var(--bg-grouped)] pl-9 pr-3 text-[15px] text-[var(--label)] placeholder:text-[var(--label-2)] min-[900px]:min-h-[38px] min-[900px]:text-[14px]"
                />
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-[13px] font-medium text-[var(--label)]">Đích lưu playlist</p>
              <div
                role="radiogroup"
                aria-label="Chọn đích nhập playlist"
                className="grid grid-cols-2 gap-1 rounded-xl bg-[var(--fill-subtle)] p-1"
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={mode === "new"}
                  disabled={submitting}
                  onClick={() => {
                    setMode("new");
                    setError(null);
                  }}
                  className="apple-press-subtle min-h-[44px] rounded-lg px-2 text-[13px] transition-colors min-[900px]:min-h-[34px]"
                  style={{
                    backgroundColor: mode === "new" ? "var(--bg-cell)" : "transparent",
                    color: mode === "new" ? "var(--label)" : "var(--label-2)",
                    fontWeight: mode === "new" ? 600 : 500,
                  }}
                >
                  Tạo playlist mới
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={mode === "existing"}
                  disabled={submitting}
                  onClick={() => {
                    setMode("existing");
                    setError(null);
                  }}
                  className="apple-press-subtle min-h-[44px] rounded-lg px-2 text-[13px] transition-colors min-[900px]:min-h-[34px]"
                  style={{
                    backgroundColor: mode === "existing" ? "var(--bg-cell)" : "transparent",
                    color: mode === "existing" ? "var(--label)" : "var(--label-2)",
                    fontWeight: mode === "existing" ? 600 : 500,
                  }}
                >
                  Playlist có sẵn
                </button>
              </div>
            </div>

            {mode === "new" ? (
              <div className="space-y-1.5">
                <label
                  htmlFor="import-youtube-playlist-name"
                  className="block text-[13px] font-medium text-[var(--label)]"
                >
                  Tên playlist (không bắt buộc)
                </label>
                <input
                  id="import-youtube-playlist-name"
                  type="text"
                  value={customName}
                  onChange={(event) => setCustomName(event.target.value)}
                  placeholder="Để trống để dùng tên gốc trên YouTube"
                  maxLength={120}
                  disabled={submitting}
                  className="min-h-[44px] w-full rounded-xl border border-[var(--separator)] bg-[var(--bg-grouped)] px-3 text-[15px] text-[var(--label)] placeholder:text-[var(--label-2)] min-[900px]:min-h-[38px] min-[900px]:text-[14px]"
                />
              </div>
            ) : (
              <div className="space-y-1.5">
                <label
                  htmlFor="import-youtube-target-playlist"
                  className="block text-[13px] font-medium text-[var(--label)]"
                >
                  Chọn playlist hiện có
                </label>
                {playlists.length === 0 ? (
                  <p className="rounded-xl border border-[var(--separator)] bg-[var(--bg-cell)] px-3 py-2.5 text-[13px] text-[var(--label-2)]">
                    Bạn chưa có playlist nào. Hãy chọn &ldquo;Tạo playlist mới&rdquo;.
                  </p>
                ) : (
                  <select
                    id="import-youtube-target-playlist"
                    value={targetPlaylistId}
                    onChange={(event) => setTargetPlaylistId(event.target.value)}
                    disabled={submitting}
                    className="min-h-[44px] w-full rounded-xl border border-[var(--separator)] bg-[var(--bg-grouped)] px-3 text-[15px] text-[var(--label)] min-[900px]:min-h-[38px] min-[900px]:text-[14px]"
                  >
                    {playlists.map((playlist) => (
                      <option key={playlist.id} value={playlist.id}>
                        {playlist.name} ({playlist.trackCount ?? 0} bài hát)
                      </option>
                    ))}
                  </select>
                )}
              </div>
            )}

            {submitting ? (
              <div
                aria-live="polite"
                className="flex items-center gap-2.5 rounded-xl border border-[var(--separator)] bg-[var(--bg-cell)] px-3 py-2.5 text-[13px] text-[var(--label-2)]"
              >
                <Disc3 className="h-4 w-4 shrink-0 animate-spin text-[var(--accent-text)]" aria-hidden="true" />
                <span>Đang phân tích playlist từ YouTube...</span>
              </div>
            ) : null}

            {error ? (
              <div
                role="alert"
                className="flex items-center gap-2 rounded-xl border px-3 py-2.5 text-[13px]"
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

            <div className="flex items-center gap-2 pt-1">
              <button
                type="submit"
                disabled={submitting || (mode === "existing" && playlists.length === 0)}
                className="apple-press flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl px-4 text-[14px] font-semibold text-white hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-60 min-[900px]:min-h-[38px]"
                style={{ backgroundColor: "var(--accent-fill)" }}
              >
                {submitting ? (
                  <>
                    <Disc3 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    <span>Đang nhập...</span>
                  </>
                ) : (
                  <span>Nhập playlist</span>
                )}
              </button>
              <button
                type="button"
                onClick={handleClose}
                disabled={submitting}
                className="apple-press flex min-h-[44px] items-center justify-center rounded-xl bg-[var(--fill-subtle)] px-4 text-[14px] font-medium text-[var(--label)] hover:opacity-85 disabled:opacity-50 min-[900px]:min-h-[38px]"
              >
                Hủy
              </button>
            </div>
          </form>
        )}
      </div>
      </div>
    </Portal>
  );
}
